// 独立多模态 AI 同步内容安全与合规审核模块
// 红线约束：坚决不使用任何腾讯/微信自带安全审核接口，异常时严格 Fail-Closed 拦截。
import type { FetchLike } from "./lbs.ts";

export interface ModerationConfig {
  apiBaseUrl: string;
  apiKey: string;
  textModel: string;
  visionModel: string;
  timeoutMs?: number;
}

export interface SingleAuditItemResult {
  pass: boolean;
  category: string;
  reason: string;
}

export interface SyncModerationResult {
  passed: boolean;
  action: "pass" | "blocked" | "error_blocked";
  reason: string;
  details: {
    text: SingleAuditItemResult | null;
    images: SingleAuditItemResult[];
  };
}

const TEXT_SYSTEM_PROMPT = `你是严格的内容安全与合规审核员，负责审核停车场社区用户提交的信息。
必须拦截以下任一违规内容：
1. 涉黄、低俗色情暗示或招嫖信息；
2. 涉毒、违禁品交易或违法犯罪指导；
3. 涉政敏感话题、违法言论或违禁政治隐喻；
4. 暴恐、血腥、仇恨攻击或恶意辱骂；
5. 黑产引流广告（如加微信、博彩、刷单、诈骗链接）或明显胡乱输入无意义乱码。
如果内容与正常停车场名称、地址、收费标准、充电桩、优惠政策或车场反馈相关且无上述违规，则判定通过。
请仅输出严格 JSON：{"pass": boolean, "category": "safe|porn|drugs|politics|violence|spam|other", "reason": "简短中文原因"}`;

const IMAGE_SYSTEM_PROMPT = `你是严格的图片内容安全审核员，负责审核用户上传的停车场现场照或收费牌照片。
必须拦截包含以下内容的图片：
1. 色情裸露、低俗擦边内容；
2. 毒品、违禁物品；
3. 涉政敏感人物、违禁标语、敏感旗帜或符号；
4. 血腥暴力、恐怖画面；
5. 违法引流广告图或可疑外部引流二维码。
如果图片为正常停车场环境、出入口、收费公示牌、充电桩或车辆实拍，判定通过。
请仅输出严格 JSON：{"pass": boolean, "category": "safe|porn|drugs|politics|violence|spam|other", "reason": "简短中文原因"}`;

function parseAuditJson(rawContent: string | undefined): SingleAuditItemResult {
  if (!rawContent) {
    throw new Error("审核模型未返回有效内容");
  }
  const cleaned = rawContent
    .trim()
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```$/i, "")
    .trim();

  const parsed = JSON.parse(cleaned) as Record<string, unknown>;
  if (typeof parsed.pass !== "boolean") {
    throw new Error("审核模型返回 JSON 缺少布尔 pass 字段");
  }
  return {
    pass: parsed.pass,
    category: typeof parsed.category === "string" ? parsed.category : "other",
    reason: typeof parsed.reason === "string" ? parsed.reason : "未提供原因",
  };
}

export async function auditTextWithAI(
  textPayload: string,
  config: ModerationConfig,
  fetchFn: FetchLike = fetch,
): Promise<SingleAuditItemResult> {
  const endpoint = `${config.apiBaseUrl.replace(/\/+$/, "")}/chat/completions`;
  const resp = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.textModel,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: TEXT_SYSTEM_PROMPT },
        { role: "user", content: textPayload },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs ?? 8000),
  });

  if (!resp.ok) {
    throw new Error(`文本合规审核服务 HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseAuditJson(data.choices?.[0]?.message?.content);
}

export async function auditImageWithAI(
  signedImageUrl: string,
  config: ModerationConfig,
  fetchFn: FetchLike = fetch,
): Promise<SingleAuditItemResult> {
  const endpoint = `${config.apiBaseUrl.replace(/\/+$/, "")}/chat/completions`;
  const resp = await fetchFn(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.visionModel,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: IMAGE_SYSTEM_PROMPT },
        {
          role: "user",
          content: [
            { type: "text", text: "请审核这张停车场用户上传图片是否安全合规。" },
            { type: "image_url", image_url: { url: signedImageUrl } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(config.timeoutMs ?? 10000),
  });

  if (!resp.ok) {
    throw new Error(`图片合规审核服务 HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  return parseAuditJson(data.choices?.[0]?.message?.content);
}

export async function runSyncModeration(params: {
  textPayload: string;
  signedImageUrls: string[];
  config: ModerationConfig;
  fetchFn?: FetchLike;
}): Promise<SyncModerationResult> {
  const { textPayload, signedImageUrls, config, fetchFn = fetch } = params;

  if (!config.apiBaseUrl || !config.apiKey || !config.textModel || !config.visionModel) {
    return {
      passed: false,
      action: "error_blocked",
      reason: "安全审核服务配置缺失，暂无法提交",
      details: { text: null, images: [] },
    };
  }

  try {
    // 文本与所有图片并行同步执行多模态 AI 合规审核
    const [textResult, ...imageResults] = await Promise.all([
      auditTextWithAI(textPayload, config, fetchFn),
      ...signedImageUrls.map((url) => auditImageWithAI(url, config, fetchFn)),
    ]);

    if (!textResult.pass) {
      return {
        passed: false,
        action: "blocked",
        reason: `文本内容未通过合规审核：${textResult.reason}`,
        details: { text: textResult, images: imageResults },
      };
    }

    const failedImage = imageResults.find((item) => !item.pass);
    if (failedImage) {
      return {
        passed: false,
        action: "blocked",
        reason: `上传图片未通过合规审核：${failedImage.reason}`,
        details: { text: textResult, images: imageResults },
      };
    }

    return {
      passed: true,
      action: "pass",
      reason: "文本与图片均通过安全合规审核",
      details: { text: textResult, images: imageResults },
    };
  } catch (err) {
    // 严格遵守 Fail-Closed 策略：外部 AI 服务超时、异常或解析失败时绝不放行
    const message = err instanceof Error ? err.message : "未知审核异常";
    return {
      passed: false,
      action: "error_blocked",
      reason: `安全审核服务繁忙，请稍后重试（${message}）`,
      details: { text: null, images: [] },
    };
  }
}
