// Edge Functions 共享流程辅助：多模态 AI 审核、临时图隔离清理/转存与审计日志记录
import { errorResponse } from "./cors.ts";
import { runSyncModeration } from "./moderation.ts";
import type { ModerationConfig } from "./moderation.ts";
import type { createAdminClient } from "./supabase-client.ts";

export const TMP_BUCKET = "parking-images-tmp";
export const PUBLIC_BUCKET = "parking-images";

type AdminClient = ReturnType<typeof createAdminClient>;

export function getAiModerationConfig(): ModerationConfig {
  return {
    apiBaseUrl: Deno.env.get("AI_API_BASE_URL") ?? "",
    apiKey: Deno.env.get("AI_API_KEY") ?? "",
    textModel: Deno.env.get("AI_TEXT_MODEL") ?? "qwen-turbo",
    visionModel: Deno.env.get("AI_VISION_MODEL") ?? "qwen-vl-plus",
  };
}

export async function cleanupTmpImages(
  admin: AdminClient,
  paths: string[],
): Promise<void> {
  if (paths.length === 0) return;
  await admin.storage.from(TMP_BUCKET).remove(paths);
}

export async function recordAuditLog(
  admin: AdminClient,
  entry: {
    target_type: "parking" | "correction";
    target_id: string | null;
    submitter_openid: string;
    ai_result: unknown;
    action_taken: "pass" | "blocked" | "error_blocked";
  },
): Promise<void> {
  await admin.from("audit_logs").insert(entry);
}

export async function moderateAndPromoteImages(params: {
  admin: AdminClient;
  openid: string;
  targetType: "parking" | "correction";
  textPayload: string;
  tmpImagePaths: string[];
}): Promise<
  | { ok: true; publicUrls: string[]; auditResult: unknown }
  | { ok: false; response: Response }
> {
  const { admin, openid, targetType, textPayload, tmpImagePaths } = params;

  // 校验所有临时路径必须归属当前提交者，防止越权引用他人私有临时图
  const expectedPrefix = `tmp/${openid}/`;
  for (const path of tmpImagePaths) {
    if (!path.startsWith(expectedPrefix) || path.includes("..")) {
      return {
        ok: false,
        response: errorResponse("存在非法的临时图片路径", 400, "INVALID_IMAGE_PATH"),
      };
    }
  }

  // 1. 为私有临时图生成 60s 短效签名 URL 供外部多模态 AI 读取
  const signedUrls: string[] = [];
  for (const path of tmpImagePaths) {
    const { data, error } = await admin.storage
      .from(TMP_BUCKET)
      .createSignedUrl(path, 60);
    if (error || !data?.signedUrl) {
      await cleanupTmpImages(admin, tmpImagePaths);
      return {
        ok: false,
        response: errorResponse("读取待审核图片失败，请重新上传", 400, "SIGNED_URL_ERROR"),
      };
    }
    signedUrls.push(data.signedUrl);
  }

  // 2. 并行执行独立多模态 AI 同步审核（文本 + 全图）
  const modResult = await runSyncModeration({
    textPayload,
    signedImageUrls: signedUrls,
    config: getAiModerationConfig(),
  });

  if (!modResult.passed) {
    await cleanupTmpImages(admin, tmpImagePaths);
    await recordAuditLog(admin, {
      target_type: targetType,
      target_id: null,
      submitter_openid: openid,
      ai_result: modResult,
      action_taken: modResult.action === "blocked" ? "blocked" : "error_blocked",
    });

    const status = modResult.action === "blocked" ? 400 : 503;
    const code =
      modResult.action === "blocked" ? "MODERATION_BLOCKED" : "MODERATION_UNAVAILABLE";
    return {
      ok: false,
      response: errorResponse(modResult.reason, status, code),
    };
  }

  // 3. 审核全部通过后，将图片从私有临时桶转存至公开桶并删除临时文件
  const publicUrls: string[] = [];
  const copiedPaths: string[] = [];

  for (const tmpPath of tmpImagePaths) {
    const ext = tmpPath.split(".").pop() || "jpg";
    const destPath = `public/${openid}/${crypto.randomUUID()}.${ext}`;
    const { error: copyErr } = await admin.storage
      .from(TMP_BUCKET)
      .copy(tmpPath, destPath, { destinationBucket: PUBLIC_BUCKET });

    if (copyErr) {
      // 转存失败回滚已拷贝文件与临时文件
      if (copiedPaths.length > 0) {
        await admin.storage.from(PUBLIC_BUCKET).remove(copiedPaths);
      }
      await cleanupTmpImages(admin, tmpImagePaths);
      return {
        ok: false,
        response: errorResponse("图片发布转存失败，请重试", 500, "IMAGE_PROMOTE_ERROR"),
      };
    }

    copiedPaths.push(destPath);
    const { data: pubData } = admin.storage.from(PUBLIC_BUCKET).getPublicUrl(destPath);
    publicUrls.push(pubData.publicUrl);
  }

  await cleanupTmpImages(admin, tmpImagePaths);

  return {
    ok: true,
    publicUrls,
    auditResult: modResult,
  };
}
