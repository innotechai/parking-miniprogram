// UGC 发布与纠错输入校验及频控工具
import {
  CHARGER_TYPE_CODES,
  CORRECTION_TYPE_CODES,
  MAX_CORRECTION_IMAGES,
  MAX_PARKING_IMAGES,
} from "./constants.ts";

export interface ValidatedParkingInput {
  name: string;
  city: string;
  district: string;
  address: string;
  lng: number;
  lat: number;
  fee_desc: string;
  hourly_price: number | null;
  daily_cap: number | null;
  monthly_price: number | null;
  estimated_spaces: number | null;
  has_charger: boolean;
  charger_types: string[];
  policy_tags: string[];
  description: string;
  tmp_image_paths: string[];
}

export interface ValidatedCorrectionInput {
  parking_id: string;
  types: string[];
  content: string;
  tmp_image_paths: string[];
}

export type ValidationResult<T> =
  | { valid: true; data: T }
  | { valid: false; errors: string[] };

function parseOptionalNonNegativeNumber(
  value: unknown,
  fieldLabel: string,
  errors: string[],
): number | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) {
    errors.push(`${fieldLabel}必须为大于等于 0 的数字`);
    return null;
  }
  return Math.round(num * 100) / 100;
}

function normalizeStringArray(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of input) {
    const trimmed = typeof item === "string" ? item.trim() : "";
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

export function validateParkingPayload(
  raw: Record<string, unknown>,
): ValidationResult<ValidatedParkingInput> {
  const errors: string[] = [];

  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  if (name.length < 2 || name.length > 40) {
    errors.push("停车场名称需在 2 至 40 个字符之间");
  }

  const city = typeof raw.city === "string" ? raw.city.trim() : "";
  if (!city) {
    errors.push("缺少所在城市信息");
  }

  const district = typeof raw.district === "string" ? raw.district.trim() : "";
  const address = typeof raw.address === "string" ? raw.address.trim() : "";
  if (!address || address.length > 120) {
    errors.push("详细地址不能为空且不超过 120 字");
  }

  const lng = Number(raw.lng);
  const lat = Number(raw.lat);
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    errors.push("经度坐标不合法");
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    errors.push("纬度坐标不合法");
  }

  const feeDesc = typeof raw.fee_desc === "string" ? raw.fee_desc.trim() : "";
  if (!feeDesc || feeDesc.length > 200) {
    errors.push("临停收费标准说明不能为空且不超过 200 字");
  }

  const hourlyPrice = parseOptionalNonNegativeNumber(raw.hourly_price, "参考时价", errors);
  const dailyCap = parseOptionalNonNegativeNumber(raw.daily_cap, "24小时封顶价", errors);
  const monthlyPrice = parseOptionalNonNegativeNumber(raw.monthly_price, "月卡价格", errors);

  let estimatedSpaces: number | null = null;
  if (raw.estimated_spaces !== null && raw.estimated_spaces !== undefined && raw.estimated_spaces !== "") {
    const spaces = Number(raw.estimated_spaces);
    if (!Number.isInteger(spaces) || spaces < 0 || spaces > 50000) {
      errors.push("预估车位数必须为非负整数");
    } else {
      estimatedSpaces = spaces;
    }
  }

  const hasCharger = Boolean(raw.has_charger);
  const rawChargerTypes = normalizeStringArray(raw.charger_types).filter((t) =>
    CHARGER_TYPE_CODES.includes(t),
  );
  const chargerTypes = hasCharger ? rawChargerTypes : [];
  if (hasCharger && chargerTypes.length === 0) {
    errors.push("选择有充电桩时，请至少选择一种充电桩类型");
  }

  const policyTags = normalizeStringArray(raw.policy_tags)
    .filter((tag) => tag.length <= 16)
    .slice(0, 10);

  const description = typeof raw.description === "string" ? raw.description.trim() : "";
  if (description.length > 300) {
    errors.push("停车场简介不能超过 300 字");
  }

  const tmpImagePaths = normalizeStringArray(raw.tmp_image_paths);
  if (tmpImagePaths.length > MAX_PARKING_IMAGES) {
    errors.push(`最多上传 ${MAX_PARKING_IMAGES} 张实拍图片`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      name,
      city,
      district,
      address,
      lng,
      lat,
      fee_desc: feeDesc,
      hourly_price: hourlyPrice,
      daily_cap: dailyCap,
      monthly_price: monthlyPrice,
      estimated_spaces: estimatedSpaces,
      has_charger: hasCharger,
      charger_types: chargerTypes,
      policy_tags: policyTags,
      description,
      tmp_image_paths: tmpImagePaths,
    },
  };
}

export function validateCorrectionPayload(
  raw: Record<string, unknown>,
): ValidationResult<ValidatedCorrectionInput> {
  const errors: string[] = [];

  const parkingId = typeof raw.parking_id === "string" ? raw.parking_id.trim() : "";
  if (!parkingId) {
    errors.push("缺少目标停车场 ID");
  }

  const types = normalizeStringArray(raw.types).filter((t) =>
    CORRECTION_TYPE_CODES.includes(t),
  );
  if (types.length === 0) {
    errors.push("请至少选择一种纠错类型");
  }

  const content = typeof raw.content === "string" ? raw.content.trim() : "";
  if (content.length < 10 || content.length > 300) {
    errors.push("纠错说明需填写 10 至 300 个字符");
  }

  const tmpImagePaths = normalizeStringArray(raw.tmp_image_paths);
  if (tmpImagePaths.length > MAX_CORRECTION_IMAGES) {
    errors.push(`最多上传 ${MAX_CORRECTION_IMAGES} 张凭证图片`);
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    data: {
      parking_id: parkingId,
      types,
      content,
      tmp_image_paths: tmpImagePaths,
    },
  };
}

export function checkRateLimit(
  recentCount: number,
  limit: number,
): { allowed: boolean; remaining: number } {
  const remaining = Math.max(0, limit - recentCount);
  return {
    allowed: recentCount < limit,
    remaining,
  };
}
