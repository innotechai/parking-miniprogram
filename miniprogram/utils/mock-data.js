// 本地交互式 Mock 服务（当尚未配置真实 Supabase URL 时，完整支持筛选、地图、发布、AI审核演示、纠错、管理员审核）
const config = require("./config");
const { getPolicyLabel, getChargerLabel } = require("./format");

const SENSITIVE_DEMO_WORDS = ["涉黄", "涉毒", "毒品", "色情", "赌博", "反动", "暴恐", "加微信办证"];

function haversineMeters(lng1, lat1, lng2, lat2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const seedParkingLots = [
  {
    id: "10000000-0000-4000-8000-000000000001",
    name: "国贸商城北区地下充电停车场",
    city: "北京市",
    district: "朝阳区",
    address: "建国门外大街1号国贸商城北区B3层",
    lng: 116.4586,
    lat: 39.9096,
    fee_desc: "前30分钟免费，之后10元/小时，消费满300元减免2小时；新能源充电免停2小时",
    hourly_price: 10,
    daily_cap: 120,
    monthly_price: 1200,
    estimated_spaces: 680,
    has_charger: true,
    charger_types: ["fast", "super"],
    policy_tags: ["free_30m", "charge_free_2h", "consume_discount"],
    description: "B3层C区集中配有超充与快充桩，扫码充电订单满15分钟自动抵扣2小时停车费。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-20T08:00:00Z",
  },
  {
    id: "10000000-0000-4000-8000-000000000002",
    name: "朝阳合生汇地下车库（充电免停）",
    city: "北京市",
    district: "朝阳区",
    address: "西大望路甲21号合生汇B3-B4层",
    lng: 116.4787,
    lat: 39.8935,
    fee_desc: "前30分钟免费，6元/小时，消费满199元免停2小时；B4新能源专区充电免2小时",
    hourly_price: 6,
    daily_cap: 60,
    monthly_price: 800,
    estimated_spaces: 1200,
    has_charger: true,
    charger_types: ["fast", "slow"],
    policy_tags: ["free_30m", "charge_free_2h", "consume_discount"],
    description: "建议从九龙山路口东门进地库，B4层东南角快充位周内中午较充足。",
    images: [],
    status: "verified",
    pending_correction_count: 1,
    creator_openid: "seed_admin",
    created_at: "2026-11-20T08:10:00Z",
  },
  {
    id: "10000000-0000-4000-8000-000000000003",
    name: "中关村欧美汇地面及地下停车场",
    city: "北京市",
    district: "海淀区",
    address: "丹棱街甲1号欧美汇购物中心",
    lng: 116.3137,
    lat: 39.9803,
    fee_desc: "会员首小时免费，白天8元/小时，夜间21:00-次日7:00封顶15元",
    hourly_price: 8,
    daily_cap: 80,
    monthly_price: 900,
    estimated_spaces: 320,
    has_charger: true,
    charger_types: ["slow", "fast"],
    policy_tags: ["free_1h", "night_cap", "consume_discount"],
    description: "夜间封顶非常划算，适合在海淀黄庄附近加班或过夜停放，限高2.1米。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-20T08:20:00Z",
  },
  {
    id: "10000000-0000-4000-8000-000000000004",
    name: "望京SOHO T1/T2新能源超充站",
    city: "北京市",
    district: "朝阳区",
    address: "望京街10号望京SOHO地下B2层",
    lng: 116.4806,
    lat: 39.9964,
    fee_desc: "前30分钟免费，6元/小时，48元封顶；充电满20元免2小时停车费",
    hourly_price: 6,
    daily_cap: 48,
    monthly_price: 650,
    estimated_spaces: 550,
    has_charger: true,
    charger_types: ["super", "fast"],
    policy_tags: ["free_30m", "charge_free_2h"],
    description: "地库信号较好，支持800V超充桩，充完记得扫码核销停车费。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-20T08:30:00Z",
  },
  {
    id: "10000000-0000-4000-8000-000000000005",
    name: "西单大悦城周边平价公共立体车库",
    city: "北京市",
    district: "西城区",
    address: "西单北大街131号西侧辅路入口",
    lng: 116.3731,
    lat: 39.9107,
    fee_desc: "前30分钟免费，5元/小时，24小时封顶40元，月卡480元",
    hourly_price: 5,
    daily_cap: 40,
    monthly_price: 480,
    estimated_spaces: 180,
    has_charger: false,
    charger_types: [],
    policy_tags: ["free_30m", "night_cap"],
    description: "比核心商圈商场车库便宜一半，机械立体车位限宽1.9米。",
    images: [],
    status: "unverified",
    pending_correction_count: 0,
    creator_openid: "demo_other_user",
    created_at: "2026-11-22T10:00:00Z",
  },
  {
    id: "10000000-0000-4000-8000-000000000006",
    name: "亦庄龙湖天街露天及地库充电场",
    city: "北京市",
    district: "大兴区",
    address: "科创六街与经海路交叉口东南角",
    lng: 116.5649,
    lat: 39.7848,
    fee_desc: "会员前1小时免费，之后4元/小时，封顶28元；充电期间免收停车费",
    hourly_price: 4,
    daily_cap: 28,
    monthly_price: 360,
    estimated_spaces: 950,
    has_charger: true,
    charger_types: ["fast", "slow", "super"],
    policy_tags: ["free_1h", "charge_free_all", "consume_discount"],
    description: "车位宽敞，绑定车牌自动享消费减免，慢充适合通勤全天停放。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-20T08:50:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000001",
    name: "深圳湾万象城地下超充停车场",
    city: "深圳市",
    district: "南山区",
    address: "科苑南路2888号深圳湾万象城B2层",
    lng: 113.9499,
    lat: 22.5177,
    fee_desc: "前30分钟免费，首小时10元，之后5元/小时；超充/快充免停2小时",
    hourly_price: 10,
    daily_cap: 60,
    monthly_price: 1000,
    estimated_spaces: 820,
    has_charger: true,
    charger_types: ["super", "fast"],
    policy_tags: ["free_30m", "charge_free_2h", "consume_discount"],
    description: "B2层F区设有多座液冷超充桩，充电完成后在充电站页面一键申领2小时减免券。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:00:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000002",
    name: "南山海岸城购物中心地下停车场",
    city: "深圳市",
    district: "南山区",
    address: "文心五路33号海岸城广场B2层",
    lng: 113.9362,
    lat: 22.5168,
    fee_desc: "会员前1小时免费，之后5元/小时，消费满200元减免2小时；充电免停2小时",
    hourly_price: 5,
    daily_cap: 45,
    monthly_price: 600,
    estimated_spaces: 1100,
    has_charger: true,
    charger_types: ["fast", "slow"],
    policy_tags: ["free_1h", "charge_free_2h", "consume_discount"],
    description: "工作日下班后车位宽松，南山逛街吃晚饭首选。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:10:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000003",
    name: "高新园科技生态园快充示范停车场",
    city: "深圳市",
    district: "南山区",
    address: "沙河西路深圳湾科技生态园7栋地库",
    lng: 113.9547,
    lat: 22.5315,
    fee_desc: "前30分钟免费，5元/小时，夜间20:00后封顶10元，月卡450元；快充免停2小时",
    hourly_price: 5,
    daily_cap: 35,
    monthly_price: 450,
    estimated_spaces: 1500,
    has_charger: true,
    charger_types: ["fast", "super"],
    policy_tags: ["free_30m", "charge_free_2h", "night_cap"],
    description: "科技园片区性价比最高的大车库之一，快充桩数量多不用排队。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:20:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000004",
    name: "福田卓悦中心 One Avenue 地库",
    city: "深圳市",
    district: "福田区",
    address: "福华一路348号卓悦中心B3层",
    lng: 114.0663,
    lat: 22.5356,
    fee_desc: "前30分钟免费，首小时10元，慢充全免停车费，消费免2小时",
    hourly_price: 10,
    daily_cap: 60,
    monthly_price: 880,
    estimated_spaces: 1300,
    has_charger: true,
    charger_types: ["slow", "fast"],
    policy_tags: ["free_30m", "charge_free_all", "consume_discount"],
    description: "B3东区慢充位插枪即享充电全免，适合周末在福田CBD逛街。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:30:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000005",
    name: "宝安大仟里平价充电停车场",
    city: "深圳市",
    district: "宝安区",
    address: "海城路3号宝安大仟里购物中心B2层",
    lng: 113.8645,
    lat: 22.5707,
    fee_desc: "前1小时免费，4元/小时，超充/快充免停2小时，月卡400元",
    hourly_price: 4,
    daily_cap: 30,
    monthly_price: 400,
    estimated_spaces: 1400,
    has_charger: true,
    charger_types: ["fast", "slow", "super"],
    policy_tags: ["free_1h", "charge_free_2h", "consume_discount"],
    description: "西乡坪洲片区最省钱停车场，坡道宽好倒车。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:40:00Z",
  },
  {
    id: "20000000-0000-4000-8000-000000000006",
    name: "龙岗大运中心文体公园公益停车场",
    city: "深圳市",
    district: "龙岗区",
    address: "龙翔大道3001号大运中心南广场地面停车场",
    lng: 114.2156,
    lat: 22.6952,
    fee_desc: "非大型演出赛事日全天免费停车，带慢充和快充公共桩",
    hourly_price: 0,
    daily_cap: 0,
    monthly_price: null,
    estimated_spaces: 700,
    has_charger: true,
    charger_types: ["fast", "slow"],
    policy_tags: ["all_free", "charge_free_all"],
    description: "平时散步健身全天免费停，演唱会及体育赛事日会临时封闭。",
    images: [],
    status: "verified",
    pending_correction_count: 0,
    creator_openid: "seed_admin",
    created_at: "2026-11-21T08:50:00Z",
  },
];

const state = {
  user: {
    id: "mock-user-1",
    openid: "mock_openid_demo",
    nickname: "演示车主",
    role: "user",
    points: 18,
    total_points_earned: 18,
    membership_type: "none",
    membership_expire_at: null,
    is_vip: false,
  },
  pointLogs: [
    {
      id: "pl-demo-1",
      user_openid: "mock_openid_demo",
      delta: 2,
      type: "publish_verified",
      remark: "发布车场「朝阳合生汇地下车库」核实通过奖励（演示记录）",
      created_at: "2026-11-24T10:00:00Z",
    },
  ],
  parkingLots: seedParkingLots.map((item) => ({ ...item, reward_granted: item.status === "verified" })),
  corrections: [
    {
      id: "corr-demo-1",
      parking_id: "10000000-0000-4000-8000-000000000002",
      parking_name: "朝阳合生汇地下车库（充电免停）",
      types: ["policy_wrong"],
      content: "本周起B4层充电免停改为需商场任意消费满50元叠加，不再无门槛免2小时。",
      images: [],
      status: "pending",
      reporter_openid: "demo_other_user",
      reviewer_note: "",
      created_at: "2026-11-23T09:15:00Z",
    },
  ],
  favorites: new Set(["10000000-0000-4000-8000-000000000001"]),
};

const LANDMARK_COORDS_MAP = {
  国贸: { lng: 116.4586, lat: 39.9096, title: "国贸" },
  合生汇: { lng: 116.4787, lat: 39.8935, title: "合生汇" },
  中关村: { lng: 116.3137, lat: 39.9803, title: "中关村" },
  望京: { lng: 116.4806, lat: 39.9964, title: "望京" },
  西单: { lng: 116.3731, lat: 39.9107, title: "西单" },
  万象城: { lng: 113.9499, lat: 22.5177, title: "深圳湾万象城" },
  海岸城: { lng: 113.9362, lat: 22.5168, title: "海岸城" },
  科技园: { lng: 113.9547, lat: 22.5315, title: "科技园" },
  福田: { lng: 114.0663, lat: 22.5356, title: "福田CBD" },
};

function mockParseQuery(rawQuery) {
  const query = (rawQuery || "").trim();
  const policyTags = [];
  const chargerTypes = [];

  if (/快充/.test(query)) chargerTypes.push("fast");
  if (/慢充/.test(query)) chargerTypes.push("slow");
  if (/超充|液冷/.test(query)) chargerTypes.push("super");

  const hasCharger = chargerTypes.length > 0 || /充电/.test(query) ? true : null;

  if (/半小时免费|30分/.test(query)) policyTags.push("free_30m");
  if (/1小时免费|一小时免费/.test(query)) policyTags.push("free_1h");
  if (/充电免停?[2两]小时|充电免2h/i.test(query)) {
    policyTags.push("charge_free_2h");
  } else if (/充电全免|充电免费停/.test(query)) {
    policyTags.push("charge_free_all");
  }
  if (/消费减免|购物/.test(query)) policyTags.push("consume_discount");
  if (/夜间封顶|过夜/.test(query)) policyTags.push("night_cap");
  if (/免费停车|全天免费/.test(query)) policyTags.push("all_free");

  const monthlyMatch = query.match(/(?:月卡|包月)[^0-9]{0,8}?(\d+)/);
  const maxMonthly = monthlyMatch ? Number(monthlyMatch[1]) : null;
  const hourlyMatch = query.match(/(?:每小时|时价|小时)[^0-9]{0,8}?(\d+)/);
  const maxHourly = hourlyMatch ? Number(hourlyMatch[1]) : null;

  let locationLandmark = null;
  let landmarkLocation = null;
  const lmMatch = query.match(/([\u4e00-\u9fa5A-Za-z0-9]{2,16}?)(?:附近|周边|旁边)/);
  if (lmMatch) {
    locationLandmark = lmMatch[1].replace(/^(?:找个?|去|到|离)+/, "").trim();
    const matched = Object.keys(LANDMARK_COORDS_MAP).find((k) => locationLandmark.includes(k));
    if (matched) {
      landmarkLocation = LANDMARK_COORDS_MAP[matched];
    }
  }

  let sortBy = "distance";
  if (/月卡.*(?:便宜|低)/.test(query)) sortBy = "monthly_price";
  else if (/便宜|省钱|低价/.test(query)) sortBy = "hourly_price";

  const chips = [];
  if (locationLandmark) chips.push({ key: "location_landmark", label: `📍 ${locationLandmark}附近`, value: locationLandmark });
  policyTags.forEach((code) => chips.push({ key: "policy_tags", label: `🏷 ${getPolicyLabel(code)}`, value: code }));
  chargerTypes.forEach((code) => chips.push({ key: "charger_types", label: `⚡ ${getChargerLabel(code)}`, value: code }));
  if (chargerTypes.length === 0 && hasCharger) chips.push({ key: "has_charger", label: "⚡ 有充电桩", value: true });
  if (maxHourly !== null) chips.push({ key: "max_hourly_price", label: `💰 时价≤¥${maxHourly}`, value: maxHourly });
  if (maxMonthly !== null) chips.push({ key: "max_monthly_price", label: `💳 月卡≤¥${maxMonthly}`, value: maxMonthly });

  return {
    location_landmark: locationLandmark,
    keyword:
      !locationLandmark &&
      policyTags.length === 0 &&
      chargerTypes.length === 0 &&
      maxHourly === null &&
      maxMonthly === null
        ? query
        : null,
    policy_tags: policyTags,
    has_charger: hasCharger,
    charger_types: chargerTypes,
    max_hourly_price: maxHourly,
    max_monthly_price: maxMonthly,
    sort_by: sortBy,
    source: "mock",
    chips,
    landmark_location: landmarkLocation,
  };
}

function checkMockSensitive(text) {
  const hit = SENSITIVE_DEMO_WORDS.find((w) => text.includes(w));
  if (hit) {
    const err = new Error(`文本内容未通过独立 AI 合规审核：包含违禁词“${hit}”`);
    err.code = "MODERATION_BLOCKED";
    throw err;
  }
}

async function handleMockCall(name, payload = {}) {
  // 模拟轻微网络延迟，提供更真实的交互反馈
  await new Promise((r) => setTimeout(r, 120));

  if (name === "auth-wechat") {
    return { token: "mock-jwt-token", user: { ...state.user } };
  }

  if (name === "lbs-proxy") {
    if (payload.action === "reverse_geocode") {
      const isShenzhen = Number(payload.lat) < 26;
      return {
        province: isShenzhen ? "广东省" : "北京市",
        city: isShenzhen ? "深圳市" : "北京市",
        district: isShenzhen ? "南山区" : "朝阳区",
        address: isShenzhen ? "广东省深圳市南山区科苑南路" : "北京市朝阳区建国门外大街",
      };
    }
    return { location: null };
  }

  if (name === "parse-query-nlp") {
    return mockParseQuery(payload.query);
  }

  if (name === "search-parking") {
    const mode = payload.mode || "search";
    if (mode === "nearby_duplicates") {
      const duplicates = state.parkingLots
        .filter((lot) => lot.status !== "rejected")
        .map((lot) => ({
          ...lot,
          distance_m: haversineMeters(payload.lng, payload.lat, lot.lng, lot.lat),
        }))
        .filter((lot) => lot.distance_m <= (payload.radius_m || 100))
        .sort((a, b) => a.distance_m - b.distance_m);
      return { duplicates };
    }

    if (mode === "detail") {
      const item = state.parkingLots.find(
        (lot) => lot.id === payload.parking_id && lot.status !== "rejected",
      );
      if (!item) throw new Error("该停车场不存在或已下架");
      return {
        item: { ...item },
        is_favorited: state.favorites.has(item.id),
      };
    }

    const refLng = typeof payload.lng === "number" ? payload.lng : config.DEFAULT_COORDS.lng;
    const refLat = typeof payload.lat === "number" ? payload.lat : config.DEFAULT_COORDS.lat;

    let filtered = state.parkingLots
      .filter((lot) => lot.status === "verified" || lot.status === "unverified")
      .filter((lot) => !payload.city || lot.city === payload.city)
      .map((lot) => ({
        ...lot,
        distance_m: haversineMeters(refLng, refLat, lot.lng, lot.lat),
      }));

    if (payload.radius_m) {
      const within = filtered.filter((lot) => lot.distance_m <= payload.radius_m);
      filtered = within.length > 0 ? within : filtered;
    }
    if (payload.keyword) {
      const kw = String(payload.keyword).toLowerCase();
      filtered = filtered.filter(
        (lot) =>
          lot.name.toLowerCase().includes(kw) ||
          lot.address.toLowerCase().includes(kw) ||
          (lot.district || "").toLowerCase().includes(kw) ||
          (lot.description || "").toLowerCase().includes(kw),
      );
    }
    if (Array.isArray(payload.policy_tags) && payload.policy_tags.length > 0) {
      filtered = filtered.filter((lot) =>
        payload.policy_tags.every((t) => lot.policy_tags.includes(t)),
      );
    }
    if (typeof payload.has_charger === "boolean") {
      filtered = filtered.filter((lot) => lot.has_charger === payload.has_charger);
    }
    if (Array.isArray(payload.charger_types) && payload.charger_types.length > 0) {
      filtered = filtered.filter((lot) =>
        payload.charger_types.some((t) => lot.charger_types.includes(t)),
      );
    }
    if (payload.max_hourly_price !== null && payload.max_hourly_price !== undefined) {
      filtered = filtered.filter(
        (lot) => lot.hourly_price !== null && lot.hourly_price <= Number(payload.max_hourly_price),
      );
    }
    if (payload.max_monthly_price !== null && payload.max_monthly_price !== undefined) {
      filtered = filtered.filter(
        (lot) => lot.monthly_price !== null && lot.monthly_price <= Number(payload.max_monthly_price),
      );
    }

    const sortBy = payload.sort_by || "distance";
    filtered.sort((a, b) => {
      if (sortBy === "hourly_price") {
        return (a.hourly_price ?? 99999) - (b.hourly_price ?? 99999);
      }
      if (sortBy === "monthly_price") {
        return (a.monthly_price ?? 99999) - (b.monthly_price ?? 99999);
      }
      return a.distance_m - b.distance_m;
    });

    const offset = Number(payload.offset || 0);
    const limit = Number(payload.limit || 20);
    const paged = filtered.slice(offset, offset + limit);
    const availableCities = [...new Set(state.parkingLots.map((l) => l.city))];

    return {
      items: paged,
      total_count: filtered.length,
      limit,
      offset,
      available_cities: filtered.length === 0 ? availableCities : [],
    };
  }

  if (name === "submit-parking") {
    checkMockSensitive(
      `${payload.name} ${payload.address} ${payload.fee_desc} ${payload.description || ""} ${(payload.policy_tags || []).join(" ")}`,
    );
    const newLot = {
      id: `mock-lot-${Date.now()}`,
      name: payload.name,
      city: payload.city || config.DEFAULT_CITY,
      district: payload.district || "",
      address: payload.address,
      lng: Number(payload.lng),
      lat: Number(payload.lat),
      fee_desc: payload.fee_desc,
      hourly_price: payload.hourly_price !== "" && payload.hourly_price !== null ? Number(payload.hourly_price) : null,
      daily_cap: payload.daily_cap !== "" && payload.daily_cap !== null ? Number(payload.daily_cap) : null,
      monthly_price: payload.monthly_price !== "" && payload.monthly_price !== null ? Number(payload.monthly_price) : null,
      estimated_spaces: payload.estimated_spaces ? Number(payload.estimated_spaces) : null,
      has_charger: Boolean(payload.has_charger),
      charger_types: payload.has_charger ? payload.charger_types || [] : [],
      policy_tags: payload.policy_tags || [],
      description: payload.description || "",
      images: payload.tmp_image_paths || [],
      status: state.user.role === "admin" ? "verified" : "unverified",
      pending_correction_count: 0,
      creator_openid: state.user.openid,
      created_at: new Date().toISOString(),
    };
    state.parkingLots.unshift(newLot);
    return { parking: newLot };
  }

  if (name === "submit-correction") {
    checkMockSensitive(payload.content || "");
    const parking = state.parkingLots.find((l) => l.id === payload.parking_id);
    if (!parking) throw new Error("未找到关联车场");
    const corr = {
      id: `mock-corr-${Date.now()}`,
      parking_id: parking.id,
      parking_name: parking.name,
      types: payload.types || [],
      content: payload.content,
      images: payload.tmp_image_paths || [],
      status: "pending",
      reporter_openid: state.user.openid,
      reviewer_note: "",
      created_at: new Date().toISOString(),
    };
    state.corrections.unshift(corr);
    parking.pending_correction_count += 1;
    return { correction: corr };
  }

  if (name === "user-data") {
    if (payload.action === "my_publications") {
      return {
        items: state.parkingLots.filter((l) => l.creator_openid === state.user.openid),
      };
    }
    if (payload.action === "my_corrections") {
      return {
        items: state.corrections.filter((c) => c.reporter_openid === state.user.openid),
      };
    }
    if (payload.action === "my_favorites") {
      return {
        items: state.parkingLots.filter(
          (l) => state.favorites.has(l.id) && l.status !== "rejected",
        ),
      };
    }
    if (payload.action === "toggle_favorite") {
      if (state.favorites.has(payload.parking_id)) {
        state.favorites.delete(payload.parking_id);
        return { favorited: false };
      }
      state.favorites.add(payload.parking_id);
      return { favorited: true };
    }
    if (payload.action === "update_nickname") {
      state.user.nickname = payload.nickname;
      return { user: { ...state.user } };
    }
    if (payload.action === "get_profile") {
      return { user: { ...state.user } };
    }
    if (payload.action === "my_point_logs") {
      return {
        items: state.pointLogs.filter((l) => l.user_openid === state.user.openid),
      };
    }
    if (payload.action === "redeem_monthly_vip") {
      if (state.user.membership_type === "lifetime") {
        throw new Error("您已是终身会员，无需再兑换月度会员");
      }
      if (state.user.points < 20) {
        throw new Error(`当前积分不足（${state.user.points}/20），还差 ${20 - state.user.points} 积分可兑换 1 个月会员`);
      }
      const now = Date.now();
      const base =
        state.user.membership_type === "monthly" &&
        state.user.membership_expire_at &&
        new Date(state.user.membership_expire_at).getTime() > now
          ? new Date(state.user.membership_expire_at).getTime()
          : now;
      state.user.points -= 20;
      state.user.membership_type = "monthly";
      state.user.membership_expire_at = new Date(base + 30 * 24 * 3600 * 1000).toISOString();
      state.user.is_vip = true;
      state.pointLogs.unshift({
        id: `pl-${Date.now()}`,
        user_openid: state.user.openid,
        delta: -20,
        type: "redeem_monthly",
        remark: "兑换 30 天免广告会员",
        created_at: new Date().toISOString(),
      });
      return { user: { ...state.user } };
    }
    if (payload.action === "create_lifetime_order") {
      if (state.user.membership_type === "lifetime") {
        throw new Error("您已是终身会员，无需重复开通");
      }
      return {
        out_trade_no: `MOCK_VIP_${Date.now()}`,
        amount_fen: 990,
        mock_pay: true,
      };
    }
    if (payload.action === "mock_confirm_lifetime_pay") {
      state.user.membership_type = "lifetime";
      state.user.membership_expire_at = null;
      state.user.is_vip = true;
      return { user: { ...state.user } };
    }
    if (payload.action === "mock_toggle_role") {
      state.user.role = state.user.role === "admin" ? "user" : "admin";
      return { user: { ...state.user } };
    }
  }

  if (name === "admin-review") {
    if (state.user.role !== "admin") throw new Error("请先开启管理员模式");
    if (payload.action === "list_unverified") {
      return {
        items: state.parkingLots.filter((l) => l.status === "unverified"),
      };
    }
    if (payload.action === "review_parking") {
      const lot = state.parkingLots.find((l) => l.id === payload.parking_id);
      let rewardPointsGranted = 0;
      if (lot) {
        const shouldReward =
          payload.decision === "verified" &&
          lot.status === "unverified" &&
          !lot.reward_granted;
        Object.assign(lot, payload.updates || {}, {
          status: payload.decision,
          ...(shouldReward ? { reward_granted: true } : {}),
        });
        if (shouldReward) {
          state.user.points += 2;
          state.user.total_points_earned += 2;
          state.pointLogs.unshift({
            id: `pl-${Date.now()}`,
            user_openid: state.user.openid,
            delta: 2,
            type: "publish_verified",
            remark: `发布车场「${lot.name}」核实通过奖励`,
            created_at: new Date().toISOString(),
          });
          rewardPointsGranted = 2;
        }
      }
      return { item: lot, reward_points_granted: rewardPointsGranted };
    }
    if (payload.action === "list_corrections") {
      return {
        items: state.corrections
          .filter((c) => c.status === "pending")
          .map((c) => ({
            ...c,
            parking_lots: state.parkingLots.find((l) => l.id === c.parking_id) || null,
          })),
      };
    }
    if (payload.action === "review_correction") {
      const corr = state.corrections.find((c) => c.id === payload.correction_id);
      if (corr) {
        corr.status = payload.decision;
        corr.reviewer_note = payload.reviewer_note || "";
        const lot = state.parkingLots.find((l) => l.id === corr.parking_id);
        if (lot) {
          if (payload.decision === "adopted" && payload.parking_updates) {
            Object.assign(lot, payload.parking_updates, { status: "verified" });
          }
          lot.pending_correction_count = Math.max(0, lot.pending_correction_count - 1);
        }
      }
      return { item: corr };
    }
  }

  return {};
}

module.exports = {
  handleMockCall,
  getMockUser: () => ({ ...state.user }),
};
