// 前后端对齐的业务标签与枚举常量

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

const SORT_OPTIONS = [
  { value: "distance", label: "距离最近" },
  { value: "hourly_price", label: "时价最低" },
  { value: "monthly_price", label: "月卡最低" },
];

module.exports = {
  POLICY_TAGS,
  CHARGER_TYPES,
  CORRECTION_TYPES,
  SORT_OPTIONS,
};
