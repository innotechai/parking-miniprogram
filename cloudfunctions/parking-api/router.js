// 微信云开发统一业务路由处理核心（支持依赖注入 cloud/env/fetchFn 以便本地全量集成测试）
const {
  DEFAULT_CITY,
  DUPLICATE_CHECK_RADIUS_M,
  LIFETIME_VIP_PRICE_FEN,
  MAX_CORRECTION_PER_HOUR,
  MAX_PUBLISH_PER_HOUR,
  MONTHLY_VIP_COST_POINTS,
  MONTHLY_VIP_DAYS,
  PUBLISH_REWARD_POINTS,
} = require("./shared/constants");
const { haversineMeters } = require("./shared/geo");
const { geocodeLandmark, reverseGeocode } = require("./shared/lbs");
const { runSyncModeration } = require("./shared/moderation");
const { parseQueryWithLLM } = require("./shared/nlp");
const { SEED_PARKING_LOTS } = require("./shared/seed-data");
const {
  checkRateLimit,
  validateCorrectionPayload,
  validateParkingPayload,
} = require("./shared/validators");

const COLLECTIONS = [
  "parking_lots",
  "corrections",
  "users",
  "user_favorites",
  "audit_logs",
  "point_logs",
  "membership_orders",
];

const EDITABLE_PARKING_FIELDS = [
  "name",
  "address",
  "fee_desc",
  "hourly_price",
  "daily_cap",
  "monthly_price",
  "estimated_spaces",
  "has_charger",
  "charger_types",
  "policy_tags",
  "description",
];

function ok(data) {
  return { ok: true, data };
}

function fail(error, code = "BAD_REQUEST", extra = {}) {
  return { ok: false, code, error, ...extra };
}

function normalizeDoc(doc) {
  if (!doc) return null;
  return { ...doc, id: doc._id || doc.id };
}

function isActiveMember(userDoc, now = new Date()) {
  if (!userDoc) return false;
  if (userDoc.membership_type === "lifetime") return true;
  if (
    userDoc.membership_type === "monthly" &&
    userDoc.membership_expire_at &&
    new Date(userDoc.membership_expire_at).getTime() > now.getTime()
  ) {
    return true;
  }
  return false;
}

function formatUserProfile(userDoc, now = new Date()) {
  const membershipType = userDoc.membership_type || "none";
  return {
    id: userDoc._id || userDoc.id,
    openid: userDoc.openid,
    nickname: userDoc.nickname || "微信车主",
    avatar_url: userDoc.avatar_url || "",
    role: userDoc.role === "admin" ? "admin" : "user",
    points: Number(userDoc.points || 0),
    total_points_earned: Number(userDoc.total_points_earned || 0),
    membership_type: membershipType,
    membership_expire_at: userDoc.membership_expire_at || null,
    is_vip: isActiveMember(userDoc, now),
  };
}

function pickParkingUpdates(raw) {
  if (!raw || typeof raw !== "object") return {};
  const updates = {};
  for (const field of EDITABLE_PARKING_FIELDS) {
    if (raw[field] !== undefined) {
      updates[field] = raw[field];
    }
  }
  return updates;
}

// 云数据库单次最多返回 100 条，自动分页拉取匹配集合
async function fetchAllWhere(collection, whereCond, maxPages = 10) {
  const all = [];
  const pageSize = 100;
  for (let page = 0; page < maxPages; page++) {
    const res = await collection
      .where(whereCond)
      .skip(page * pageSize)
      .limit(pageSize)
      .get();
    const rows = res.data || [];
    all.push(...rows);
    if (rows.length < pageSize) break;
  }
  return all;
}

async function resolveTempUrlsAndModerate({
  cloud,
  db,
  openid,
  targetType,
  textPayload,
  fileIds,
  env,
  fetchFn,
}) {
  let imageUrls = [];
  if (fileIds.length > 0) {
    try {
      const urlRes = await cloud.getTempFileURL({ fileList: fileIds });
      const list = urlRes.fileList || [];
      imageUrls = list.map((item) => item.tempFileURL).filter(Boolean);
      if (imageUrls.length !== fileIds.length) {
        await cloud.deleteFile({ fileList: fileIds }).catch(() => {});
        return {
          passed: false,
          response: fail("读取待审核图片链接失败，请重新上传", "TEMP_URL_ERROR"),
        };
      }
    } catch {
      await cloud.deleteFile({ fileList: fileIds }).catch(() => {});
      return {
        passed: false,
        response: fail("读取待审核图片失败，请重新上传", "TEMP_URL_ERROR"),
      };
    }
  }

  const modResult = await runSyncModeration({
    textPayload,
    imageUrls,
    config: {
      apiBaseUrl: env.AI_API_BASE_URL || "",
      apiKey: env.AI_API_KEY || "",
      textModel: env.AI_TEXT_MODEL || "qwen-turbo",
      visionModel: env.AI_VISION_MODEL || "qwen-vl-plus",
    },
    fetchFn,
  });

  if (!modResult.passed) {
    // 审核未通过或 AI 异常（Fail-Closed）：立刻物理删除云存储临时图片
    if (fileIds.length > 0) {
      await cloud.deleteFile({ fileList: fileIds }).catch(() => {});
    }
    await db
      .collection("audit_logs")
      .add({
        data: {
          target_type: targetType,
          target_id: null,
          submitter_openid: openid,
          ai_result: modResult,
          action_taken: modResult.action === "blocked" ? "blocked" : "error_blocked",
          created_at: new Date(),
        },
      })
      .catch(() => {});

    return {
      passed: false,
      response: fail(
        modResult.reason,
        modResult.action === "blocked" ? "MODERATION_BLOCKED" : "MODERATION_UNAVAILABLE",
      ),
    };
  }

  return { passed: true, auditResult: modResult };
}

async function handleCloudEvent(event = {}, deps = {}) {
  const { cloud, env = process.env, fetchFn = fetch } = deps;
  const db = cloud.database();
  const _ = db.command;
  const wxContext = cloud.getWXContext() || {};
  const openid = wxContext.OPENID || "";

  // 0. 微信云支付成功异步回调（9.9 元终身会员自动发货）
  if (event.outTradeNo && event.returnCode) {
    if (event.returnCode !== "SUCCESS" || event.resultCode !== "SUCCESS") {
      return { errcode: 0, errmsg: "IGNORED" };
    }
    const orderRes = await db
      .collection("membership_orders")
      .where({ out_trade_no: event.outTradeNo })
      .limit(1)
      .get();
    const order = (orderRes.data || [])[0];
    if (!order || order.status === "paid") {
      return { errcode: 0, errmsg: "SUCCESS" };
    }
    // 严格核对实付金额（990 分 = 9.9 元）
    if (Number(event.totalFee) !== LIFETIME_VIP_PRICE_FEN) {
      return { errcode: -1, errmsg: "AMOUNT_MISMATCH" };
    }

    const now = new Date();
    await db.collection("membership_orders").doc(order._id).update({
      data: { status: "paid", paid_at: now, updated_at: now },
    });

    const userRes = await db.collection("users").where({ openid: order.user_openid }).limit(1).get();
    const targetUser = (userRes.data || [])[0];
    if (targetUser) {
      await db.collection("users").doc(targetUser._id).update({
        data: {
          membership_type: "lifetime",
          membership_expire_at: null,
          updated_at: now,
        },
      });
    }
    return { errcode: 0, errmsg: "SUCCESS" };
  }

  const action = event.action || "";
  const payload = event.payload || {};

  // 1. 一键初始化集合与北京/深圳 12 条种子数据（幂等）
  if (action === "init-seed") {
    for (const col of COLLECTIONS) {
      if (typeof db.createCollection === "function") {
        try {
          await db.createCollection(col);
        } catch {
          // 集合已存在时忽略
        }
      }
    }
    let inserted = 0;
    let skipped = 0;
    const now = new Date();
    for (const item of SEED_PARKING_LOTS) {
      const existing = await db
        .collection("parking_lots")
        .where({ _id: item._id })
        .get();
      if ((existing.data || []).length > 0) {
        skipped += 1;
        continue;
      }
      await db.collection("parking_lots").add({
        data: {
          ...item,
          location: db.Geo && db.Geo.Point ? db.Geo.Point(item.lng, item.lat) : { type: "Point", coordinates: [item.lng, item.lat] },
          created_at: now,
          updated_at: now,
        },
      });
      inserted += 1;
    }
    return ok({ inserted, skipped, total: SEED_PARKING_LOTS.length });
  }

  // 2. 微信登录（直接由微信云开发可信上下文提供 OPENID，支持同步微信头像与昵称）
  if (action === "auth-wechat") {
    if (!openid) return fail("未获取到微信用户身份", "UNAUTHORIZED");
    const nicknameInput =
      typeof payload.nickname === "string" && payload.nickname.trim()
        ? payload.nickname.trim().slice(0, 24)
        : null;
    const avatarInput =
      typeof payload.avatar_url === "string" && payload.avatar_url.trim()
        ? payload.avatar_url.trim().slice(0, 500)
        : null;

    const existingRes = await db.collection("users").where({ openid }).limit(1).get();
    let userDoc = (existingRes.data || [])[0];
    if (!userDoc) {
      const now = new Date();
      const newDoc = {
        openid,
        nickname: nicknameInput || "微信车主",
        avatar_url: avatarInput || "",
        role: "user",
        points: 0,
        total_points_earned: 0,
        membership_type: "none",
        membership_expire_at: null,
        created_at: now,
        updated_at: now,
      };
      const addRes = await db.collection("users").add({ data: newDoc });
      userDoc = { _id: addRes._id, ...newDoc };
    } else {
      const patch = {};
      if (nicknameInput && nicknameInput !== userDoc.nickname) patch.nickname = nicknameInput;
      if (avatarInput && avatarInput !== userDoc.avatar_url) patch.avatar_url = avatarInput;
      if (Object.keys(patch).length > 0) {
        await db
          .collection("users")
          .doc(userDoc._id)
          .update({ data: { ...patch, updated_at: new Date() } });
        userDoc = { ...userDoc, ...patch };
      }
    }

    return ok({
      user: formatUserProfile(userDoc),
    });
  }

  // 3. 腾讯位置服务代理（逆地理编码 / 地标转坐标）
  if (action === "lbs-proxy") {
    const lbsKey = env.TENCENT_LBS_KEY || "";
    try {
      if (payload.action === "reverse_geocode") {
        if (typeof payload.lat !== "number" || typeof payload.lng !== "number") {
          return fail("缺少经纬度参数", "MISSING_COORDS");
        }
        const res = await reverseGeocode(payload.lat, payload.lng, lbsKey, fetchFn);
        return ok(res);
      }
      if (payload.action === "geocode_landmark") {
        const landmark = typeof payload.landmark === "string" ? payload.landmark.trim() : "";
        const city = typeof payload.city === "string" ? payload.city.trim() : "";
        if (!landmark) return fail("缺少地标名称", "MISSING_LANDMARK");
        const location = await geocodeLandmark(landmark, city, lbsKey, fetchFn);
        return ok({ location });
      }
      return fail("不支持的位置服务 action", "INVALID_ACTION");
    } catch (err) {
      return fail(err instanceof Error ? err.message : "位置服务异常", "LBS_ERROR");
    }
  }

  // 4. 自然语言筛选解析
  if (action === "parse-query-nlp") {
    const query = typeof payload.query === "string" ? payload.query.trim() : "";
    const city = typeof payload.city === "string" && payload.city.trim() ? payload.city.trim() : DEFAULT_CITY;
    if (!query) return fail("请输入筛选描述文字", "EMPTY_QUERY");

    const parsed = await parseQueryWithLLM(
      query,
      city,
      {
        apiBaseUrl: env.AI_API_BASE_URL || "",
        apiKey: env.AI_API_KEY || "",
        model: env.AI_TEXT_MODEL || "qwen-turbo",
        timeoutMs: 5000,
      },
      fetchFn,
    );

    let landmarkLocation = null;
    if (parsed.location_landmark && env.TENCENT_LBS_KEY) {
      landmarkLocation = await geocodeLandmark(
        parsed.location_landmark,
        city,
        env.TENCENT_LBS_KEY,
        fetchFn,
      );
    }
    return ok({ ...parsed, landmark_location: landmarkLocation });
  }

  // 5. 停车场多维检索、100m 查重与详情
  if (action === "search-parking") {
    const mode = payload.mode || "search";

    if (mode === "detail") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      if (!parkingId) return fail("缺少停车场 ID", "MISSING_ID");

      const res = await db
        .collection("parking_lots")
        .where({ _id: parkingId, status: _.in(["unverified", "verified"]) })
        .limit(1)
        .get();
      const item = normalizeDoc((res.data || [])[0]);
      if (!item) return fail("该停车场不存在或已下架", "NOT_FOUND");

      let isFavorited = false;
      if (openid) {
        const favRes = await db
          .collection("user_favorites")
          .where({ user_openid: openid, parking_id: parkingId })
          .limit(1)
          .get();
        isFavorited = (favRes.data || []).length > 0;
      }
      return ok({ item, is_favorited: isFavorited });
    }

    if (mode === "nearby_duplicates") {
      const lng = Number(payload.lng);
      const lat = Number(payload.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        return fail("缺少合法的经纬度坐标", "INVALID_COORDS");
      }
      const radiusM = Number.isFinite(Number(payload.radius_m))
        ? Number(payload.radius_m)
        : DUPLICATE_CHECK_RADIUS_M;

      const candidates = await fetchAllWhere(db.collection("parking_lots"), {
        status: _.in(["unverified", "verified"]),
      });
      const duplicates = candidates
        .map((doc) => ({
          ...normalizeDoc(doc),
          distance_m: haversineMeters(lng, lat, doc.lng, doc.lat),
        }))
        .filter((doc) => doc.distance_m <= radiusM)
        .sort((a, b) => a.distance_m - b.distance_m)
        .slice(0, 5);

      return ok({ duplicates });
    }

    // 多条件检索
    const whereCond = { status: _.in(["unverified", "verified"]) };
    if (typeof payload.city === "string" && payload.city.trim()) {
      whereCond.city = payload.city.trim();
    }
    const rawRows = await fetchAllWhere(db.collection("parking_lots"), whereCond);

    const hasCoords =
      payload.lng !== null &&
      payload.lng !== undefined &&
      payload.lat !== null &&
      payload.lat !== undefined &&
      Number.isFinite(Number(payload.lng)) &&
      Number.isFinite(Number(payload.lat));
    const refLng = hasCoords ? Number(payload.lng) : null;
    const refLat = hasCoords ? Number(payload.lat) : null;

    const filterRows = (radiusLimit) =>
      rawRows
        .map((doc) => {
          const item = normalizeDoc(doc);
          item.distance_m = hasCoords ? haversineMeters(refLng, refLat, item.lng, item.lat) : null;
          return item;
        })
        .filter((item) => {
          if (radiusLimit !== null && item.distance_m !== null && item.distance_m > radiusLimit) {
            return false;
          }
          if (payload.keyword && String(payload.keyword).trim()) {
            const kw = String(payload.keyword).trim().toLowerCase();
            const hay = `${item.name} ${item.address} ${item.district || ""} ${item.description || ""}`.toLowerCase();
            if (!hay.includes(kw)) return false;
          }
          if (Array.isArray(payload.policy_tags) && payload.policy_tags.length > 0) {
            const tags = item.policy_tags || [];
            if (!payload.policy_tags.every((t) => tags.includes(t))) return false;
          }
          if (typeof payload.has_charger === "boolean" && Boolean(item.has_charger) !== payload.has_charger) {
            return false;
          }
          if (Array.isArray(payload.charger_types) && payload.charger_types.length > 0) {
            const types = item.charger_types || [];
            if (!payload.charger_types.some((t) => types.includes(t))) return false;
          }
          if (payload.max_hourly_price !== null && payload.max_hourly_price !== undefined) {
            if (item.hourly_price === null || item.hourly_price === undefined || Number(item.hourly_price) > Number(payload.max_hourly_price)) {
              return false;
            }
          }
          if (payload.max_monthly_price !== null && payload.max_monthly_price !== undefined) {
            if (item.monthly_price === null || item.monthly_price === undefined || Number(item.monthly_price) > Number(payload.max_monthly_price)) {
              return false;
            }
          }
          return true;
        });

    const requestedRadius =
      payload.radius_m !== null && payload.radius_m !== undefined && Number.isFinite(Number(payload.radius_m))
        ? Number(payload.radius_m)
        : null;
    let appliedRadius = requestedRadius;
    let matched = filterRows(requestedRadius);
    if (matched.length === 0 && requestedRadius !== null && requestedRadius < 10000) {
      const expanded = filterRows(10000);
      if (expanded.length > 0) {
        matched = expanded;
        appliedRadius = 10000;
      }
    }

    const sortBy = payload.sort_by || "distance";
    matched.sort((a, b) => {
      if (sortBy === "hourly_price") {
        return (a.hourly_price ?? 999999) - (b.hourly_price ?? 999999);
      }
      if (sortBy === "monthly_price") {
        return (a.monthly_price ?? 999999) - (b.monthly_price ?? 999999);
      }
      if (a.distance_m !== null && b.distance_m !== null) {
        return a.distance_m - b.distance_m;
      }
      if (a.status !== b.status) return a.status === "verified" ? -1 : 1;
      return new Date(b.updated_at || 0).getTime() - new Date(a.updated_at || 0).getTime();
    });

    const limit = Math.max(1, Math.min(Number(payload.limit || 20), 50));
    const offset = Math.max(0, Number(payload.offset || 0));
    const paged = matched.slice(offset, offset + limit);

    let availableCities = [];
    if (matched.length === 0 && offset === 0) {
      const allValid = await fetchAllWhere(db.collection("parking_lots"), {
        status: _.in(["unverified", "verified"]),
      });
      availableCities = [...new Set(allValid.map((d) => d.city).filter(Boolean))];
    }

    return ok({
      items: paged,
      total_count: matched.length,
      limit,
      offset,
      applied_radius_m: appliedRadius,
      available_cities: availableCities,
    });
  }

  // 6. UGC 发布停车场（频控 + 独立多模态 AI 同步前置审核）
  if (action === "submit-parking") {
    if (!openid) return fail("请先登录后再发布停车场", "UNAUTHORIZED");

    const validation = validateParkingPayload(payload);
    if (!validation.valid) {
      return fail(validation.errors[0], "VALIDATION_ERROR", { errors: validation.errors });
    }
    const input = validation.data;

    const oneHourAgo = new Date(Date.now() - 3600 * 1000);
    const [userRes, recentCountRes] = await Promise.all([
      db.collection("users").where({ openid }).limit(1).get(),
      db
        .collection("parking_lots")
        .where({ creator_openid: openid, created_at: _.gte(oneHourAgo) })
        .count(),
    ]);

    const rate = checkRateLimit(recentCountRes.total || 0, MAX_PUBLISH_PER_HOUR);
    if (!rate.allowed) {
      if (input.tmp_image_paths.length > 0) {
        await cloud.deleteFile({ fileList: input.tmp_image_paths }).catch(() => {});
      }
      return fail(`发布过于频繁，每小时最多发布 ${MAX_PUBLISH_PER_HOUR} 个停车场`, "RATE_LIMIT_EXCEEDED");
    }

    const textPayload = [
      `停车场名称：${input.name}`,
      `城市区域：${input.city} ${input.district}`,
      `详细地址：${input.address}`,
      `收费标准：${input.fee_desc}`,
      `标签：${input.policy_tags.join("、")}`,
      `简介：${input.description}`,
    ].join("\n");

    const mod = await resolveTempUrlsAndModerate({
      cloud,
      db,
      openid,
      targetType: "parking",
      textPayload,
      fileIds: input.tmp_image_paths,
      env,
      fetchFn,
    });
    if (!mod.passed) return mod.response;

    const userDoc = (userRes.data || [])[0];
    const now = new Date();
    const newDoc = {
      name: input.name,
      city: input.city,
      district: input.district,
      address: input.address,
      lng: input.lng,
      lat: input.lat,
      location: db.Geo && db.Geo.Point ? db.Geo.Point(input.lng, input.lat) : { type: "Point", coordinates: [input.lng, input.lat] },
      fee_desc: input.fee_desc,
      hourly_price: input.hourly_price,
      daily_cap: input.daily_cap,
      monthly_price: input.monthly_price,
      estimated_spaces: input.estimated_spaces,
      has_charger: input.has_charger,
      charger_types: input.charger_types,
      policy_tags: input.policy_tags,
      description: input.description,
      images: input.tmp_image_paths,
      status: userDoc && userDoc.role === "admin" ? "verified" : "unverified",
      pending_correction_count: 0,
      creator_openid: openid,
      created_at: now,
      updated_at: now,
    };

    const addRes = await db.collection("parking_lots").add({ data: newDoc });
    await db.collection("audit_logs").add({
      data: {
        target_type: "parking",
        target_id: addRes._id,
        submitter_openid: openid,
        ai_result: mod.auditResult,
        action_taken: "pass",
        created_at: now,
      },
    });

    return ok({ parking: normalizeDoc({ _id: addRes._id, ...newDoc }) });
  }

  // 7. 政策纠错提交（频控 + 独立多模态 AI 同步前置审核）
  if (action === "submit-correction") {
    if (!openid) return fail("请先登录后再提交纠错", "UNAUTHORIZED");

    const validation = validateCorrectionPayload(payload);
    if (!validation.valid) {
      return fail(validation.errors[0], "VALIDATION_ERROR", { errors: validation.errors });
    }
    const input = validation.data;

    const parkingRes = await db
      .collection("parking_lots")
      .where({ _id: input.parking_id, status: _.in(["unverified", "verified"]) })
      .limit(1)
      .get();
    const parking = (parkingRes.data || [])[0];
    if (!parking) {
      if (input.tmp_image_paths.length > 0) {
        await cloud.deleteFile({ fileList: input.tmp_image_paths }).catch(() => {});
      }
      return fail("关联的停车场不存在或已下架", "PARKING_NOT_FOUND");
    }

    const oneHourAgo = new Date(Date.now() - 3600 * 1000);
    const recentCountRes = await db
      .collection("corrections")
      .where({ reporter_openid: openid, created_at: _.gte(oneHourAgo) })
      .count();

    const rate = checkRateLimit(recentCountRes.total || 0, MAX_CORRECTION_PER_HOUR);
    if (!rate.allowed) {
      if (input.tmp_image_paths.length > 0) {
        await cloud.deleteFile({ fileList: input.tmp_image_paths }).catch(() => {});
      }
      return fail(`提交纠错过于频繁，每小时最多提交 ${MAX_CORRECTION_PER_HOUR} 次`, "RATE_LIMIT_EXCEEDED");
    }

    const textPayload = [
      `目标停车场：${parking.name}`,
      `纠错类型：${input.types.join("、")}`,
      `纠错说明：${input.content}`,
    ].join("\n");

    const mod = await resolveTempUrlsAndModerate({
      cloud,
      db,
      openid,
      targetType: "correction",
      textPayload,
      fileIds: input.tmp_image_paths,
      env,
      fetchFn,
    });
    if (!mod.passed) return mod.response;

    const now = new Date();
    const corrDoc = {
      parking_id: parking._id,
      parking_name: parking.name,
      types: input.types,
      content: input.content,
      images: input.tmp_image_paths,
      status: "pending",
      reporter_openid: openid,
      reviewer_note: "",
      created_at: now,
      updated_at: now,
    };

    const addRes = await db.collection("corrections").add({ data: corrDoc });
    await db
      .collection("parking_lots")
      .doc(parking._id)
      .update({
        data: {
          pending_correction_count: _.inc(1),
          updated_at: now,
        },
      });
    await db.collection("audit_logs").add({
      data: {
        target_type: "correction",
        target_id: addRes._id,
        submitter_openid: openid,
        ai_result: mod.auditResult,
        action_taken: "pass",
        created_at: now,
      },
    });

    return ok({ correction: normalizeDoc({ _id: addRes._id, ...corrDoc }) });
  }

  // 8. 个人中心数据（我的发布 / 我的纠错 / 我的收藏 / 收藏切换 / 昵称修改）
  if (action === "user-data") {
    if (!openid) return fail("请先登录", "UNAUTHORIZED");
    const subAction = payload.action || "";

    if (subAction === "my_publications") {
      const res = await db
        .collection("parking_lots")
        .where({ creator_openid: openid })
        .orderBy("created_at", "desc")
        .limit(50)
        .get();
      return ok({ items: (res.data || []).map(normalizeDoc) });
    }

    if (subAction === "my_corrections") {
      const res = await db
        .collection("corrections")
        .where({ reporter_openid: openid })
        .orderBy("created_at", "desc")
        .limit(50)
        .get();
      return ok({ items: (res.data || []).map(normalizeDoc) });
    }

    if (subAction === "my_favorites") {
      const favRes = await db
        .collection("user_favorites")
        .where({ user_openid: openid })
        .orderBy("created_at", "desc")
        .limit(50)
        .get();
      const parkingIds = (favRes.data || []).map((f) => f.parking_id).filter(Boolean);
      if (parkingIds.length === 0) return ok({ items: [] });

      const lotsRes = await db
        .collection("parking_lots")
        .where({ _id: _.in(parkingIds), status: _.in(["unverified", "verified"]) })
        .limit(50)
        .get();
      return ok({ items: (lotsRes.data || []).map(normalizeDoc) });
    }

    if (subAction === "toggle_favorite") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      if (!parkingId) return fail("缺少停车场 ID", "MISSING_ID");

      const existingRes = await db
        .collection("user_favorites")
        .where({ user_openid: openid, parking_id: parkingId })
        .limit(1)
        .get();
      const existing = (existingRes.data || [])[0];
      if (existing) {
        await db.collection("user_favorites").doc(existing._id).remove();
        return ok({ favorited: false });
      }
      await db.collection("user_favorites").add({
        data: { user_openid: openid, parking_id: parkingId, created_at: new Date() },
      });
      return ok({ favorited: true });
    }

    if (subAction === "update_nickname") {
      const nickname = typeof payload.nickname === "string" ? payload.nickname.trim() : "";
      if (!nickname || nickname.length > 24) {
        return fail("昵称长度需在 1 至 24 个字符之间", "INVALID_NICKNAME");
      }
      const userRes = await db.collection("users").where({ openid }).limit(1).get();
      const userDoc = (userRes.data || [])[0];
      if (!userDoc) return fail("用户档案不存在", "NOT_FOUND");
      await db
        .collection("users")
        .doc(userDoc._id)
        .update({ data: { nickname, updated_at: new Date() } });
      return ok({
        user: formatUserProfile({ ...userDoc, nickname }),
      });
    }

    if (subAction === "update_profile") {
      const userRes = await db.collection("users").where({ openid }).limit(1).get();
      const userDoc = (userRes.data || [])[0];
      if (!userDoc) return fail("用户档案不存在", "NOT_FOUND");

      const patch = {};
      if (typeof payload.nickname === "string" && payload.nickname.trim()) {
        const nick = payload.nickname.trim();
        if (nick.length > 24) return fail("昵称长度不能超过 24 个字符", "INVALID_NICKNAME");
        patch.nickname = nick;
      }
      if (typeof payload.avatar_url === "string" && payload.avatar_url.trim()) {
        patch.avatar_url = payload.avatar_url.trim().slice(0, 500);
      }
      if (Object.keys(patch).length > 0) {
        await db
          .collection("users")
          .doc(userDoc._id)
          .update({ data: { ...patch, updated_at: new Date() } });
      }
      return ok({ user: formatUserProfile({ ...userDoc, ...patch }) });
    }

    // 获取最新用户档案（含积分与会员状态）
    if (subAction === "get_profile") {
      const userRes = await db.collection("users").where({ openid }).limit(1).get();
      const userDoc = (userRes.data || [])[0];
      if (!userDoc) return fail("用户档案不存在", "NOT_FOUND");
      return ok({ user: formatUserProfile(userDoc) });
    }

    // 查询积分明细流水
    if (subAction === "my_point_logs") {
      const res = await db
        .collection("point_logs")
        .where({ user_openid: openid })
        .orderBy("created_at", "desc")
        .limit(50)
        .get();
      return ok({ items: (res.data || []).map(normalizeDoc) });
    }

    // 20 积分兑换 1 个月（30 天）免广告会员
    if (subAction === "redeem_monthly_vip") {
      const userRes = await db.collection("users").where({ openid }).limit(1).get();
      const userDoc = (userRes.data || [])[0];
      if (!userDoc) return fail("用户档案不存在", "NOT_FOUND");

      if (userDoc.membership_type === "lifetime") {
        return fail("您已是终身会员，无需再兑换月度会员", "ALREADY_LIFETIME_VIP");
      }

      const currentPoints = Number(userDoc.points || 0);
      if (currentPoints < MONTHLY_VIP_COST_POINTS) {
        return fail(
          `当前积分不足（${currentPoints}/${MONTHLY_VIP_COST_POINTS}），还差 ${MONTHLY_VIP_COST_POINTS - currentPoints} 积分可兑换 1 个月会员`,
          "INSUFFICIENT_POINTS",
        );
      }

      const now = new Date();
      // 若当前月度会员尚未过期，在原到期时间上顺延 30 天
      const baseTime =
        userDoc.membership_type === "monthly" &&
        userDoc.membership_expire_at &&
        new Date(userDoc.membership_expire_at).getTime() > now.getTime()
          ? new Date(userDoc.membership_expire_at).getTime()
          : now.getTime();
      const newExpireAt = new Date(baseTime + MONTHLY_VIP_DAYS * 24 * 3600 * 1000);
      const nextPoints = currentPoints - MONTHLY_VIP_COST_POINTS;

      await db.collection("users").doc(userDoc._id).update({
        data: {
          points: nextPoints,
          membership_type: "monthly",
          membership_expire_at: newExpireAt,
          updated_at: now,
        },
      });

      await db.collection("point_logs").add({
        data: {
          user_openid: openid,
          delta: -MONTHLY_VIP_COST_POINTS,
          type: "redeem_monthly",
          ref_id: null,
          remark: `兑换 ${MONTHLY_VIP_DAYS} 天免广告会员`,
          created_at: now,
        },
      });

      return ok({
        user: formatUserProfile(
          {
            ...userDoc,
            points: nextPoints,
            membership_type: "monthly",
            membership_expire_at: newExpireAt,
          },
          now,
        ),
      });
    }

    // 创建 9.9 元终身免广告会员订单并调起微信云支付
    if (subAction === "create_lifetime_order") {
      const userRes = await db.collection("users").where({ openid }).limit(1).get();
      const userDoc = (userRes.data || [])[0];
      if (!userDoc) return fail("用户档案不存在", "NOT_FOUND");
      if (userDoc.membership_type === "lifetime") {
        return fail("您已是终身会员，无需重复开通", "ALREADY_LIFETIME_VIP");
      }

      const outTradeNo = `VIP${Date.now()}${Math.floor(Math.random() * 9000 + 1000)}`;
      const now = new Date();
      const orderDoc = {
        out_trade_no: outTradeNo,
        user_openid: openid,
        plan: "lifetime",
        amount_fen: LIFETIME_VIP_PRICE_FEN,
        status: "pending",
        paid_at: null,
        created_at: now,
        updated_at: now,
      };
      await db.collection("membership_orders").add({ data: orderDoc });

      const subMchId = env.WX_PAY_SUB_MCH_ID || "";
      if (!subMchId || !cloud.cloudPay || typeof cloud.cloudPay.unifiedOrder !== "function") {
        return fail(
          "尚未配置微信支付商户号（WX_PAY_SUB_MCH_ID），请在云函数环境变量中配置后启用 9.9 元线上支付",
          "PAY_NOT_CONFIGURED",
          { out_trade_no: outTradeNo, amount_fen: LIFETIME_VIP_PRICE_FEN },
        );
      }

      const payRes = await cloud.cloudPay.unifiedOrder({
        body: "停优惠-终身免广告会员",
        outTradeNo,
        spbillCreateIp: "127.0.0.1",
        subMchId,
        totalFee: LIFETIME_VIP_PRICE_FEN,
        envId: wxContext.ENV || env.CLOUD_ENV_ID || "",
        functionName: "parking-api",
      });

      if (!payRes || !payRes.payment) {
        return fail("发起微信支付下单失败，请稍后重试", "WX_PAY_ERROR");
      }

      return ok({
        out_trade_no: outTradeNo,
        amount_fen: LIFETIME_VIP_PRICE_FEN,
        payment: payRes.payment,
      });
    }

    return fail("不支持的个人操作", "INVALID_ACTION");
  }

  // 9. 管理员审核台（实时查库校验 admin 角色）
  if (action === "admin-review") {
    if (!openid) return fail("请先登录", "UNAUTHORIZED");
    const userRes = await db.collection("users").where({ openid }).limit(1).get();
    const userDoc = (userRes.data || [])[0];
    if (!userDoc || userDoc.role !== "admin") {
      return fail("无权访问管理员审核台", "FORBIDDEN");
    }

    const subAction = payload.action || "";
    if (subAction === "list_unverified") {
      const res = await db
        .collection("parking_lots")
        .where({ status: "unverified" })
        .orderBy("created_at", "asc")
        .limit(50)
        .get();
      return ok({ items: (res.data || []).map(normalizeDoc) });
    }

    if (subAction === "review_parking") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      const decision = payload.decision === "verified" || payload.decision === "rejected" ? payload.decision : null;
      if (!parkingId || !decision) return fail("缺少合法的审核目标或结论", "INVALID_PARAMS");

      const beforeRes = await db.collection("parking_lots").where({ _id: parkingId }).limit(1).get();
      const beforeLot = (beforeRes.data || [])[0];
      if (!beforeLot) return fail("目标停车场不存在", "NOT_FOUND");

      const shouldReward =
        decision === "verified" &&
        beforeLot.status === "unverified" &&
        !beforeLot.reward_granted &&
        Boolean(beforeLot.creator_openid) &&
        beforeLot.creator_openid !== "seed_admin";

      const now = new Date();
      const updates = {
        ...pickParkingUpdates(payload.updates),
        status: decision,
        ...(shouldReward ? { reward_granted: true } : {}),
        updated_at: now,
      };
      await db.collection("parking_lots").doc(parkingId).update({ data: updates });

      let rewardPointsGranted = 0;
      if (shouldReward) {
        const creatorRes = await db
          .collection("users")
          .where({ openid: beforeLot.creator_openid })
          .limit(1)
          .get();
        const creator = (creatorRes.data || [])[0];
        if (creator) {
          await db.collection("users").doc(creator._id).update({
            data: {
              points: Number(creator.points || 0) + PUBLISH_REWARD_POINTS,
              total_points_earned: Number(creator.total_points_earned || 0) + PUBLISH_REWARD_POINTS,
              updated_at: now,
            },
          });
        } else {
          await db.collection("users").add({
            data: {
              openid: beforeLot.creator_openid,
              nickname: "热心车主",
              role: "user",
              points: PUBLISH_REWARD_POINTS,
              total_points_earned: PUBLISH_REWARD_POINTS,
              membership_type: "none",
              membership_expire_at: null,
              created_at: now,
              updated_at: now,
            },
          });
        }

        await db.collection("point_logs").add({
          data: {
            user_openid: beforeLot.creator_openid,
            delta: PUBLISH_REWARD_POINTS,
            type: "publish_verified",
            ref_id: parkingId,
            remark: `发布车场「${beforeLot.name}」核实通过奖励`,
            created_at: now,
          },
        });
        rewardPointsGranted = PUBLISH_REWARD_POINTS;
      }

      const updated = await db.collection("parking_lots").where({ _id: parkingId }).limit(1).get();
      return ok({
        item: normalizeDoc((updated.data || [])[0]),
        reward_points_granted: rewardPointsGranted,
      });
    }

    if (subAction === "list_corrections") {
      const res = await db
        .collection("corrections")
        .where({ status: "pending" })
        .orderBy("created_at", "asc")
        .limit(50)
        .get();
      const rows = res.data || [];
      const parkingIds = [...new Set(rows.map((r) => r.parking_id).filter(Boolean))];
      const lotMap = new Map();
      if (parkingIds.length > 0) {
        const lotsRes = await db
          .collection("parking_lots")
          .where({ _id: _.in(parkingIds) })
          .limit(50)
          .get();
        for (const lot of lotsRes.data || []) {
          lotMap.set(lot._id, normalizeDoc(lot));
        }
      }
      return ok({
        items: rows.map((r) => ({
          ...normalizeDoc(r),
          parking_lots: lotMap.get(r.parking_id) || null,
        })),
      });
    }

    if (subAction === "review_correction") {
      const correctionId = typeof payload.correction_id === "string" ? payload.correction_id.trim() : "";
      const decision = payload.decision === "adopted" || payload.decision === "dismissed" ? payload.decision : null;
      const reviewerNote = typeof payload.reviewer_note === "string" ? payload.reviewer_note.trim().slice(0, 200) : "";
      if (!correctionId || !decision) return fail("缺少合法的纠错单 ID 或结论", "INVALID_PARAMS");

      const corrRes = await db.collection("corrections").where({ _id: correctionId }).limit(1).get();
      const corr = (corrRes.data || [])[0];
      if (!corr) return fail("纠错工单不存在", "NOT_FOUND");
      if (corr.status !== "pending") return fail("该纠错工单已处理", "ALREADY_REVIEWED");

      const now = new Date();
      const lotRes = await db.collection("parking_lots").where({ _id: corr.parking_id }).limit(1).get();
      const lot = (lotRes.data || [])[0];
      if (lot) {
        const nextCount = Math.max(0, Number(lot.pending_correction_count || 0) - 1);
        const lotPatch = {
          pending_correction_count: nextCount,
          updated_at: now,
        };
        if (decision === "adopted") {
          Object.assign(lotPatch, pickParkingUpdates(payload.parking_updates), {
            status: "verified",
          });
        }
        await db.collection("parking_lots").doc(lot._id).update({ data: lotPatch });
      }

      await db.collection("corrections").doc(correctionId).update({
        data: { status: decision, reviewer_note: reviewerNote, updated_at: now },
      });

      return ok({
        item: normalizeDoc({ ...corr, status: decision, reviewer_note: reviewerNote }),
      });
    }

    return fail("不支持的管理操作", "INVALID_ACTION");
  }

  return fail(`未知的云函数 action: ${action}`, "UNKNOWN_ACTION");
}

module.exports = { handleCloudEvent, isActiveMember, formatUserProfile };
