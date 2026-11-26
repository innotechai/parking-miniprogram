// 停车场检索（列表/地图/地标周边）、100米查重与详情查询接口
import { DUPLICATE_CHECK_RADIUS_M } from "../_shared/constants.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const admin = createAdminClient();
    const body = (await req.json()) as Record<string, unknown>;
    const mode = typeof body.mode === "string" ? body.mode : "search";

    // 1. 发布选点 100m 内防重检测
    if (mode === "nearby_duplicates") {
      const lng = Number(body.lng);
      const lat = Number(body.lat);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        return errorResponse("缺少合法的经纬度坐标", 400, "INVALID_COORDS");
      }
      const radiusM = Number.isFinite(Number(body.radius_m))
        ? Number(body.radius_m)
        : DUPLICATE_CHECK_RADIUS_M;

      const { data, error } = await admin.rpc("find_nearby_parking_duplicates", {
        p_lng: lng,
        p_lat: lat,
        p_radius_m: radiusM,
      });
      if (error) {
        return errorResponse(error.message, 500, "RPC_ERROR");
      }
      return jsonResponse({ duplicates: data ?? [] });
    }

    // 2. 单个停车场详情查询（同时返回当前用户收藏状态）
    if (mode === "detail") {
      const parkingId = typeof body.parking_id === "string" ? body.parking_id.trim() : "";
      if (!parkingId) {
        return errorResponse("缺少停车场 ID", 400, "MISSING_ID");
      }

      const { data: item, error } = await admin
        .from("parking_lots")
        .select("*")
        .eq("id", parkingId)
        .in("status", ["unverified", "verified"])
        .maybeSingle();

      if (error) {
        return errorResponse(error.message, 500, "DB_ERROR");
      }
      if (!item) {
        return errorResponse("该停车场不存在或已下架", 404, "NOT_FOUND");
      }

      let isFavorited = false;
      const claims = await requireAuth(req);
      if (claims) {
        const { data: fav } = await admin
          .from("user_favorites")
          .select("parking_id")
          .eq("user_openid", claims.openid)
          .eq("parking_id", parkingId)
          .maybeSingle();
        isFavorited = Boolean(fav);
      }

      return jsonResponse({ item, is_favorited: isFavorited });
    }

    // 3. 多维检索停车场列表
    const city = typeof body.city === "string" && body.city.trim() ? body.city.trim() : null;
    const lng = Number.isFinite(Number(body.lng)) && body.lng !== null ? Number(body.lng) : null;
    const lat = Number.isFinite(Number(body.lat)) && body.lat !== null ? Number(body.lat) : null;
    const requestedRadius =
      Number.isFinite(Number(body.radius_m)) && body.radius_m !== null
        ? Number(body.radius_m)
        : null;
    const keyword =
      typeof body.keyword === "string" && body.keyword.trim() ? body.keyword.trim() : null;
    const policyTags = Array.isArray(body.policy_tags) && body.policy_tags.length > 0
      ? body.policy_tags
      : null;
    const hasCharger = typeof body.has_charger === "boolean" ? body.has_charger : null;
    const chargerTypes = Array.isArray(body.charger_types) && body.charger_types.length > 0
      ? body.charger_types
      : null;
    const maxHourlyPrice =
      body.max_hourly_price !== null &&
      body.max_hourly_price !== undefined &&
      Number.isFinite(Number(body.max_hourly_price))
        ? Number(body.max_hourly_price)
        : null;
    const maxMonthlyPrice =
      body.max_monthly_price !== null &&
      body.max_monthly_price !== undefined &&
      Number.isFinite(Number(body.max_monthly_price))
        ? Number(body.max_monthly_price)
        : null;
    const sortBy = typeof body.sort_by === "string" ? body.sort_by : "distance";
    const limit = Number.isFinite(Number(body.limit)) ? Number(body.limit) : 20;
    const offset = Number.isFinite(Number(body.offset)) ? Number(body.offset) : 0;

    const runSearch = async (radiusM: number | null) =>
      admin.rpc("search_parking_lots", {
        p_city: city,
        p_lng: lng,
        p_lat: lat,
        p_radius_m: radiusM,
        p_keyword: keyword,
        p_policy_tags: policyTags,
        p_has_charger: hasCharger,
        p_charger_types: chargerTypes,
        p_max_hourly_price: maxHourlyPrice,
        p_max_monthly_price: maxMonthlyPrice,
        p_sort_by: sortBy,
        p_limit: limit,
        p_offset: offset,
      });

    let { data: items, error } = await runSearch(requestedRadius);
    if (error) {
      return errorResponse(error.message, 500, "SEARCH_ERROR");
    }

    let expandedRadius = requestedRadius;
    // 若指定了地标小半径（如 3km）无结果，自动扩至 10km 再试一次
    if ((items?.length ?? 0) === 0 && requestedRadius !== null && requestedRadius < 10000 && offset === 0) {
      const retry = await runSearch(10000);
      if (!retry.error && (retry.data?.length ?? 0) > 0) {
        items = retry.data;
        expandedRadius = 10000;
      }
    }

    const totalCount =
      Array.isArray(items) && items.length > 0 ? Number(items[0].total_count ?? items.length) : 0;

    // 冷启动空态时提供已开通有数据的城市清单，方便用户快速切换体验
    let availableCities: string[] = [];
    if ((items?.length ?? 0) === 0 && offset === 0) {
      const { data: cityRows } = await admin
        .from("parking_lots")
        .select("city")
        .in("status", ["unverified", "verified"]);
      availableCities = [...new Set((cityRows ?? []).map((r) => r.city).filter(Boolean))];
    }

    return jsonResponse({
      items: items ?? [],
      total_count: totalCount,
      limit,
      offset,
      applied_radius_m: expandedRadius,
      available_cities: availableCities,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "检索服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
