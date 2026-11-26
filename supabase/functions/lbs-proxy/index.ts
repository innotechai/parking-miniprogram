// 腾讯位置服务代理：逆地理编码（定位转城市/区县）与地标转坐标
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { geocodeLandmark, reverseGeocode } from "../_shared/lbs.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const lbsKey = Deno.env.get("TENCENT_LBS_KEY") ?? "";
    const body = (await req.json()) as {
      action?: string;
      lat?: number;
      lng?: number;
      landmark?: string;
      city?: string;
    };

    if (body.action === "reverse_geocode") {
      if (typeof body.lat !== "number" || typeof body.lng !== "number") {
        return errorResponse("缺少经纬度参数", 400, "MISSING_COORDS");
      }
      const result = await reverseGeocode(body.lat, body.lng, lbsKey);
      return jsonResponse(result);
    }

    if (body.action === "geocode_landmark") {
      const landmark = typeof body.landmark === "string" ? body.landmark.trim() : "";
      const city = typeof body.city === "string" ? body.city.trim() : "";
      if (!landmark) {
        return errorResponse("缺少地标名称", 400, "MISSING_LANDMARK");
      }
      const result = await geocodeLandmark(landmark, city, lbsKey);
      return jsonResponse({ location: result });
    }

    return errorResponse("不支持的 action 类型", 400, "INVALID_ACTION");
  } catch (err) {
    const message = err instanceof Error ? err.message : "位置服务异常";
    return errorResponse(message, 500, "LBS_ERROR");
  }
});
