// Supabase Admin Client 与 Edge Functions 请求鉴权辅助（仅运行于 Deno Edge Runtime）
import { createClient } from "npm:@supabase/supabase-js@2";
import { verifyJwt } from "./jwt.ts";
import type { JwtClaims } from "./jwt.ts";

export function getRequiredEnv(name: string): string {
  const val = Deno.env.get(name);
  if (!val) {
    throw new Error(`缺少必填环境变量: ${name}`);
  }
  return val;
}

export function createAdminClient() {
  const url = getRequiredEnv("SUPABASE_URL");
  const serviceRoleKey = getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY");
  return createClient(url, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export function extractBearerToken(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? req.headers.get("Authorization");
  if (!auth) return null;
  const match = auth.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function requireAuth(req: Request): Promise<JwtClaims | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  const jwtSecret = Deno.env.get("APP_JWT_SECRET") ?? Deno.env.get("SUPABASE_JWT_SECRET") ?? "";
  if (!jwtSecret) return null;
  return verifyJwt(token, jwtSecret);
}
