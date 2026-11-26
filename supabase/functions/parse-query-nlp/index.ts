// 自然语言文字找车位解析接口（大模型解析 + 本地规则降级 + 地标坐标联动）
import { DEFAULT_CITY } from "../_shared/constants.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { geocodeLandmark } from "../_shared/lbs.ts";
import { parseQueryWithLLM } from "../_shared/nlp.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const body = (await req.json()) as { query?: string; city?: string };
    const query = typeof body.query === "string" ? body.query.trim() : "";
    const city = typeof body.city === "string" && body.city.trim() ? body.city.trim() : DEFAULT_CITY;

    if (!query) {
      return errorResponse("请输入筛选描述文字", 400, "EMPTY_QUERY");
    }

    const parsed = await parseQueryWithLLM(query, city, {
      apiBaseUrl: Deno.env.get("AI_API_BASE_URL") ?? "",
      apiKey: Deno.env.get("AI_API_KEY") ?? "",
      model: Deno.env.get("AI_TEXT_MODEL") ?? "qwen-turbo",
      timeoutMs: 5000,
    });

    // 若解析出地标或商圈名，同步尝试解析坐标，便于检索周边车场
    let landmarkLocation = null;
    const lbsKey = Deno.env.get("TENCENT_LBS_KEY") ?? "";
    if (parsed.location_landmark && lbsKey) {
      landmarkLocation = await geocodeLandmark(parsed.location_landmark, city, lbsKey);
    }

    return jsonResponse({
      ...parsed,
      landmark_location: landmarkLocation,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "需求解析异常";
    return errorResponse(message, 500, "NLP_ERROR");
  }
});
