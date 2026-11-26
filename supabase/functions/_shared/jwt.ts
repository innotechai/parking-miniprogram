// 基于 Web Crypto API（HMAC-SHA256）的轻量级 JWT 签发与校验工具，兼容 Node 26 与 Deno Edge Runtime
import type { UserRole } from "./constants.ts";

export interface JwtClaims {
  sub: string;
  openid: string;
  role: UserRole;
  iat: number;
  exp: number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

export async function signJwt(
  payload: { sub: string; openid: string; role: UserRole },
  secret: string,
  ttlSeconds = 7 * 24 * 3600,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload: JwtClaims = {
    sub: payload.sub,
    openid: payload.openid,
    role: payload.role,
    iat: now,
    exp: now + ttlSeconds,
  };

  const headerPart = bytesToBase64Url(encoder.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const payloadPart = bytesToBase64Url(encoder.encode(JSON.stringify(fullPayload)));
  const signingInput = `${headerPart}.${payloadPart}`;

  const key = await importHmacKey(secret);
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(signingInput));
  const sigPart = bytesToBase64Url(new Uint8Array(signature));
  return `${signingInput}.${sigPart}`;
}

export async function verifyJwt(token: string, secret: string): Promise<JwtClaims | null> {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) return null;

  try {
    const key = await importHmacKey(secret);
    const signingInput = `${headerPart}.${payloadPart}`;
    const sigBytes = base64UrlToBytes(sigPart);

    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer,
      encoder.encode(signingInput),
    );
    if (!isValid) return null;

    const claims = JSON.parse(decoder.decode(base64UrlToBytes(payloadPart))) as JwtClaims;
    const now = Math.floor(Date.now() / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= now) {
      return null;
    }
    if (!claims.sub || !claims.openid) {
      return null;
    }
    return claims;
  } catch {
    return null;
  }
}
