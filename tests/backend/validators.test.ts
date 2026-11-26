import test from "node:test";
import assert from "node:assert/strict";
import {
  validateParkingPayload,
  validateCorrectionPayload,
  checkRateLimit,
} from "../../supabase/functions/_shared/validators.ts";

test("合法停车场发布数据校验通过并标准化字段", () => {
  const result = validateParkingPayload({
    name: "  深圳湾万象城地下车库 ",
    city: "深圳市",
    district: "南山区",
    address: "科苑南路2888号",
    lng: 113.9499,
    lat: 22.5177,
    fee_desc: "前30分钟免费，5元/小时",
    hourly_price: 5,
    daily_cap: 60,
    monthly_price: 800,
    estimated_spaces: 500,
    has_charger: true,
    charger_types: ["fast", "super", "fast"],
    policy_tags: ["free_30m", "charge_free_2h", "地下二层充电", "free_30m"],
    description: "B2区有液冷超充",
    tmp_image_paths: ["tmp/ox1/a.jpg", "tmp/ox1/b.png"],
  });

  assert.equal(result.valid, true);
  if (result.valid) {
    assert.equal(result.data.name, "深圳湾万象城地下车库");
    assert.deepEqual(result.data.charger_types, ["fast", "super"]);
    assert.deepEqual(result.data.policy_tags, ["free_30m", "charge_free_2h", "地下二层充电"]);
  }
});

test("选择有充电桩但未选任何类型时校验失败", () => {
  const result = validateParkingPayload({
    name: "测试停车场",
    city: "北京市",
    address: "朝阳区测试路1号",
    lng: 116.4,
    lat: 39.9,
    fee_desc: "5元/小时",
    has_charger: true,
    charger_types: [],
  });

  assert.equal(result.valid, false);
  if (!result.valid) {
    assert.ok(result.errors.some((e) => e.includes("充电桩类型")));
  }
});

test("无充电桩时自动清空 charger_types，拒绝负数价格、超长简介和超6张图片", () => {
  const noChargerOk = validateParkingPayload({
    name: "无桩地面停车场",
    city: "北京市",
    address: "西城区1号",
    lng: 116.37,
    lat: 39.91,
    fee_desc: "4元/小时",
    has_charger: false,
    charger_types: ["fast"],
  });
  assert.equal(noChargerOk.valid, true);
  if (noChargerOk.valid) {
    assert.deepEqual(noChargerOk.data.charger_types, []);
  }

  const invalid = validateParkingPayload({
    name: "A",
    city: "北京市",
    address: "西城区1号",
    lng: 200,
    lat: 39.91,
    fee_desc: "4元/小时",
    hourly_price: -5,
    monthly_price: -100,
    estimated_spaces: -1,
    has_charger: false,
    description: "x".repeat(301),
    tmp_image_paths: ["1", "2", "3", "4", "5", "6", "7"],
  });
  assert.equal(invalid.valid, false);
  if (!invalid.valid) {
    assert.ok(invalid.errors.length >= 5);
  }
});

test("纠错提交参数校验：类型、字数与图片数量限制", () => {
  const ok = validateCorrectionPayload({
    parking_id: "10000000-0000-4000-8000-000000000001",
    types: ["fee_changed", "policy_wrong"],
    content: "今天去停车已经取消充电免停2小时政策，目前仅半小时免费。",
    tmp_image_paths: ["tmp/ox1/c1.jpg"],
  });
  assert.equal(ok.valid, true);

  const bad = validateCorrectionPayload({
    parking_id: "",
    types: ["unknown_type"],
    content: "太短了",
    tmp_image_paths: ["1", "2", "3", "4"],
  });
  assert.equal(bad.valid, false);
  if (!bad.valid) {
    assert.ok(bad.errors.length >= 3);
  }
});

test("频控检查：第 5 次允许，第 6 次拒绝", () => {
  assert.deepEqual(checkRateLimit(4, 5), { allowed: true, remaining: 1 });
  assert.deepEqual(checkRateLimit(5, 5), { allowed: false, remaining: 0 });
  assert.deepEqual(checkRateLimit(9, 10), { allowed: true, remaining: 1 });
  assert.deepEqual(checkRateLimit(10, 10), { allowed: false, remaining: 0 });
});
