// 前后端共享的业务枚举、标签映射与频控常量

export interface TagDefinition {
  code: string;
  label: string;
  shortLabel: string;
}

export const POLICY_TAGS: readonly TagDefinition[] = [
  { code: "free_30m", label: "半小时免费", shortLabel: "30分免费" },
  { code: "free_1h", label: "1小时免费", shortLabel: "1h免费" },
  { code: "charge_free_2h", label: "充电免停2小时", shortLabel: "充电免2h" },
  { code: "charge_free_all", label: "充电全免", shortLabel: "充电全免" },
  { code: "consume_discount", label: "消费减免", shortLabel: "消费减免" },
  { code: "night_cap", label: "夜间封顶优惠", shortLabel: "夜间封顶" },
  { code: "all_free", label: "免费停车", shortLabel: "全免" },
] as const;

export const POLICY_TAG_CODES: readonly string[] = POLICY_TAGS.map((t) => t.code);

export const CHARGER_TYPES: readonly TagDefinition[] = [
  { code: "fast", label: "快充", shortLabel: "快充" },
  { code: "slow", label: "慢充", shortLabel: "慢充" },
  { code: "super", label: "超充", shortLabel: "超充" },
] as const;

export const CHARGER_TYPE_CODES: readonly string[] = CHARGER_TYPES.map((t) => t.code);

export const CORRECTION_TYPES: readonly TagDefinition[] = [
  { code: "fee_changed", label: "收费标准变更", shortLabel: "收费变更" },
  { code: "policy_wrong", label: "免费/减免政策有误", shortLabel: "政策有误" },
  { code: "charger_wrong", label: "充电桩信息有误", shortLabel: "充电桩有误" },
  { code: "monthly_or_spaces_wrong", label: "月卡/车位信息有误", shortLabel: "月卡/车位" },
  { code: "closed", label: "车场已关闭/不存在", shortLabel: "已关闭" },
  { code: "other", label: "其他问题", shortLabel: "其他" },
] as const;

export const CORRECTION_TYPE_CODES: readonly string[] = CORRECTION_TYPES.map((t) => t.code);

export const PARKING_STATUSES = ["unverified", "verified", "rejected"] as const;
export type ParkingStatus = (typeof PARKING_STATUSES)[number];

export const USER_ROLES = ["user", "admin"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const MAX_PUBLISH_PER_HOUR = 5;
export const MAX_CORRECTION_PER_HOUR = 10;
export const DUPLICATE_CHECK_RADIUS_M = 100;
export const MAX_PARKING_IMAGES = 6;
export const MAX_CORRECTION_IMAGES = 3;
export const DEFAULT_CITY = "北京市";
