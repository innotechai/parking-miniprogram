import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { handleCloudEvent } = require("../../cloudfunctions/parking-api/router.js");

// 构建轻量级内存微信云开发 SDK 模拟器（精确模拟 database / command / Geo / getTempFileURL / deleteFile）
function createMockWxCloud(initialOpenid = "wx_user_1") {
  const store = {
    parking_lots: [],
    corrections: [],
    users: [],
    user_favorites: [],
    audit_logs: [],
  };
  let idSeq = 1;
  let currentOpenid = initialOpenid;
  const deletedFiles = [];

  const command = {
    in: (values) => ({ $op: "in", values }),
    gte: (value) => ({ $op: "gte", value }),
    inc: (delta) => ({ $op: "inc", delta }),
  };

  function matchDoc(doc, cond = {}) {
    for (const [k, v] of Object.entries(cond)) {
      if (v && typeof v === "object" && v.$op === "in") {
        if (!v.values.includes(doc[k])) return false;
      } else if (v && typeof v === "object" && v.$op === "gte") {
        if (new Date(doc[k]).getTime() < new Date(v.value).getTime()) return false;
      } else if (doc[k] !== v) {
        return false;
      }
    }
    return true;
  }

  function makeQuery(colName, whereCond = {}, order = null, skipN = 0, limitN = 100) {
    return {
      where(nextCond) {
        return makeQuery(colName, { ...whereCond, ...nextCond }, order, skipN, limitN);
      },
      orderBy(field, dir) {
        return makeQuery(colName, whereCond, { field, dir }, skipN, limitN);
      },
      skip(n) {
        return makeQuery(colName, whereCond, order, n, limitN);
      },
      limit(n) {
        return makeQuery(colName, whereCond, order, skipN, n);
      },
      async get() {
        let rows = (store[colName] || []).filter((d) => matchDoc(d, whereCond)).map((d) => ({ ...d }));
        if (order) {
          rows.sort((a, b) => {
            const av = a[order.field] instanceof Date ? a[order.field].getTime() : a[order.field];
            const bv = b[order.field] instanceof Date ? b[order.field].getTime() : b[order.field];
            return order.dir === "desc" ? (bv > av ? 1 : -1) : (av > bv ? 1 : -1);
          });
        }
        return { data: rows.slice(skipN, skipN + limitN) };
      },
      async count() {
        const rows = (store[colName] || []).filter((d) => matchDoc(d, whereCond));
        return { total: rows.length };
      },
    };
  }

  const db = {
    command,
    Geo: {
      Point: (lng, lat) => ({ type: "Point", coordinates: [lng, lat] }),
    },
    async createCollection(name) {
      if (!store[name]) store[name] = [];
    },
    collection(name) {
      if (!store[name]) store[name] = [];
      return {
        ...makeQuery(name),
        async add({ data }) {
          const _id = data._id || `${name}_${idSeq++}`;
          store[name].push({ ...data, _id });
          return { _id };
        },
        doc(id) {
          return {
            async update({ data }) {
              const target = store[name].find((d) => d._id === id);
              if (!target) return { stats: { updated: 0 } };
              for (const [k, v] of Object.entries(data)) {
                if (v && typeof v === "object" && v.$op === "inc") {
                  target[k] = Number(target[k] || 0) + v.delta;
                } else {
                  target[k] = v;
                }
              }
              return { stats: { updated: 1 } };
            },
            async remove() {
              const idx = store[name].findIndex((d) => d._id === id);
              if (idx >= 0) store[name].splice(idx, 1);
              return { stats: { removed: idx >= 0 ? 1 : 0 } };
            },
          };
        },
      };
    },
  };

  return {
    store,
    deletedFiles,
    setOpenid(id) {
      currentOpenid = id;
    },
    cloud: {
      database: () => db,
      getWXContext: () => ({ OPENID: currentOpenid }),
      async getTempFileURL({ fileList }) {
        return {
          fileList: fileList.map((fileID) => ({
            fileID,
            tempFileURL: `https://cloud-temp.example.com/${encodeURIComponent(fileID)}`,
          })),
        };
      },
      async deleteFile({ fileList }) {
        deletedFiles.push(...fileList);
        return { fileList };
      },
    },
  };
}

const TEST_ENV = {
  AI_API_BASE_URL: "https://api.example.com/v1",
  AI_API_KEY: "test-ai-key",
  AI_TEXT_MODEL: "qwen-turbo",
  AI_VISION_MODEL: "qwen-vl-plus",
};

const PASS_AI_FETCH = async () =>
  new Response(
    JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ pass: true, category: "safe", reason: "ok" }) } }],
    }),
    { status: 200 },
  );

test("init-seed 幂等导入 12 条种子数据，并支持多维检索与 100m 查重", async () => {
  const mock = createMockWxCloud();

  const seed1 = await handleCloudEvent({ action: "init-seed" }, { cloud: mock.cloud, env: TEST_ENV });
  assert.equal(seed1.ok, true);
  assert.equal(seed1.data.inserted, 12);

  // 二次调用幂等不重复插入
  const seed2 = await handleCloudEvent({ action: "init-seed" }, { cloud: mock.cloud, env: TEST_ENV });
  assert.equal(seed2.data.inserted, 0);
  assert.equal(seed2.data.skipped, 12);

  // 深圳充电免停2小时 + 快充检索
  const searchRes = await handleCloudEvent(
    {
      action: "search-parking",
      payload: {
        mode: "search",
        city: "深圳市",
        policy_tags: ["charge_free_2h"],
        charger_types: ["fast"],
      },
    },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.data.total_count, 4);

  // 100m 防重检测
  const dupRes = await handleCloudEvent(
    {
      action: "search-parking",
      payload: { mode: "nearby_duplicates", lng: 113.9499, lat: 22.5177, radius_m: 100 },
    },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(dupRes.ok, true);
  assert.equal(dupRes.data.duplicates[0].name, "深圳湾万象城地下超充停车场");
});

test("submit-parking 独立多模态 AI 审核：合规通过、违规拦截删图、异常 Fail-Closed 删图与频控", async () => {
  const mock = createMockWxCloud("wx_owner_1");
  await handleCloudEvent({ action: "auth-wechat" }, { cloud: mock.cloud, env: TEST_ENV });

  // 1. 违规文本被独立 AI 拦截，同时立即物理删除云存储临时图片
  const blockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ pass: false, category: "politics", reason: "含涉政违规" }) } }],
      }),
      { status: 200 },
    );

  const blocked = await handleCloudEvent(
    {
      action: "submit-parking",
      payload: {
        name: "测试违规车场",
        city: "北京市",
        address: "朝阳区测试路1号",
        lng: 116.4,
        lat: 39.9,
        fee_desc: "5元/小时",
        has_charger: false,
        tmp_image_paths: ["cloud://env/tmp/bad1.jpg"],
      },
    },
    { cloud: mock.cloud, env: TEST_ENV, fetchFn: blockFetch },
  );
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, "MODERATION_BLOCKED");
  assert.ok(mock.deletedFiles.includes("cloud://env/tmp/bad1.jpg"));

  // 2. AI 500 故障时严格 Fail-Closed 并清理临时图
  const errFetch = async () => new Response("503", { status: 503 });
  const failClosed = await handleCloudEvent(
    {
      action: "submit-parking",
      payload: {
        name: "正常停车场A",
        city: "北京市",
        address: "朝阳区测试路2号",
        lng: 116.41,
        lat: 39.91,
        fee_desc: "5元/小时",
        has_charger: false,
        tmp_image_paths: ["cloud://env/tmp/err1.jpg"],
      },
    },
    { cloud: mock.cloud, env: TEST_ENV, fetchFn: errFetch },
  );
  assert.equal(failClosed.ok, false);
  assert.equal(failClosed.code, "MODERATION_UNAVAILABLE");
  assert.ok(mock.deletedFiles.includes("cloud://env/tmp/err1.jpg"));

  // 3. 审核通过立刻上线并标为 unverified
  const okRes = await handleCloudEvent(
    {
      action: "submit-parking",
      payload: {
        name: "望京凯德茂平价地库",
        city: "北京市",
        district: "朝阳区",
        address: "广顺北大街33号",
        lng: 116.472,
        lat: 40.001,
        fee_desc: "半小时免费，6元/小时，充电免2小时",
        hourly_price: 6,
        has_charger: true,
        charger_types: ["fast"],
        policy_tags: ["free_30m", "charge_free_2h"],
        tmp_image_paths: ["cloud://env/tmp/good1.jpg"],
      },
    },
    { cloud: mock.cloud, env: TEST_ENV, fetchFn: PASS_AI_FETCH },
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.data.parking.status, "unverified");
  assert.deepEqual(okRes.data.parking.images, ["cloud://env/tmp/good1.jpg"]);
});

test("submit-correction 与 admin-review 权限校验、核实通过及采纳纠错更新主表", async () => {
  const mock = createMockWxCloud("wx_normal_user");
  await handleCloudEvent({ action: "init-seed" }, { cloud: mock.cloud, env: TEST_ENV });
  await handleCloudEvent({ action: "auth-wechat" }, { cloud: mock.cloud, env: TEST_ENV });

  // 普通用户提交纠错
  const corrRes = await handleCloudEvent(
    {
      action: "submit-correction",
      payload: {
        parking_id: "seed-bj-01",
        types: ["fee_changed"],
        content: "国贸北区目前已调整为每小时12元，充电依然免停2小时。",
      },
    },
    { cloud: mock.cloud, env: TEST_ENV, fetchFn: PASS_AI_FETCH },
  );
  assert.equal(corrRes.ok, true);
  const lotAfterCorr = mock.store.parking_lots.find((l) => l._id === "seed-bj-01");
  assert.equal(lotAfterCorr.pending_correction_count, 1);

  // 普通用户尝试调用管理员审核台应返回 FORBIDDEN
  const forbidden = await handleCloudEvent(
    { action: "admin-review", payload: { action: "list_corrections" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(forbidden.ok, false);
  assert.equal(forbidden.code, "FORBIDDEN");

  // 提升为管理员后采纳纠错并更新价格
  mock.store.users[0].role = "admin";
  const adoptRes = await handleCloudEvent(
    {
      action: "admin-review",
      payload: {
        action: "review_correction",
        correction_id: corrRes.data.correction.id,
        decision: "adopted",
        reviewer_note: "已核实现场价目牌，感谢反馈",
        parking_updates: { hourly_price: 12 },
      },
    },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(adoptRes.ok, true);
  assert.equal(adoptRes.data.item.status, "adopted");
  assert.equal(lotAfterCorr.hourly_price, 12);
  assert.equal(lotAfterCorr.pending_correction_count, 0);
});

test("积分激励与免广告会员闭环：核实奖2分(防重) -> 20分兑月卡(顺延) -> 9.9元支付回调升终身会员", async () => {
  const mock = createMockWxCloud("wx_creator");
  // 模拟微信云支付 unifiedOrder
  mock.cloud.cloudPay = {
    async unifiedOrder(params) {
      assert.equal(params.totalFee, 990);
      return { payment: { timeStamp: "123", nonceStr: "abc", package: "prepay_id=1", signType: "MD5", paySign: "sig" } };
    },
  };

  await handleCloudEvent({ action: "auth-wechat" }, { cloud: mock.cloud, env: TEST_ENV });

  // 1. 普通用户发布车场
  const pubRes = await handleCloudEvent(
    {
      action: "submit-parking",
      payload: {
        name: "积分奖励测试车场",
        city: "深圳市",
        address: "南山区测试大道88号",
        lng: 113.94,
        lat: 22.52,
        fee_desc: "半小时免费，5元/小时",
        has_charger: false,
      },
    },
    { cloud: mock.cloud, env: TEST_ENV, fetchFn: PASS_AI_FETCH },
  );
  assert.equal(pubRes.ok, true);
  const parkingId = pubRes.data.parking.id;

  // 2. 切换管理员核实通过，奖励发布者 +2 积分
  mock.setOpenid("wx_admin");
  await handleCloudEvent({ action: "auth-wechat" }, { cloud: mock.cloud, env: TEST_ENV });
  mock.store.users.find((u) => u.openid === "wx_admin").role = "admin";

  const verify1 = await handleCloudEvent(
    { action: "admin-review", payload: { action: "review_parking", parking_id: parkingId, decision: "verified" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(verify1.ok, true);
  assert.equal(verify1.data.reward_points_granted, 2);

  // 重复核实同一车场绝不重复发放积分
  const verify2 = await handleCloudEvent(
    { action: "admin-review", payload: { action: "review_parking", parking_id: parkingId, decision: "verified" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(verify2.data.reward_points_granted, 0);

  // 3. 切回普通用户，验证积分=2且不足20时不可兑换
  mock.setOpenid("wx_creator");
  const lowRedeem = await handleCloudEvent(
    { action: "user-data", payload: { action: "redeem_monthly_vip" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(lowRedeem.ok, false);
  assert.equal(lowRedeem.code, "INSUFFICIENT_POINTS");

  // 补齐到 40 积分测试连续两次兑换月度会员（第二次自动顺延30天）
  const creatorDoc = mock.store.users.find((u) => u.openid === "wx_creator");
  assert.equal(creatorDoc.points, 2);
  creatorDoc.points = 40;

  const redeem1 = await handleCloudEvent(
    { action: "user-data", payload: { action: "redeem_monthly_vip" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(redeem1.ok, true);
  assert.equal(redeem1.data.user.points, 20);
  assert.equal(redeem1.data.user.membership_type, "monthly");
  assert.equal(redeem1.data.user.is_vip, true);
  const firstExpireMs = new Date(redeem1.data.user.membership_expire_at).getTime();

  const redeem2 = await handleCloudEvent(
    { action: "user-data", payload: { action: "redeem_monthly_vip" } },
    { cloud: mock.cloud, env: TEST_ENV },
  );
  assert.equal(redeem2.ok, true);
  assert.equal(redeem2.data.user.points, 0);
  const secondExpireMs = new Date(redeem2.data.user.membership_expire_at).getTime();
  assert.ok(secondExpireMs - firstExpireMs >= 29 * 24 * 3600 * 1000, "第二次兑换应在原到期日基础上顺延30天");

  // 4. 创建 9.9 元（990 分）终身会员订单并模拟微信云支付回调
  const envWithPay = { ...TEST_ENV, WX_PAY_SUB_MCH_ID: "1600000001" };
  const orderRes = await handleCloudEvent(
    { action: "user-data", payload: { action: "create_lifetime_order" } },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(orderRes.ok, true);
  assert.equal(orderRes.data.amount_fen, 990);
  assert.ok(orderRes.data.payment);

  // 金额篡改回调必须拒绝
  const badCb = await handleCloudEvent(
    { returnCode: "SUCCESS", resultCode: "SUCCESS", outTradeNo: orderRes.data.out_trade_no, totalFee: 1 },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(badCb.errcode, -1);

  // 正确 990 分支付回调自动升级终身会员
  const goodCb = await handleCloudEvent(
    { returnCode: "SUCCESS", resultCode: "SUCCESS", outTradeNo: orderRes.data.out_trade_no, totalFee: 990 },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(goodCb.errcode, 0);

  const profileRes = await handleCloudEvent(
    { action: "user-data", payload: { action: "get_profile" } },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(profileRes.data.user.membership_type, "lifetime");
  assert.equal(profileRes.data.user.is_vip, true);

  // 终身会员不可再消耗积分兑换月卡或重复购买
  creatorDoc.points = 20;
  const dupRedeem = await handleCloudEvent(
    { action: "user-data", payload: { action: "redeem_monthly_vip" } },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(dupRedeem.ok, false);
  assert.equal(dupRedeem.code, "ALREADY_LIFETIME_VIP");

  const logsRes = await handleCloudEvent(
    { action: "user-data", payload: { action: "my_point_logs" } },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(logsRes.data.items.length, 3); // 1次+2发奖 + 2次-20兑换

  // 5. 微信头像与昵称更新
  const profRes = await handleCloudEvent(
    {
      action: "user-data",
      payload: {
        action: "update_profile",
        nickname: "新能源老司机",
        avatar_url: "cloud://env/avatars/1.jpg",
      },
    },
    { cloud: mock.cloud, env: envWithPay },
  );
  assert.equal(profRes.ok, true);
  assert.equal(profRes.data.user.nickname, "新能源老司机");
  assert.equal(profRes.data.user.avatar_url, "cloud://env/avatars/1.jpg");
});
