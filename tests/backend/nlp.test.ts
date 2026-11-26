import test from "node:test";
import assert from "node:assert/strict";
import {
  fallbackParseQuery,
  parseQueryWithLLM,
  buildFilterChips,
} from "../../supabase/functions/_shared/nlp.ts";

test("本地规则解析复合查询：地标 + 快充 + 充电免停2小时 + 月卡价格上限", () => {
  const parsed = fallbackParseQuery("万象城附近有快充、充电免停2小时、月卡不超过500的");
  assert.equal(parsed.source, "fallback");
  assert.equal(parsed.location_landmark, "万象城");
  assert.equal(parsed.has_charger, true);
  assert.deepEqual(parsed.charger_types, ["fast"]);
  assert.deepEqual(parsed.policy_tags, ["charge_free_2h"]);
  assert.equal(parsed.max_monthly_price, 500);
  assert.equal(parsed.sort_by, "distance");

  const chips = buildFilterChips(parsed);
  assert.ok(chips.some((c) => c.key === "location_landmark" && c.label.includes("万象城")));
  assert.ok(chips.some((c) => c.key === "charger_types" && c.value === "fast"));
  assert.ok(chips.some((c) => c.key === "policy_tags" && c.value === "charge_free_2h"));
  assert.ok(chips.some((c) => c.key === "max_monthly_price"));
});

test("本地规则解析价格优先、超充与半小时免费条件", () => {
  const parsed = fallbackParseQuery("找最便宜的半小时免费、有超充，每小时不超过8元");
  assert.equal(parsed.has_charger, true);
  assert.deepEqual(parsed.charger_types, ["super"]);
  assert.deepEqual(parsed.policy_tags, ["free_30m"]);
  assert.equal(parsed.max_hourly_price, 8);
  assert.equal(parsed.sort_by, "hourly_price");
});

test("LLM 正常返回结构化 JSON 时优先采纳并生成条件胶囊", async () => {
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                location_landmark: "国贸",
                keyword: null,
                policy_tags: ["charge_free_2h", "consume_discount"],
                has_charger: true,
                charger_types: ["super", "fast"],
                max_hourly_price: 10,
                max_monthly_price: null,
                sort_by: "distance",
              }),
            },
          },
        ],
      }),
      { status: 200 },
    );

  const parsed = await parseQueryWithLLM(
    "国贸周边充电免2小时有消费减免的快充或超充",
    "北京市",
    {
      apiBaseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      model: "test-model",
    },
    mockFetch,
  );

  assert.equal(parsed.source, "llm");
  assert.equal(parsed.location_landmark, "国贸");
  assert.deepEqual(parsed.policy_tags, ["charge_free_2h", "consume_discount"]);
  assert.deepEqual(parsed.charger_types, ["super", "fast"]);
  assert.equal(parsed.max_hourly_price, 10);
});

test("LLM 超时或返回非法 JSON 时无感降级到本地规则", async () => {
  const errorFetch = async () => new Response("Internal Error", { status: 500 });
  const res1 = await parseQueryWithLLM(
    "海岸城附近慢充、夜间封顶",
    "深圳市",
    {
      apiBaseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      model: "test-model",
    },
    errorFetch,
  );
  assert.equal(res1.source, "fallback");
  assert.equal(res1.location_landmark, "海岸城");
  assert.deepEqual(res1.charger_types, ["slow"]);
  assert.deepEqual(res1.policy_tags, ["night_cap"]);

  const brokenJsonFetch = async () =>
    new Response(
      JSON.stringify({
        choices: [{ message: { content: "{not valid json" } }],
      }),
      { status: 200 },
    );
  const res2 = await parseQueryWithLLM(
    "免费停车的快充站",
    "深圳市",
    {
      apiBaseUrl: "https://api.example.com/v1",
      apiKey: "test-key",
      model: "test-model",
    },
    brokenJsonFetch,
  );
  assert.equal(res2.source, "fallback");
  assert.deepEqual(res2.policy_tags, ["all_free"]);
  assert.deepEqual(res2.charger_types, ["fast"]);
});
