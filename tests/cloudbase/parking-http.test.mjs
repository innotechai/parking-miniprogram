import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(import.meta.url);
const ROOT = resolve(import.meta.dirname, "../..");
const { handleRequest } = require("../../cloudbase/functions/parking-http/handler.js");

function createMemoryPostgrest() {
  const tables = {
    parking_lots: [],
    corrections: [],
    users: [],
    user_favorites: [],
    audit_logs: [],
    point_logs: [],
    membership_orders: [],
  };
  let seq = 1;

  function matches(row, queryParams = {}) {
    for (const [k, rawVal] of Object.entries(queryParams)) {
      if (k === "select" || k === "order" || k === "limit") continue;
      const val = String(rawVal);
      if (val.startsWith("eq.")) {
        if (String(row[k]) !== val.slice(3)) return false;
      } else if (val.startsWith("in.(") && val.endsWith(")")) {
        const list = val.slice(4, -1).split(",");
        if (!list.includes(String(row[k]))) return false;
      } else if (val.startsWith("gte.")) {
        if (new Date(row[k]).getTime() < new Date(val.slice(4)).getTime()) return false;
      }
    }
    return true;
  }

  return {
    tables,
    db: {
      async select(table, queryParams = {}) {
        let rows = (tables[table] || []).filter((r) => matches(r, queryParams)).map((r) => ({ ...r }));
        if (queryParams.limit) rows = rows.slice(0, Number(queryParams.limit));
        return rows;
      },
      async insert(table, row) {
        const created = {
          id: row.id || `cb-${table}-${seq++}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...row,
        };
        tables[table].push(created);
        return { ...created };
      },
      async update(table, queryParams, patch) {
        const updated = [];
        for (const row of tables[table] || []) {
          if (matches(row, queryParams)) {
            Object.assign(row, patch);
            updated.push({ ...row });
          }
        }
        return updated;
      },
      async remove(table, queryParams) {
        tables[table] = (tables[table] || []).filter((r) => !matches(r, queryParams));
      },
    },
  };
}

const TEST_ENV = {
  WECHAT_APPID: "wx7af40a8cd07c8fa9",
  WECHAT_APPSECRET: "test-secret",
  APP_JWT_SECRET: "test-jwt-secret-1234567890",
  AI_API_BASE_URL: "https://api.example.com/v1",
  AI_API_KEY: "test-ai-key",
  AI_TEXT_MODEL: "qwen-turbo",
  AI_VISION_MODEL: "qwen-vl-plus",
};

test("cloudbase/init-postgres.sql 包含 7 张核心表、12 条种子数据且不依赖 PostGIS", () => {
  const sqlPath = resolve(ROOT, "cloudbase/init-postgres.sql");
  assert.equal(existsSync(sqlPath), true);
  const sql = readFileSync(sqlPath, "utf-8");

  for (const tbl of [
    "parking_lots",
    "corrections",
    "users",
    "user_favorites",
    "audit_logs",
    "point_logs",
    "membership_orders",
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}`, "i"));
  }
  assert.doesNotMatch(sql, /CREATE EXTENSION.*postgis/i);
  assert.equal((sql.match(/'北京市'/g) || []).length, 6);
  assert.equal((sql.match(/'深圳市'/g) || []).length, 6);
});

test("CloudBase HTTP 云函数全链路：微信登录 -> 发布(AI审核) -> 核实奖2分 -> 20分兑月卡", async () => {
  const mem = createMemoryPostgrest();
  const mockFetch = async (input) => {
    const url = String(input);
    if (url.includes("sns/jscode2session")) {
      const code = new URL(url).searchParams.get("js_code");
      return new Response(JSON.stringify({ openid: `openid_${code}` }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ pass: true, category: "safe", reason: "ok" }) } }],
      }),
      { status: 200 },
    );
  };

  // 1. 普通用户微信登录
  const loginRes = await handleRequest(
    { action: "auth-wechat", payload: { code: "user1", nickname: "停优惠车主" } },
    { db: mem.db, env: TEST_ENV, fetchFn: mockFetch },
  );
  assert.equal(loginRes.statusCode, 200);
  const userToken = loginRes.body.data.token;
  assert.ok(userToken);

  // 2. 发布停车场
  const pubRes = await handleRequest(
    {
      action: "submit-parking",
      headers: { Authorization: `Bearer ${userToken}` },
      payload: {
        name: "深圳湾测试超充车场",
        city: "深圳市",
        address: "南山区海德三道1号",
        lng: 113.94,
        lat: 22.52,
        fee_desc: "半小时免费，5元/小时，充电免2小时",
        hourly_price: 5,
        has_charger: true,
        charger_types: ["fast"],
        policy_tags: ["free_30m", "charge_free_2h"],
      },
    },
    { db: mem.db, env: TEST_ENV, fetchFn: mockFetch },
  );
  assert.equal(pubRes.statusCode, 201);
  const parkingId = pubRes.body.data.parking.id;

  // 3. 管理员登录并核实通过（奖励 +2 积分且防重）
  const adminLogin = await handleRequest(
    { action: "auth-wechat", payload: { code: "admin1" } },
    { db: mem.db, env: TEST_ENV, fetchFn: mockFetch },
  );
  mem.tables.users.find((u) => u.openid === "openid_admin1").role = "admin";
  const adminToken = adminLogin.body.data.token;

  const verify1 = await handleRequest(
    {
      action: "admin-review",
      headers: { Authorization: `Bearer ${adminToken}` },
      payload: { action: "review_parking", parking_id: parkingId, decision: "verified" },
    },
    { db: mem.db, env: TEST_ENV, fetchFn: mockFetch },
  );
  assert.equal(verify1.statusCode, 200);
  assert.equal(verify1.body.data.reward_points_granted, 2);

  // 4. 补足 20 积分兑换 1 个月免广告会员
  const userDoc = mem.tables.users.find((u) => u.openid === "openid_user1");
  assert.equal(userDoc.points, 2);
  userDoc.points = 20;

  const redeem = await handleRequest(
    {
      action: "user-data",
      headers: { Authorization: `Bearer ${userToken}` },
      payload: { action: "redeem_monthly_vip" },
    },
    { db: mem.db, env: TEST_ENV, fetchFn: mockFetch },
  );
  assert.equal(redeem.statusCode, 200);
  assert.equal(redeem.body.data.user.is_vip, true);
  assert.equal(redeem.body.data.user.points, 0);
});
