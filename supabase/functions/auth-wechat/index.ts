// 微信小程序登录鉴权（仅调用 code2Session 换取 openid 并签发业务 JWT，不涉及任何内容安全接口）
import { errorResponse, handleOptions, jsonResponse } from "../_shared/cors.ts";
import { signJwt } from "../_shared/jwt.ts";
import { createAdminClient, getRequiredEnv } from "../_shared/supabase-client.ts";
import type { UserRole } from "../_shared/constants.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    const body = (await req.json()) as { code?: string; nickname?: string };
    const code = typeof body.code === "string" ? body.code.trim() : "";
    if (!code) {
      return errorResponse("缺少微信登录 code", 400, "MISSING_CODE");
    }

    const appId = getRequiredEnv("WECHAT_APPID");
    const appSecret = getRequiredEnv("WECHAT_APPSECRET");
    const jwtSecret =
      Deno.env.get("APP_JWT_SECRET") ?? Deno.env.get("SUPABASE_JWT_SECRET") ?? "";
    if (!jwtSecret) {
      return errorResponse("服务端未配置 JWT 签名密钥", 500, "SERVER_CONFIG_ERROR");
    }

    const wxUrl = new URL("https://api.weixin.qq.com/sns/jscode2session");
    wxUrl.searchParams.set("appid", appId);
    wxUrl.searchParams.set("secret", appSecret);
    wxUrl.searchParams.set("js_code", code);
    wxUrl.searchParams.set("grant_type", "authorization_code");

    const wxResp = await fetch(wxUrl.toString(), { signal: AbortSignal.timeout(5000) });
    const wxJson = (await wxResp.json()) as {
      openid?: string;
      errcode?: number;
      errmsg?: string;
    };

    if (!wxJson.openid) {
      return errorResponse(
        `微信登录失败: ${wxJson.errmsg ?? "无效 code"}`,
        401,
        "WECHAT_AUTH_FAILED",
      );
    }

    const admin = createAdminClient();
    const nicknameInput =
      typeof body.nickname === "string" && body.nickname.trim()
        ? body.nickname.trim().slice(0, 24)
        : null;

    // 查询用户是否已存在以保留既有管理员角色
    const { data: existingUser } = await admin
      .from("users")
      .select("id, openid, nickname, role")
      .eq("openid", wxJson.openid)
      .maybeSingle();

    let userRecord = existingUser;
    if (!userRecord) {
      const { data: inserted, error: insertErr } = await admin
        .from("users")
        .insert({
          openid: wxJson.openid,
          nickname: nicknameInput ?? "热心车主",
          role: "user",
        })
        .select("id, openid, nickname, role")
        .single();

      if (insertErr || !inserted) {
        return errorResponse("创建用户档案失败", 500, "DB_ERROR");
      }
      userRecord = inserted;
    } else if (nicknameInput && nicknameInput !== userRecord.nickname) {
      const { data: updated } = await admin
        .from("users")
        .update({ nickname: nicknameInput })
        .eq("id", userRecord.id)
        .select("id, openid, nickname, role")
        .single();
      if (updated) userRecord = updated;
    }

    const role: UserRole = userRecord.role === "admin" ? "admin" : "user";
    const token = await signJwt(
      { sub: userRecord.id, openid: userRecord.openid, role },
      jwtSecret,
    );

    return jsonResponse({
      token,
      user: {
        id: userRecord.id,
        openid: userRecord.openid,
        nickname: userRecord.nickname,
        role,
      },
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "登录服务异常";
    return errorResponse(message, 500, "INTERNAL_ERROR");
  }
});
