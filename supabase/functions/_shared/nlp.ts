// 自然语言筛选解析器：大模型结构化解析 + 本地规则自动降级
import {
  CHARGER_TYPES,
  CHARGER_TYPE_CODES,
  POLICY_TAGS,
  POLICY_TAG_CODES,
} from "./constants.ts";
import type { FetchLike } from "./lbs.ts";

export type SortByOption = "distance" | "hourly_price" | "monthly_price";

export interface FilterChip {
  key:
    | "location_landmark"
    | "keyword"
    | "policy_tags"
    | "has_charger"
    | "charger_types"
    | "max_hourly_price"
    | "max_monthly_price"
    | "sort_by";
  label: string;
  value: string | number | boolean;
}

export interface ParsedParkingQuery {
  location_landmark: string | null;
  keyword: string | null;
  policy_tags: string[];
  has_charger: boolean | null;
  charger_types: string[];
  max_hourly_price: number | null;
  max_monthly_price: number | null;
  sort_by: SortByOption;
  source: "llm" | "fallback";
  chips: FilterChip[];
}

export interface NlpLlmConfig {
  apiBaseUrl: string;
  apiKey: string;
  model: string;
  timeoutMs?: number;
}

const POLICY_LABEL_MAP = new Map(POLICY_TAGS.map((item) => [item.code, item.label]));
const CHARGER_LABEL_MAP = new Map(CHARGER_TYPES.map((item) => [item.code, item.label]));

const LANDMARK_PREFIX_NOISE = /^(?:我在|我要|帮我|请帮我|想找个?|找个?|查找|搜一下|搜索|去|到|离)+/;

export function buildFilterChips(
  parsed: Omit<ParsedParkingQuery, "chips">,
): FilterChip[] {
  const chips: FilterChip[] = [];

  if (parsed.location_landmark) {
    chips.push({
      key: "location_landmark",
      label: `📍 ${parsed.location_landmark}附近`,
      value: parsed.location_landmark,
    });
  }

  if (parsed.keyword) {
    chips.push({
      key: "keyword",
      label: `🔍 ${parsed.keyword}`,
      value: parsed.keyword,
    });
  }

  for (const tag of parsed.policy_tags) {
    chips.push({
      key: "policy_tags",
      label: `🏷 ${POLICY_LABEL_MAP.get(tag) ?? tag}`,
      value: tag,
    });
  }

  if (parsed.charger_types.length > 0) {
    for (const type of parsed.charger_types) {
      chips.push({
        key: "charger_types",
        label: `⚡ ${CHARGER_LABEL_MAP.get(type) ?? type}`,
        value: type,
      });
    }
  } else if (parsed.has_charger === true) {
    chips.push({
      key: "has_charger",
      label: "⚡ 有充电桩",
      value: true,
    });
  }

  if (parsed.max_hourly_price !== null) {
    chips.push({
      key: "max_hourly_price",
      label: `💰 时价≤¥${parsed.max_hourly_price}`,
      value: parsed.max_hourly_price,
    });
  }

  if (parsed.max_monthly_price !== null) {
    chips.push({
      key: "max_monthly_price",
      label: `💳 月卡≤¥${parsed.max_monthly_price}`,
      value: parsed.max_monthly_price,
    });
  }

  if (parsed.sort_by === "hourly_price") {
    chips.push({ key: "sort_by", label: "排序：时价最低", value: "hourly_price" });
  } else if (parsed.sort_by === "monthly_price") {
    chips.push({ key: "sort_by", label: "排序：月卡最低", value: "monthly_price" });
  }

  return chips;
}

export function fallbackParseQuery(rawQuery: string): ParsedParkingQuery {
  const query = (rawQuery ?? "").trim();
  const policyTags: string[] = [];
  const chargerTypes: string[] = [];

  // 1. 充电桩类型提取
  if (/快充/.test(query)) chargerTypes.push("fast");
  if (/慢充/.test(query)) chargerTypes.push("slow");
  if (/超充|液冷/.test(query)) chargerTypes.push("super");

  const hasCharger =
    chargerTypes.length > 0 || /充电桩|充电|电车|新能源/.test(query) ? true : null;

  // 2. 免费与优惠政策提取
  if (/半小时免费|30分钟免费|30分免费/.test(query)) {
    policyTags.push("free_30m");
  }
  if (/(?:1小时免费|一小时免费|免费停?1小时|免费停?一小时)/.test(query)) {
    policyTags.push("free_1h");
  }
  if (/充电免停?[2两]小时|充电免[2两]小时|充电免2h/i.test(query)) {
    policyTags.push("charge_free_2h");
  } else if (/充电全免|充电免费停|充电免停车费/.test(query)) {
    policyTags.push("charge_free_all");
  }
  if (/消费减免|购物免费|消费免费|购物减免|抵扣/.test(query)) {
    policyTags.push("consume_discount");
  }
  if (/夜间封顶|过夜封顶|包夜/.test(query)) {
    policyTags.push("night_cap");
  }
  if (/免费停车|全天免费|不收费|全免/.test(query) && !policyTags.includes("charge_free_all")) {
    policyTags.push("all_free");
  }

  // 3. 价格上限提取
  let maxMonthlyPrice: number | null = null;
  const monthlyMatch = query.match(
    /(?:月卡|包月)[^0-9]{0,8}?(\d+(?:\.\d+)?)\s*(?:元|块)?/,
  );
  if (monthlyMatch) {
    maxMonthlyPrice = Number(monthlyMatch[1]);
  }

  let maxHourlyPrice: number | null = null;
  const hourlyMatch = query.match(
    /(?:每小时|时价|一小时|小时)[^0-9]{0,8}?(\d+(?:\.\d+)?)\s*(?:元|块)/,
  );
  if (hourlyMatch) {
    maxHourlyPrice = Number(hourlyMatch[1]);
  }

  // 4. 地标位置提取（如 "万象城附近"、"国贸周边"）
  let locationLandmark: string | null = null;
  const landmarkMatch = query.match(
    /([\u4e00-\u9fa5A-Za-z0-9]{2,20}?)(?:附近|周边|旁边|一带)/,
  );
  if (landmarkMatch) {
    const cleaned = landmarkMatch[1]
      .replace(LANDMARK_PREFIX_NOISE, "")
      .replace(/[，,、\s]+$/g, "")
      .trim();
    if (cleaned.length >= 2 && cleaned !== "找个" && cleaned !== "这里") {
      locationLandmark = cleaned;
    }
  }

  // 5. 排序倾向
  let sortBy: SortByOption = "distance";
  if (/月卡.*(?:便宜|低|划算)|(?:便宜|低).*月卡/.test(query)) {
    sortBy = "monthly_price";
  } else if (/最?便宜|低价|省钱|划算/.test(query)) {
    sortBy = "hourly_price";
  }

  // 若未能提取出任何结构化标签或地标，保留原始短词作为关键词检索
  let keyword: string | null = null;
  if (
    query &&
    !locationLandmark &&
    policyTags.length === 0 &&
    chargerTypes.length === 0 &&
    maxHourlyPrice === null &&
    maxMonthlyPrice === null
  ) {
    keyword = query.slice(0, 30);
  }

  const base: Omit<ParsedParkingQuery, "chips"> = {
    location_landmark: locationLandmark,
    keyword,
    policy_tags: policyTags,
    has_charger: hasCharger,
    charger_types: chargerTypes,
    max_hourly_price: maxHourlyPrice,
    max_monthly_price: maxMonthlyPrice,
    sort_by: sortBy,
    source: "fallback",
  };

  return {
    ...base,
    chips: buildFilterChips(base),
  };
}

function sanitizeParsedResult(
  raw: Record<string, unknown>,
  originalQuery: string,
): ParsedParkingQuery {
  const policyTags = Array.isArray(raw.policy_tags)
    ? raw.policy_tags.filter(
        (t): t is string => typeof t === "string" && POLICY_TAG_CODES.includes(t),
      )
    : [];

  const chargerTypes = Array.isArray(raw.charger_types)
    ? raw.charger_types.filter(
        (t): t is string => typeof t === "string" && CHARGER_TYPE_CODES.includes(t),
      )
    : [];

  const hasCharger =
    typeof raw.has_charger === "boolean"
      ? raw.has_charger
      : chargerTypes.length > 0
        ? true
        : null;

  const maxHourlyPrice =
    typeof raw.max_hourly_price === "number" && Number.isFinite(raw.max_hourly_price)
      ? raw.max_hourly_price
      : null;

  const maxMonthlyPrice =
    typeof raw.max_monthly_price === "number" && Number.isFinite(raw.max_monthly_price)
      ? raw.max_monthly_price
      : null;

  const sortBy: SortByOption =
    raw.sort_by === "hourly_price" || raw.sort_by === "monthly_price"
      ? raw.sort_by
      : "distance";

  const locationLandmark =
    typeof raw.location_landmark === "string" && raw.location_landmark.trim()
      ? raw.location_landmark.trim().slice(0, 30)
      : null;

  const keyword =
    typeof raw.keyword === "string" && raw.keyword.trim()
      ? raw.keyword.trim().slice(0, 30)
      : null;

  // 若模型返回了完全空结构但用户输入了文字，补回关键词防止空筛选
  const fallbackKeyword =
    !locationLandmark &&
    !keyword &&
    policyTags.length === 0 &&
    chargerTypes.length === 0 &&
    hasCharger === null &&
    maxHourlyPrice === null &&
    maxMonthlyPrice === null
      ? originalQuery.trim().slice(0, 30) || null
      : keyword;

  const base: Omit<ParsedParkingQuery, "chips"> = {
    location_landmark: locationLandmark,
    keyword: fallbackKeyword,
    policy_tags: [...new Set(policyTags)],
    has_charger: hasCharger,
    charger_types: [...new Set(chargerTypes)],
    max_hourly_price: maxHourlyPrice,
    max_monthly_price: maxMonthlyPrice,
    sort_by: sortBy,
    source: "llm",
  };

  return {
    ...base,
    chips: buildFilterChips(base),
  };
}

export async function parseQueryWithLLM(
  rawQuery: string,
  city: string,
  config: NlpLlmConfig,
  fetchFn: FetchLike = fetch,
): Promise<ParsedParkingQuery> {
  const query = (rawQuery ?? "").trim();
  if (!query) {
    return fallbackParseQuery("");
  }
  if (!config.apiBaseUrl || !config.apiKey || !config.model) {
    return fallbackParseQuery(query);
  }

  const systemPrompt = `你是停车场智能筛选条件解析器。当前城市：${city}。
请将用户的自然语言找车位需求解析为严格 JSON，不要包含 Markdown 代码块或任何多余解释。
允许的 policy_tags 枚举：${POLICY_TAG_CODES.join(", ")}。
允许的 charger_types 枚举：${CHARGER_TYPE_CODES.join(", ")}。
输出 JSON 字段固定如下：
{
  "location_landmark": "地标或商圈名，无则 null",
  "keyword": "普通名称关键词，无则 null",
  "policy_tags": ["匹配的政策代码"],
  "has_charger": true/false/null,
  "charger_types": ["fast"|"slow"|"super"],
  "max_hourly_price": 数字或null,
  "max_monthly_price": 数字或null,
  "sort_by": "distance" | "hourly_price" | "monthly_price"
}`;

  try {
    const endpoint = `${config.apiBaseUrl.replace(/\/+$/, "")}/chat/completions`;
    const resp = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: query },
        ],
      }),
      signal: AbortSignal.timeout(config.timeoutMs ?? 5000),
    });

    if (!resp.ok) {
      return fallbackParseQuery(query);
    }

    const data = (await resp.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      return fallbackParseQuery(query);
    }

    const parsedJson = JSON.parse(content) as Record<string, unknown>;
    return sanitizeParsedResult(parsedJson, query);
  } catch {
    // 大模型超时、网络错误或返回非法 JSON 时，静默降级至本地规则解析
    return fallbackParseQuery(query);
  }
}
