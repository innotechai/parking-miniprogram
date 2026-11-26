// 签发私有临时桶单次上传签名 URL，确保未审图片与公开资源严格隔离
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { TMP_BUCKET } from "../_shared/edge-helpers.ts";
import { createAdminClient, requireAuth } from "../_shared/supabase-client.ts";

const ALLOWED_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  const claims = await requireAuth(req);
  if (!claims) {
    return errorResponse("请先登录后再上传图片", 401, "UNAUTHORIZED");
  }

  try {
    const body = (await req.json()) as { ext?: string };
    const rawExt = typeof body.ext === "string" ? body.ext.toLowerCase().replace(/^\./, "") : "jpg";
    const ext = ALLOWED_EXTENSIONS.has(rawExt) ? rawExt : "jpg";
    const path = `tmp/${claims.openid}/${crypto.randomUUID()}.${ext}`;

    const admin = createAdminClient();
    const { data, error } = await admin.storage
      .from(TMP_BUCKET)
      .createSignedUploadUrl(path);

    if (error || !data) {
      return errorResponse("生成图片上传凭证失败", 500, "UPLOAD_URL_ERROR");
    }

    return jsonResponse({
      signedUrl: data.signedUrl,
      token: data.token,
      path: data.path,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "上传凭证服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
