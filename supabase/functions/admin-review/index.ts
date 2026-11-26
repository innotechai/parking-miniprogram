// 管理员审核台接口：待核实车场审核与纠错工单采纳/忽略（实时查库校验 admin 权限）
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";

const EDITABLE_PARKING_FIELDS = [
  "name",
  "address",
  "fee_desc",
  "hourly_price",
  "daily_cap",
  "monthly_price",
  "estimated_spaces",
  "has_charger",
  "charger_types",
  "policy_tags",
  "description",
] as const;

function pickParkingUpdates(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object") return {};
  const source = raw as Record<string, unknown>;
  const updates: Record<string, unknown> = {};
  for (const field of EDITABLE_PARKING_FIELDS) {
    if (source[field] !== undefined) {
      updates[field] = source[field];
    }
  }
  return updates;
}

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const claims = await requireAuth(req);
  if (!claims) {
    return errorResponse("请先登录", 401, "UNAUTHORIZED");
  }

  try {
    const admin = createAdminClient();
    // 实时校验数据库中的最新角色，防止旧 JWT 越权
    const { data: userRow } = await admin
      .from("users")
      .select("role")
      .eq("openid", claims.openid)
      .maybeSingle();

    if (userRow?.role !== "admin") {
      return errorResponse("无权访问管理员审核台", 403, "FORBIDDEN");
    }

    const body = (await req.json()) as Record<string, unknown>;
    const action = typeof body.action === "string" ? body.action : "";

    if (action === "list_unverified") {
      const { data, error } = await admin
        .from("parking_lots")
        .select("*")
        .eq("status", "unverified")
        .order("created_at", { ascending: true })
        .limit(50);
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ items: data ?? [] });
    }

    if (action === "review_parking") {
      const parkingId = typeof body.parking_id === "string" ? body.parking_id.trim() : "";
      const decision = body.decision === "verified" || body.decision === "rejected" ? body.decision : null;
      if (!parkingId || !decision) {
        return errorResponse("缺少合法的审核目标或结论", 400, "INVALID_PARAMS");
      }

      const updates = {
        ...pickParkingUpdates(body.updates),
        status: decision,
      };
      const { data, error } = await admin
        .from("parking_lots")
        .update(updates)
        .eq("id", parkingId)
        .select("*")
        .single();
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ item: data });
    }

    if (action === "list_corrections") {
      const { data, error } = await admin
        .from("corrections")
        .select("*, parking_lots(*)")
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .limit(50);
      if (error) return errorResponse(error.message, 500, "DB_ERROR");
      return jsonResponse({ items: data ?? [] });
    }

    if (action === "review_correction") {
      const correctionId = typeof body.correction_id === "string" ? body.correction_id.trim() : "";
      const decision = body.decision === "adopted" || body.decision === "dismissed" ? body.decision : null;
      const reviewerNote = typeof body.reviewer_note === "string" ? body.reviewer_note.trim().slice(0, 200) : "";
      if (!correctionId || !decision) {
        return errorResponse("缺少合法的纠错单 ID 或处理结论", 400, "INVALID_PARAMS");
      }

      const { data: corr } = await admin
        .from("corrections")
        .select("id, parking_id, status")
        .eq("id", correctionId)
        .maybeSingle();

      if (!corr) {
        return errorResponse("纠错工单不存在", 404, "NOT_FOUND");
      }
      if (corr.status !== "pending") {
        return errorResponse("该纠错工单已处理", 409, "ALREADY_REVIEWED");
      }

      // 采纳纠错时同步更新原车场字段并标记车场为已核实
      if (decision === "adopted") {
        const parkingUpdates = pickParkingUpdates(body.parking_updates);
        await admin
          .from("parking_lots")
          .update({ ...parkingUpdates, status: "verified" })
          .eq("id", corr.parking_id);
      }

      const { data: updatedCorr, error: updErr } = await admin
        .from("corrections")
        .update({ status: decision, reviewer_note: reviewerNote })
        .eq("id", correctionId)
        .select("*")
        .single();

      if (updErr) return errorResponse(updErr.message, 500, "DB_ERROR");

      await admin.rpc("increment_pending_correction", {
        p_parking_id: corr.parking_id,
        p_delta: -1,
      });

      return jsonResponse({ item: updatedCorr });
    }

    return errorResponse("不支持的管理操作", 400, "INVALID_ACTION");
  } catch (err) {
    const message = err instanceof Error ? err.message : "管理审核服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
