import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  formatDistance,
  formatPriceSummary,
  formatChargerSummary,
  getStatusMeta,
  getPolicyLabel,
  getChargerLabel,
} = require("../../miniprogram/utils/format.js");

test("formatDistance 正确格式化米与公里", () => {
  assert.equal(formatDistance(null), "");
  assert.equal(formatDistance(undefined), "");
  assert.equal(formatDistance(350.4), "350m");
  assert.equal(formatDistance(999), "999m");
  assert.equal(formatDistance(1000), "1.0km");
  assert.equal(formatDistance(2460), "2.5km");
});

test("formatPriceSummary 正确拼接时价、封顶、月卡与免费场", () => {
  assert.equal(
    formatPriceSummary({ hourly_price: 5, daily_cap: 40, monthly_price: 450 }),
    "¥5/时 · 封顶¥40 · 月卡¥450",
  );
  assert.equal(
    formatPriceSummary({ hourly_price: 0, daily_cap: 0, monthly_price: null }),
    "临停免费",
  );
  assert.equal(
    formatPriceSummary({ fee_desc: "按次收费10元每次" }),
    "按次收费10元每次",
  );
});

test("formatChargerSummary 与标签状态映射正确", () => {
  assert.equal(formatChargerSummary({ has_charger: false, charger_types: ["fast"] }), "无充电桩");
  assert.equal(
    formatChargerSummary({ has_charger: true, charger_types: ["fast", "super"] }),
    "⚡ 快充 · 超充",
  );
  assert.deepEqual(getStatusMeta("verified"), { text: "已核实", className: "tag-verified" });
  assert.deepEqual(getStatusMeta("unverified"), { text: "用户提供·待核实", className: "tag-unverified" });
  assert.equal(getPolicyLabel("charge_free_2h"), "充电免停2小时");
  assert.equal(getChargerLabel("super"), "超充");
});
