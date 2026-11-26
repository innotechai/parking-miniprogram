// 微信云开发共享业务常量（与前端保持严格一致）
const POLICY_TAGS = [
  { code: "free_30m", label: "半小时免费", shortLabel: "30分免费" },
  { code: "free_1h", label: "1小时免费", shortLabel: "1h免费" },
  { code: "charge_free_2h", label: "充电免停2小时", shortLabel: "充电免2h" },
  { code: "charge_free_all", label: "充电全免", shortLabel: "充电全免" },
  { code: "consume_discount", label: "消费减免", shortLabel: "消费减免" },
  { code: "night_cap", label: "夜间封顶优惠", shortLabel: "夜间封顶" },
  { code: "all_free", label: "免费停车", shortLabel: "全免" },
];

const CHARGER_TYPES = [
  { code: "fast", label: "快充", shortLabel: "快充" },
  { code: "slow", label: "慢充", shortLabel: "慢充" },
  { code: "super", label: "超充", shortLabel: "超充" },
];

const CORRECTION_TYPES = [
  { code: "fee_changed", label: "收费标准变更" },
  { code: "policy_wrong", label: "免费/减免政策有误" },
  { code: "charger_wrong", label: "充电桩信息有误" },
  { code: "monthly_or_spaces_wrong", label: "月卡/车位信息有误" },
  { code: "closed", label: "车场已关闭/不存在" },
  { code: "other", label: "其他问题" },
];

module.exports = {
  POLICY_TAGS,
  POLICY_TAG_CODES: POLICY_TAGS.map((t) => t.code),
  CHARGER_TYPES,
  CHARGER_TYPE_CODES: CHARGER_TYPES.map((t) => t.code),
  CORRECTION_TYPES,
  CORRECTION_TYPE_CODES: CORRECTION_TYPES.map((t) => t.code),
  MAX_PUBLISH_PER_HOUR: 5,
  MAX_CORRECTION_PER_HOUR: 10,
  DUPLICATE_CHECK_RADIUS_M: 100,
  MAX_PARKING_IMAGES: 6,
  MAX_CORRECTION_IMAGES: 3,
  DEFAULT_CITY: "北京市",
  // 积分与会员体系常量
  PUBLISH_REWARD_POINTS: 2,
  MONTHLY_VIP_COST_POINTS: 20,
  MONTHLY_VIP_DAYS: 30,
  LIFETIME_VIP_PRICE_FEN: 990,
};
