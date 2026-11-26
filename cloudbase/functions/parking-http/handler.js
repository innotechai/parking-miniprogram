// 「停优惠」腾讯云 CloudBase PostgreSQL 统一业务处理器（零外部依赖，兼容 HTTP 网关与云托管）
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
const { signJwt, verifyJwt } = require("./shared/jwt");
const { geocodeLandmark, reverseGeocode } = require("./shared/lbs");
const { runSyncModeration } = require("./shared/moderation");
const { parseQueryWithLLM } = require("./shared/nlp");
const { createPostgrestClient } = require("./shared/postgrest");
const {
  checkRateLimit,
  validateCorrectionPayload,
  validateParkingPayload,
} = require("./shared/validators");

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

function ok(data, statusCode = 200) {
  return { statusCode, body: { ok: true, data } };
}

function fail(error, code = "BAD_REQUEST", statusCode = 400, extra = {}) {
  return { statusCode, body: { ok: false, code, error, ...extra } };
}

function isActiveMember(user, now = new Date()) {
  if (!user) return false;
  if (user.membership_type === "lifetime") return true;
  if (
    user.membership_type === "monthly" &&
    user.membership_expire_at &&
    new Date(user.membership_expire_at).getTime() > now.getTime()
  ) {
    return true;
  }
  return false;
}

function formatUserProfile(user, now = new Date()) {
  return {
    id: user.id,
    openid: user.openid,
    nickname: user.nickname || "微信车主",
    avatar_url: user.avatar_url || "",
    role: user.role === "admin" ? "admin" : "user",
    points: Number(user.points || 0),
    total_points_earned: Number(user.total_points_earned || 0),
    membership_type: user.membership_type || "none",
    membership_expire_at: user.membership_expire_at || null,
    is_vip: isActiveMember(user, now),
  };
}

function pickParkingUpdates(raw) {
  if (!raw || typeof raw !== "object") return {};
  const updates = {};
  for (const field of EDITABLE_PARKING_FIELDS) {
    if (raw[field] !== undefined) updates[field] = raw[field];
  }
  return updates;
}

function extractBearer(headers = {}) {
  const raw = headers.authorization || headers.Authorization || "";
  const match = String(raw).match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}

async function handleRequest({ action, payload = {}, headers = {} }, deps = {}) {
  const env = deps.env || process.env;
  const fetchFn = deps.fetchFn || fetch;
  const db =
    deps.db ||
    createPostgrestClient({
      restUrl: env.CLOUDBASE_REST_URL || "",
      apiKey: env.CLOUDBASE_API_KEY || "",
      fetchFn,
    });

  const jwtSecret = env.APP_JWT_SECRET || "";
  const token = extractBearer(headers);
  const claims = token && jwtSecret ? verifyJwt(token, jwtSecret) : null;
  const openid = claims ? claims.openid : "";

  // 1. 微信登录（code2Session 仅做登录鉴权 + 签发业务 JWT）
  if (action === "auth-wechat") {
    const code = typeof payload.code === "string" ? payload.code.trim() : "";
    if (!code) return fail("缺少微信登录 code", "MISSING_CODE", 400);
    if (!env.WECHAT_APPID || !env.WECHAT_APPSECRET || !jwtSecret) {
      return fail("服务端缺少 WECHAT_APPID / WECHAT_APPSECRET / APP_JWT_SECRET 配置", "SERVER_CONFIG_ERROR", 500);
    }

    const wxUrl = new URL("https://api.weixin.qq.com/sns/jscode2session");
    wxUrl.searchParams.set("appid", env.WECHAT_APPID);
    wxUrl.searchParams.set("secret", env.WECHAT_APPSECRET);
    wxUrl.searchParams.set("js_code", code);
    wxUrl.searchParams.set("grant_type", "authorization_code");

    const wxResp = await fetchFn(wxUrl.toString(), { signal: AbortSignal.timeout(5000) });
    const wxJson = await wxResp.json();
    if (!wxJson.openid) {
      return fail(`微信登录失败: ${wxJson.errmsg || "无效 code"}`, "WECHAT_AUTH_FAILED", 401);
    }

    const nicknameInput = typeof payload.nickname === "string" && payload.nickname.trim() ? payload.nickname.trim().slice(0, 24) : null;
    const avatarInput = typeof payload.avatar_url === "string" && payload.avatar_url.trim() ? payload.avatar_url.trim().slice(0, 200000) : null;

    const existingList = await db.select("users", { openid: `eq.${wxJson.openid}`, limit: 1 });
    let userRow = existingList[0];
    if (!userRow) {
      userRow = await db.insert("users", {
        openid: wxJson.openid,
        nickname: nicknameInput || "微信车主",
        avatar_url: avatarInput || "",
        role: "user",
        points: 0,
        total_points_earned: 0,
        membership_type: "none",
      });
    } else {
      const patch = {};
      if (nicknameInput && nicknameInput !== userRow.nickname) patch.nickname = nicknameInput;
      if (avatarInput && avatarInput !== userRow.avatar_url) patch.avatar_url = avatarInput;
      if (Object.keys(patch).length > 0) {
        const updated = await db.update("users", { id: `eq.${userRow.id}` }, { ...patch, updated_at: new Date().toISOString() });
        if (updated[0]) userRow = updated[0];
      }
    }

    const user = formatUserProfile(userRow);
    const signedToken = signJwt({ sub: user.id, openid: user.openid, role: user.role }, jwtSecret);
    return ok({ token: signedToken, user });
  }

  // 2. 腾讯位置服务代理
  if (action === "lbs-proxy") {
    const lbsKey = env.TENCENT_LBS_KEY || "";
    try {
      if (payload.action === "reverse_geocode") {
        if (typeof payload.lat !== "number" || typeof payload.lng !== "number") {
          return fail("缺少经纬度参数", "MISSING_COORDS", 400);
        }
        return ok(await reverseGeocode(payload.lat, payload.lng, lbsKey, fetchFn));
      }
      if (payload.action === "geocode_landmark") {
        const landmark = typeof payload.landmark === "string" ? payload.landmark.trim() : "";
        if (!landmark) return fail("缺少地标名称", "MISSING_LANDMARK", 400);
        const location = await geocodeLandmark(landmark, payload.city || "", lbsKey, fetchFn);
        return ok({ location });
      }
      return fail("不支持的位置服务 action", "INVALID_ACTION", 400);
    } catch (err) {
      return fail(err instanceof Error ? err.message : "位置服务异常", "LBS_ERROR", 500);
    }
  }

  // 3. 自然语言筛选解析
  if (action === "parse-query-nlp") {
    const query = typeof payload.query === "string" ? payload.query.trim() : "";
    const city = typeof payload.city === "string" && payload.city.trim() ? payload.city.trim() : DEFAULT_CITY;
    if (!query) return fail("请输入筛选描述文字", "EMPTY_QUERY", 400);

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
      landmarkLocation = await geocodeLandmark(parsed.location_landmark, city, env.TENCENT_LBS_KEY, fetchFn);
    }
    return ok({ ...parsed, landmark_location: landmarkLocation });
  }

  // 4. 停车场多维检索、100m 查重与详情
  if (action === "search-parking") {
    const mode = payload.mode || "search";

    if (mode === "detail") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      if (!parkingId) return fail("缺少停车场 ID", "MISSING_ID", 400);
      const rows = await db.select("parking_lots", {
        id: `eq.${parkingId}`,
        status: "in.(unverified,verified)",
        limit: 1,
      });
      const item = rows[0];
      if (!item) return fail("该停车场不存在或已下架", "NOT_FOUND", 404);

      let isFavorited = false;
      if (openid) {
        const favs = await db.select("user_favorites", {
          user_openid: `eq.${openid}`,
          parking_id: `eq.${parkingId}`,
          limit: 1,
        });
        isFavorited = favs.length > 0;
      }
      return ok({ item, is_favorited: isFavorited });
    }

    if (mode === "nearby_duplicates") {
      const lng = Number(payload.lng);
      const lat = Number(payload.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        return fail("缺少合法经纬度", "INVALID_COORDS", 400);
      }
      const radiusM = Number.isFinite(Number(payload.radius_m)) ? Number(payload.radius_m) : DUPLICATE_CHECK_RADIUS_M;
      const rows = await db.select("parking_lots", {
        status: "in.(unverified,verified)",
        limit: 500,
      });
      const duplicates = rows
        .map((r) => ({ ...r, distance_m: haversineMeters(lng, lat, r.lng, r.lat) }))
        .filter((r) => r.distance_m <= radiusM)
        .sort((a, b) => a.distance_m - b.distance_m)
        .slice(0, 5);
      return ok({ duplicates });
    }

    const queryParams = { status: "in.(unverified,verified)", limit: 500 };
    if (typeof payload.city === "string" && payload.city.trim()) {
      queryParams.city = `eq.${payload.city.trim()}`;
    }
    const rawRows = await db.select("parking_lots", queryParams);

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
        .map((r) => ({
          ...r,
          distance_m: hasCoords ? haversineMeters(refLng, refLat, r.lng, r.lat) : null,
        }))
        .filter((item) => {
          if (radiusLimit !== null && item.distance_m !== null && item.distance_m > radiusLimit) return false;
          if (payload.keyword && String(payload.keyword).trim()) {
            const kw = String(payload.keyword).trim().toLowerCase();
            const hay = `${item.name} ${item.address} ${item.district || ""} ${item.description || ""}`.toLowerCase();
            if (!hay.includes(kw)) return false;
          }
          if (Array.isArray(payload.policy_tags) && payload.policy_tags.length > 0) {
            const tags = item.policy_tags || [];
            if (!payload.policy_tags.every((t) => tags.includes(t))) return false;
          }
          if (typeof payload.has_charger === "boolean" && Boolean(item.has_charger) !== payload.has_charger) return false;
          if (Array.isArray(payload.charger_types) && payload.charger_types.length > 0) {
            const types = item.charger_types || [];
            if (!payload.charger_types.some((t) => types.includes(t))) return false;
          }
          if (payload.max_hourly_price !== null && payload.max_hourly_price !== undefined) {
            if (item.hourly_price === null || Number(item.hourly_price) > Number(payload.max_hourly_price)) return false;
          }
          if (payload.max_monthly_price !== null && payload.max_monthly_price !== undefined) {
            if (item.monthly_price === null || Number(item.monthly_price) > Number(payload.max_monthly_price)) return false;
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
      if (sortBy === "hourly_price") return (a.hourly_price ?? 999999) - (b.hourly_price ?? 999999);
      if (sortBy === "monthly_price") return (a.monthly_price ?? 999999) - (b.monthly_price ?? 999999);
      if (a.distance_m !== null && b.distance_m !== null) return a.distance_m - b.distance_m;
      return (b.status === "verified" ? 1 : 0) - (a.status === "verified" ? 1 : 0);
    });

    const limit = Math.max(1, Math.min(Number(payload.limit || 20), 50));
    const offset = Math.max(0, Number(payload.offset || 0));
    const paged = matched.slice(offset, offset + limit);

    let availableCities = [];
    if (matched.length === 0 && offset === 0) {
      const allValid = await db.select("parking_lots", { select: "city", status: "in.(unverified,verified)", limit: 500 });
      availableCities = [...new Set(allValid.map((r) => r.city).filter(Boolean))];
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

  // 以下接口均需登录态
  if (!openid) return fail("请先使用微信登录", "UNAUTHORIZED", 401);

  // 5. UGC 发布停车场（频控 + 独立多模态 AI 同步前置审核 Fail-Closed）
  if (action === "submit-parking") {
    const validation = validateParkingPayload(payload);
    if (!validation.valid) return fail(validation.errors[0], "VALIDATION_ERROR", 400, { errors: validation.errors });
    const input = validation.data;

    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const [users, recentRows] = await Promise.all([
      db.select("users", { openid: `eq.${openid}`, limit: 1 }),
      db.select("parking_lots", { select: "id", creator_openid: `eq.${openid}`, created_at: `gte.${oneHourAgo}` }),
    ]);

    const rate = checkRateLimit(recentRows.length, MAX_PUBLISH_PER_HOUR);
    if (!rate.allowed) return fail(`发布过于频繁，每小时最多发布 ${MAX_PUBLISH_PER_HOUR} 个停车场`, "RATE_LIMIT_EXCEEDED", 429);

    const textPayload = [
      `停车场名称：${input.name}`,
      `城市区域：${input.city} ${input.district}`,
      `详细地址：${input.address}`,
      `收费标准：${input.fee_desc}`,
      `标签：${input.policy_tags.join("、")}`,
      `简介：${input.description}`,
    ].join("\n");

    const mod = await runSyncModeration({
      textPayload,
      imageUrls: input.tmp_image_paths,
      config: {
        apiBaseUrl: env.AI_API_BASE_URL || "",
        apiKey: env.AI_API_KEY || "",
        textModel: env.AI_TEXT_MODEL || "qwen-turbo",
        visionModel: env.AI_VISION_MODEL || "qwen-vl-plus",
      },
      fetchFn,
    });

    if (!mod.passed) {
      await db.insert("audit_logs", {
        target_type: "parking",
        target_id: null,
        submitter_openid: openid,
        ai_result: mod,
        action_taken: mod.action === "blocked" ? "blocked" : "error_blocked",
      }).catch(() => {});
      return fail(mod.reason, mod.action === "blocked" ? "MODERATION_BLOCKED" : "MODERATION_UNAVAILABLE", mod.action === "blocked" ? 400 : 503);
    }

    const userRow = users[0];
    const inserted = await db.insert("parking_lots", {
      name: input.name,
      city: input.city,
      district: input.district,
      address: input.address,
      lng: input.lng,
      lat: input.lat,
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
      status: userRow && userRow.role === "admin" ? "verified" : "unverified",
      reward_granted: Boolean(userRow && userRow.role === "admin"),
      creator_openid: openid,
    });

    await db.insert("audit_logs", {
      target_type: "parking",
      target_id: inserted.id,
      submitter_openid: openid,
      ai_result: mod,
      action_taken: "pass",
    }).catch(() => {});

    return ok({ parking: inserted }, 201);
  }

  // 6. 政策纠错提交
  if (action === "submit-correction") {
    const validation = validateCorrectionPayload(payload);
    if (!validation.valid) return fail(validation.errors[0], "VALIDATION_ERROR", 400, { errors: validation.errors });
    const input = validation.data;

    const lots = await db.select("parking_lots", { id: `eq.${input.parking_id}`, status: "in.(unverified,verified)", limit: 1 });
    const parking = lots[0];
    if (!parking) return fail("关联的停车场不存在或已下架", "PARKING_NOT_FOUND", 404);

    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const recentRows = await db.select("corrections", { select: "id", reporter_openid: `eq.${openid}`, created_at: `gte.${oneHourAgo}` });
    if (!checkRateLimit(recentRows.length, MAX_CORRECTION_PER_HOUR).allowed) {
      return fail(`提交纠错过于频繁，每小时最多提交 ${MAX_CORRECTION_PER_HOUR} 次`, "RATE_LIMIT_EXCEEDED", 429);
    }

    const mod = await runSyncModeration({
      textPayload: `目标停车场：${parking.name}\n纠错类型：${input.types.join("、")}\n纠错说明：${input.content}`,
      imageUrls: input.tmp_image_paths,
      config: {
        apiBaseUrl: env.AI_API_BASE_URL || "",
        apiKey: env.AI_API_KEY || "",
        textModel: env.AI_TEXT_MODEL || "qwen-turbo",
        visionModel: env.AI_VISION_MODEL || "qwen-vl-plus",
      },
      fetchFn,
    });

    if (!mod.passed) {
      await db.insert("audit_logs", {
        target_type: "correction",
        target_id: null,
        submitter_openid: openid,
        ai_result: mod,
        action_taken: mod.action === "blocked" ? "blocked" : "error_blocked",
      }).catch(() => {});
      return fail(mod.reason, mod.action === "blocked" ? "MODERATION_BLOCKED" : "MODERATION_UNAVAILABLE", mod.action === "blocked" ? 400 : 503);
    }

    const inserted = await db.insert("corrections", {
      parking_id: parking.id,
      parking_name: parking.name,
      types: input.types,
      content: input.content,
      images: input.tmp_image_paths,
      status: "pending",
      reporter_openid: openid,
    });

    await db.update("parking_lots", { id: `eq.${parking.id}` }, {
      pending_correction_count: Number(parking.pending_correction_count || 0) + 1,
      updated_at: new Date().toISOString(),
    });

    return ok({ correction: inserted }, 201);
  }

  // 7. 个人中心数据与积分会员体系
  if (action === "user-data") {
    const subAction = payload.action || "";

    if (subAction === "get_profile") {
      const rows = await db.select("users", { openid: `eq.${openid}`, limit: 1 });
      if (!rows[0]) return fail("用户档案不存在", "NOT_FOUND", 404);
      return ok({ user: formatUserProfile(rows[0]) });
    }

    if (subAction === "update_profile" || subAction === "update_nickname") {
      const rows = await db.select("users", { openid: `eq.${openid}`, limit: 1 });
      if (!rows[0]) return fail("用户档案不存在", "NOT_FOUND", 404);
      const patch = {};
      if (typeof payload.nickname === "string" && payload.nickname.trim()) {
        const nick = payload.nickname.trim();
        if (nick.length > 24) return fail("昵称长度不能超过 24 个字符", "INVALID_NICKNAME", 400);
        patch.nickname = nick;
      }
      if (typeof payload.avatar_url === "string" && payload.avatar_url.trim()) {
        patch.avatar_url = payload.avatar_url.trim().slice(0, 200000);
      }
      const updated = await db.update("users", { id: `eq.${rows[0].id}` }, { ...patch, updated_at: new Date().toISOString() });
      return ok({ user: formatUserProfile(updated[0] || { ...rows[0], ...patch }) });
    }

    if (subAction === "my_publications") {
      const items = await db.select("parking_lots", { creator_openid: `eq.${openid}`, order: "created_at.desc", limit: 50 });
      return ok({ items });
    }

    if (subAction === "my_corrections") {
      const items = await db.select("corrections", { reporter_openid: `eq.${openid}`, order: "created_at.desc", limit: 50 });
      return ok({ items });
    }

    if (subAction === "my_point_logs") {
      const items = await db.select("point_logs", { user_openid: `eq.${openid}`, order: "created_at.desc", limit: 50 });
      return ok({ items });
    }

    if (subAction === "my_favorites") {
      const favs = await db.select("user_favorites", { user_openid: `eq.${openid}`, order: "created_at.desc", limit: 50 });
      const ids = favs.map((f) => f.parking_id).filter(Boolean);
      if (ids.length === 0) return ok({ items: [] });
      const items = await db.select("parking_lots", {
        id: `in.(${ids.join(",")})`,
        status: "in.(unverified,verified)",
        limit: 50,
      });
      return ok({ items });
    }

    if (subAction === "toggle_favorite") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      if (!parkingId) return fail("缺少停车场 ID", "MISSING_ID", 400);
      const existing = await db.select("user_favorites", { user_openid: `eq.${openid}`, parking_id: `eq.${parkingId}`, limit: 1 });
      if (existing.length > 0) {
        await db.remove("user_favorites", { user_openid: `eq.${openid}`, parking_id: `eq.${parkingId}` });
        return ok({ favorited: false });
      }
      await db.insert("user_favorites", { user_openid: openid, parking_id: parkingId });
      return ok({ favorited: true });
    }

    if (subAction === "redeem_monthly_vip") {
      const rows = await db.select("users", { openid: `eq.${openid}`, limit: 1 });
      const userRow = rows[0];
      if (!userRow) return fail("用户档案不存在", "NOT_FOUND", 404);
      if (userRow.membership_type === "lifetime") return fail("您已是终身会员，无需再兑换月度会员", "ALREADY_LIFETIME_VIP", 400);

      const pts = Number(userRow.points || 0);
      if (pts < MONTHLY_VIP_COST_POINTS) {
        return fail(`当前积分不足（${pts}/${MONTHLY_VIP_COST_POINTS}），还差 ${MONTHLY_VIP_COST_POINTS - pts} 积分`, "INSUFFICIENT_POINTS", 400);
      }

      const now = new Date();
      const baseMs =
        userRow.membership_type === "monthly" &&
        userRow.membership_expire_at &&
        new Date(userRow.membership_expire_at).getTime() > now.getTime()
          ? new Date(userRow.membership_expire_at).getTime()
          : now.getTime();
      const newExpire = new Date(baseMs + MONTHLY_VIP_DAYS * 24 * 3600 * 1000).toISOString();
      const nextPoints = pts - MONTHLY_VIP_COST_POINTS;

      const updated = await db.update("users", { id: `eq.${userRow.id}` }, {
        points: nextPoints,
        membership_type: "monthly",
        membership_expire_at: newExpire,
        updated_at: now.toISOString(),
      });

      await db.insert("point_logs", {
        user_openid: openid,
        delta: -MONTHLY_VIP_COST_POINTS,
        type: "redeem_monthly",
        remark: `兑换 ${MONTHLY_VIP_DAYS} 天免广告会员`,
      });

      return ok({ user: formatUserProfile(updated[0] || { ...userRow, points: nextPoints, membership_type: "monthly", membership_expire_at: newExpire }, now) });
    }

    if (subAction === "create_lifetime_order") {
      const rows = await db.select("users", { openid: `eq.${openid}`, limit: 1 });
      const userRow = rows[0];
      if (!userRow) return fail("用户档案不存在", "NOT_FOUND", 404);
      if (userRow.membership_type === "lifetime") return fail("您已是终身会员，无需重复开通", "ALREADY_LIFETIME_VIP", 400);

      const outTradeNo = `VIP${Date.now()}${Math.floor(Math.random() * 9000 + 1000)}`;
      await db.insert("membership_orders", {
        out_trade_no: outTradeNo,
        user_openid: openid,
        plan: "lifetime",
        amount_fen: LIFETIME_VIP_PRICE_FEN,
        status: "pending",
      });

      return fail(
        "请在微信支付商户平台配置商户号后接入统一支付下单（订单已生成）",
        "PAY_NOT_CONFIGURED",
        400,
        { out_trade_no: outTradeNo, amount_fen: LIFETIME_VIP_PRICE_FEN },
      );
    }

    return fail("不支持的个人操作", "INVALID_ACTION", 400);
  }

  // 8. 管理员审核台（实时查库校验 admin 权限 + 核实通过奖励 2 积分）
  if (action === "admin-review") {
    const userRows = await db.select("users", { openid: `eq.${openid}`, limit: 1 });
    if (!userRows[0] || userRows[0].role !== "admin") return fail("无权访问管理员审核台", "FORBIDDEN", 403);

    const subAction = payload.action || "";
    if (subAction === "list_unverified") {
      const items = await db.select("parking_lots", { status: "eq.unverified", order: "created_at.asc", limit: 50 });
      return ok({ items });
    }

    if (subAction === "review_parking") {
      const parkingId = typeof payload.parking_id === "string" ? payload.parking_id.trim() : "";
      const decision = payload.decision === "verified" || payload.decision === "rejected" ? payload.decision : null;
      if (!parkingId || !decision) return fail("缺少合法审核参数", "INVALID_PARAMS", 400);

      const lots = await db.select("parking_lots", { id: `eq.${parkingId}`, limit: 1 });
      const beforeLot = lots[0];
      if (!beforeLot) return fail("目标停车场不存在", "NOT_FOUND", 404);

      const shouldReward =
        decision === "verified" &&
        beforeLot.status === "unverified" &&
        !beforeLot.reward_granted &&
        Boolean(beforeLot.creator_openid) &&
        beforeLot.creator_openid !== "seed_admin";

      const nowIso = new Date().toISOString();
      const updatedLots = await db.update("parking_lots", { id: `eq.${parkingId}` }, {
        ...pickParkingUpdates(payload.updates),
        status: decision,
        ...(shouldReward ? { reward_granted: true } : {}),
        updated_at: nowIso,
      });

      let rewardPointsGranted = 0;
      if (shouldReward) {
        const creators = await db.select("users", { openid: `eq.${beforeLot.creator_openid}`, limit: 1 });
        if (creators[0]) {
          await db.update("users", { id: `eq.${creators[0].id}` }, {
            points: Number(creators[0].points || 0) + PUBLISH_REWARD_POINTS,
            total_points_earned: Number(creators[0].total_points_earned || 0) + PUBLISH_REWARD_POINTS,
            updated_at: nowIso,
          });
        }
        await db.insert("point_logs", {
          user_openid: beforeLot.creator_openid,
          delta: PUBLISH_REWARD_POINTS,
          type: "publish_verified",
          ref_id: parkingId,
          remark: `发布车场「${beforeLot.name}」核实通过奖励`,
        });
        rewardPointsGranted = PUBLISH_REWARD_POINTS;
      }

      return ok({ item: updatedLots[0] || beforeLot, reward_points_granted: rewardPointsGranted });
    }

    if (subAction === "list_corrections") {
      const rows = await db.select("corrections", { status: "eq.pending", order: "created_at.asc", limit: 50 });
      const ids = [...new Set(rows.map((r) => r.parking_id).filter(Boolean))];
      const lotMap = new Map();
      if (ids.length > 0) {
        const lots = await db.select("parking_lots", { id: `in.(${ids.join(",")})`, limit: 50 });
        for (const l of lots) lotMap.set(l.id, l);
      }
      return ok({ items: rows.map((r) => ({ ...r, parking_lots: lotMap.get(r.parking_id) || null })) });
    }

    if (subAction === "review_correction") {
      const correctionId = typeof payload.correction_id === "string" ? payload.correction_id.trim() : "";
      const decision = payload.decision === "adopted" || payload.decision === "dismissed" ? payload.decision : null;
      const reviewerNote = typeof payload.reviewer_note === "string" ? payload.reviewer_note.trim().slice(0, 200) : "";
      if (!correctionId || !decision) return fail("缺少合法纠错审核参数", "INVALID_PARAMS", 400);

      const corrs = await db.select("corrections", { id: `eq.${correctionId}`, limit: 1 });
      const corr = corrs[0];
      if (!corr) return fail("纠错工单不存在", "NOT_FOUND", 404);
      if (corr.status !== "pending") return fail("该纠错工单已处理", "ALREADY_REVIEWED", 409);

      const nowIso = new Date().toISOString();
      const lots = await db.select("parking_lots", { id: `eq.${corr.parking_id}`, limit: 1 });
      if (lots[0]) {
        const patch = {
          pending_correction_count: Math.max(0, Number(lots[0].pending_correction_count || 0) - 1),
          updated_at: nowIso,
        };
        if (decision === "adopted") {
          Object.assign(patch, pickParkingUpdates(payload.parking_updates), { status: "verified" });
        }
        await db.update("parking_lots", { id: `eq.${lots[0].id}` }, patch);
      }

      const updated = await db.update("corrections", { id: `eq.${correctionId}` }, {
        status: decision,
        reviewer_note: reviewerNote,
        updated_at: nowIso,
      });
      return ok({ item: updated[0] || corr });
    }

    return fail("不支持的管理操作", "INVALID_ACTION", 400);
  }

  return fail(`未知的 action: ${action}`, "UNKNOWN_ACTION", 400);
}

module.exports = { handleRequest, formatUserProfile, isActiveMember };
