// UGC 发布停车场接口：参数校验 -> 频控 -> 独立多模态 AI 同步前置审核 -> 转存图片并入库
import { MAX_PUBLISH_PER_HOUR } from "../_shared/constants.ts";
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { moderateAndPromoteImages, recordAuditLog } from "../_shared/edge-helpers.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";
import { checkRateLimit, validateParkingPayload } from "../_shared/validators.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const claims = await requireAuth(req);
  if (!claims) {
    return errorResponse("请先登录后再发布停车场", 401, "UNAUTHORIZED");
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const validation = validateParkingPayload(body);
    if (!validation.valid) {
      return errorResponse(validation.errors[0], 400, "VALIDATION_ERROR", {
        errors: validation.errors,
      });
    }

    const input = validation.data;
    const admin = createAdminClient();

    // 1. 查询用户最新角色与过去 1 小时发布数量（防刷频控）
    const oneHourAgo = new Date(Date.now() - 3600 * 1000).toISOString();
    const [{ data: userRow }, { count: recentCount, error: countErr }] = await Promise.all([
      admin.from("users").select("role").eq("openid", claims.openid).maybeSingle(),
      admin
        .from("parking_lots")
        .select("id", { count: "exact", head: true })
        .eq("creator_openid", claims.openid)
        .gte("created_at", oneHourAgo),
    ]);

    if (countErr) {
      return errorResponse("频控检查失败", 500, "DB_ERROR");
    }

    const rate = checkRateLimit(recentCount ?? 0, MAX_PUBLISH_PER_HOUR);
    if (!rate.allowed) {
      return errorResponse(
        `发布过于频繁，每小时最多发布 ${MAX_PUBLISH_PER_HOUR} 个停车场`,
        429,
        "RATE_LIMIT_EXCEEDED",
      );
    }

    // 2. 独立多模态 AI 同步合规审核（文本 + 全部图片）
    const textPayload = [
      `停车场名称：${input.name}`,
      `城市区域：${input.city} ${input.district}`,
      `详细地址：${input.address}`,
      `收费标准：${input.fee_desc}`,
      `标签：${input.policy_tags.join("、")}`,
      `简介：${input.description}`,
    ].join("\n");

    const mod = await moderateAndPromoteImages({
      admin,
      openid: claims.openid,
      targetType: "parking",
      textPayload,
      tmpImagePaths: input.tmp_image_paths,
    });

    if (!mod.ok) {
      return mod.response;
    }

    // 3. 写入主表（管理员直接已核实，普通用户标记为待核实立即前台展示）
    const initialStatus = userRow?.role === "admin" ? "verified" : "unverified";
    const { data: inserted, error: insertErr } = await admin
      .from("parking_lots")
      .insert({
        name: input.name,
        city: input.city,
        district: input.district,
        address: input.address,
        lng: input.lng,
        lat: input.lat,
        fee_desc: input.fee_desc,
        hourly_price: input.hourly_price,
        daily_cap: input.daily_cap,
        monthly_price: input.monthly_price,
        estimated_spaces: input.estimated_spaces,
        has_charger: input.has_charger,
        charger_types: input.charger_types,
        policy_tags: input.policy_tags,
        description: input.description,
        images: mod.publicUrls,
        status: initialStatus,
        creator_openid: claims.openid,
      })
      .select("*")
      .single();

    if (insertErr || !inserted) {
      return errorResponse("保存停车场信息失败", 500, "DB_INSERT_ERROR");
    }

    await recordAuditLog(admin, {
      target_type: "parking",
      target_id: inserted.id,
      submitter_openid: claims.openid,
      ai_result: mod.auditResult,
      action_taken: "pass",
    });

    return jsonResponse({ parking: inserted }, 201);
  } catch (err) {
    const message = err instanceof Error ? err.message : "发布服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
