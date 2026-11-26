// 数据格式化与状态文案转换纯函数
const { POLICY_TAGS, CHARGER_TYPES, CORRECTION_TYPES } = require("./constants");

const POLICY_MAP = {};
const POLICY_SHORT_MAP = {};
POLICY_TAGS.forEach((item) => {
  POLICY_MAP[item.code] = item.label;
  POLICY_SHORT_MAP[item.code] = item.shortLabel;
});

const CHARGER_MAP = {};
CHARGER_TYPES.forEach((item) => {
  CHARGER_MAP[item.code] = item.label;
});

const CORRECTION_MAP = {};
CORRECTION_TYPES.forEach((item) => {
  CORRECTION_MAP[item.code] = item.label;
});

function formatDistance(meters) {
  if (meters === null || meters === undefined || Number.isNaN(Number(meters))) {
    return "";
  }
  const value = Number(meters);
  if (value < 0) return "";
  if (value < 1000) {
    return `${Math.round(value)}m`;
  }
  return `${(value / 1000).toFixed(1)}km`;
}

function formatPriceSummary(lot) {
  if (!lot || typeof lot !== "object") return "暂无价格信息";
  const parts = [];

  if (lot.hourly_price !== null && lot.hourly_price !== undefined) {
    const h = Number(lot.hourly_price);
    parts.push(h === 0 ? "临停免费" : `¥${h}/时`);
  }
  if (lot.daily_cap !== null && lot.daily_cap !== undefined) {
    const d = Number(lot.daily_cap);
    if (d > 0) parts.push(`封顶¥${d}`);
  }
  if (lot.monthly_price !== null && lot.monthly_price !== undefined) {
    const m = Number(lot.monthly_price);
    if (m > 0) parts.push(`月卡¥${m}`);
  }

  if (parts.length > 0) {
    return parts.join(" · ");
  }
  return lot.fee_desc ? String(lot.fee_desc).slice(0, 28) : "暂无价格信息";
}

function formatChargerSummary(lot) {
  if (!lot || !lot.has_charger) {
    return "无充电桩";
  }
  const types = Array.isArray(lot.charger_types) ? lot.charger_types : [];
  if (types.length === 0) {
    return "⚡ 有充电桩";
  }
  const labels = types.map((code) => CHARGER_MAP[code] || code);
  return `⚡ ${labels.join(" · ")}`;
}

function getStatusMeta(status) {
  if (status === "verified") {
    return { text: "已核实", className: "tag-verified" };
  }
  if (status === "rejected") {
    return { text: "已下架", className: "tag-rejected" };
  }
  return { text: "用户提供·待核实", className: "tag-unverified" };
}

function getPolicyLabel(code) {
  return POLICY_MAP[code] || code;
}

function getPolicyShortLabel(code) {
  return POLICY_SHORT_MAP[code] || code;
}

function getChargerLabel(code) {
  return CHARGER_MAP[code] || code;
}

function getCorrectionTypeLabel(code) {
  return CORRECTION_MAP[code] || code;
}

module.exports = {
  formatDistance,
  formatPriceSummary,
  formatChargerSummary,
  getStatusMeta,
  getPolicyLabel,
  getPolicyShortLabel,
  getChargerLabel,
  getCorrectionTypeLabel,
};
