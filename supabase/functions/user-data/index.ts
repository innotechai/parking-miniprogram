// 个人中心数据接口：我的发布、我的纠错、我的收藏、收藏切换与昵称更新
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const claims = await requireAuth(req);
  if (!claims) {
    return errorResponse("请先登录", 401, "UNAUTHORIZED");
  }

  try {
    const admin = createAdminClient();
    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "my_publications") {
      const { data, error } = await admin
        .from("parking_lots")
        .select("*")
        .eq("creator_openid", claims.openid)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ items: data ?? [] });
    }

    if (action === "my_corrections") {
      const { data, error } = await admin
        .from("corrections")
        .select("*")
        .eq("reporter_openid", claims.openid)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ items: data ?? [] });
    }

    if (action === "my_favorites") {
      const { data, error } = await admin
        .from("user_favorites")
        .select("created_at, parking_lots(*)")
        .eq("user_openid", claims.openid)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) return errorResponse(error.message, 500, "DB_ERROR");

      const items = (data ?? [])
        .map((row) => row.parking_lots as Record<string, unknown> | null)
        .filter((lot) => lot && (lot.status === "verified" || lot.status === "unverified"));
      return jsonResponse({ items });
    }

    if (action === "toggle_favorite") {
      const parkingId = typeof body.parking_id === "string" ? body.parking_id.trim() : "";
      if (!parkingId) {
        return errorResponse("缺少停车场 ID", 400, "MISSING_ID");
      }

      const { data: existing } = await admin
        .from("user_favorites")
        .select("parking_id")
        .eq("user_openid", claims.openid)
        .eq("parking_id", parkingId)
        .maybeSingle();

      if (existing) {
        await admin
          .from("user_favorites")
          .delete()
          .eq("user_openid", claims.openid)
          .eq("parking_id", parkingId);
        return jsonResponse({ favorited: false });
      }

      const { error: insErr } = await admin.from("user_favorites").insert({
        user_openid: claims.openid,
        parking_id: parkingId,
      });
      if (insErr) return errorResponse(insErr.message, 500, "DB_ERROR");
      return jsonResponse({ favorited: true });
    }

    if (action === "update_nickname") {
      const nickname = typeof body.nickname === "string" ? body.nickname.trim() : "";
      if (!nickname || nickname.length > 24) {
        return errorResponse("昵称长度需在 1 至 24 个字符之间", 400, "INVALID_NICKNAME");
      }
      const { data, error } = await admin
        .from("users")
        .update({ nickname })
        .eq("openid", claims.openid)
        .select("id, openid, nickname, role")
        .single();
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ user: data });
    }

    return errorResponse("不支持的操作类型", 400, "INVALID_ACTION");
  } catch (err) {
    const message = err instanceof Error ? err.message : "个人数据服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
