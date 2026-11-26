// 政策纠错提交接口：参数校验 -> 频控 -> 独立多模态 AI 同步前置审核 -> 写入纠错单并增加待核实计数
import { MAX_CORRECTION_PER_HOUR } from "../_shared/constants.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { moderateAndPromoteImages, recordAuditLog } from "../_shared/edge-helpers.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";
import { checkRateLimit, validateCorrectionPayload } from "../_shared/validators.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const claims = await requireAuth(req);
  if (!claims) {
    return errorResponse("请先登录后再提交纠错", 401, "UNAUTHORIZED");
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const validation = validateCorrectionPayload(body);
    if (!validation.valid) {
      return errorResponse(validation.errors[0], 400, "VALIDATION_ERROR", {
        errors: validation.errors,
      });
    }

    const input = validation.data;
    const admin = createAdminClient();

    // 1. 校验目标车场存在且处于公开可见状态
    const { data: parking } = await admin
      .from("parking_lots")
      .select("id, name, status")
      .eq("id", input.parking_id)
      .in("status", ["unverified", "verified"])
      .maybeSingle();

    if (!parking) {
      return errorResponse("关联的停车场不存在或已下架", 404, "PARKING_NOT_FOUND");
    }

    // 2. 频控校验
    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const { count: recentCount, error: countErr } = await admin
      .from("corrections")
      .select("id", { count: "exact", head: true })
      .eq("reporter_openid", claims.openid)
      .gte("created_at", oneHourAgo);

    if (countErr) {
      return errorResponse("频控检查失败", 500, "DB_ERROR");
    }

    const rate = checkRateLimit(recentCount ?? 0, MAX_CORRECTION_PER_HOUR);
    if (!rate.allowed) {
      return errorResponse(
        `提交纠错过于频繁，每小时最多提交 ${MAX_CORRECTION_PER_HOUR} 次`,
        429,
        "RATE_LIMIT_EXCEEDED",
      );
    }

    // 3. 独立多模态 AI 同步合规审核
    const textPayload = [
      `目标停车场：${parking.name}`,
      `纠错类型：${input.types.join("、")}`,
      `纠错说明：${input.content}`,
    ].join("\n");

    const mod = await moderateAndPromoteImages({
      admin,
      openid: claims.openid,
      targetType: "correction",
      textPayload,
      tmpImagePaths: input.tmp_image_paths,
    });

    if (!mod.ok) {
      return mod.response;
    }

    // 4. 写入纠错记录并原子增加车场 pending_correction_count
    const { data: inserted, error: insertErr } = await admin
      .from("corrections")
      .insert({
        parking_id: parking.id,
        parking_name: parking.name,
        types: input.types,
        content: input.content,
        images: mod.publicUrls,
        status: "pending",
        reporter_openid: claims.openid,
      })
      .select("*")
      .single();

    if (insertErr || !inserted) {
      return errorResponse("保存纠错信息失败", 500, "DB_INSERT_ERROR");
    }

    await admin.rpc("increment_pending_correction", {
      p_parking_id: parking.id,
      p_delta: 1,
    });

    await recordAuditLog(admin, {
      target_type: "correction",
      target_id: inserted.id,
      submitter_openid: claims.openid,
      ai_result: mod.auditResult,
      action_taken: "pass",
    });

    return jsonResponse({ correction: inserted }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "纠错服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
