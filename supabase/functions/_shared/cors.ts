// Edge Functions 统一 CORS 与 JSON 响应构造器

export const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

export function handleOptions(req: Request): Response | null {
  if (req.method === "OPTIONS") {
    return new Response("ok", { status: 200, headers: CORS_HEADERS });
  }
  return null;
}

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
    },
  });
}

export function errorResponse(
  message: string,
  status = 400,
  code = "BAD_REQUEST",
  extra?: Record<string, unknown>,
): Response {
  return jsonResponse(
    {
      error: message,
      code,
      ...(extra ?? {}),
    },
    status,
  );
}
