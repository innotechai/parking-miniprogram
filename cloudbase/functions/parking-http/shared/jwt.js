// 零外部依赖 HMAC-SHA256 JWT 工具（Node 18+ 内置 crypto）
const crypto = require("crypto");

function toBase64Url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

function signJwt(payload, secret, ttlSeconds = 7 * 24 * 3600) {
  const now = Math.floor(Date.now() / 1000);
  const full = { ...payload, iat: now, exp: now + ttlSeconds };
  const h = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const p = toBase64Url(JSON.stringify(full));
  const sig = toBase64Url(crypto.createHmac("sha256", secret).update(`${h}.${p}`).digest());
  return `${h}.${p}.${sig}`;
}

function verifyJwt(token, secret) {
  if (!token || !secret) return null;
  const parts = String(token).split(".");
  if (parts.length !== 3) return null;
  const [h, p, sig] = parts;
  try {
    const expected = toBase64Url(crypto.createHmac("sha256", secret).update(`${h}.${p}`).digest());
    if (sig.length !== expected.length) return null;
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
    const claims = JSON.parse(fromBase64Url(p));
    if (typeof claims.exp !== "number" || claims.exp <= Math.floor(Date.now() / 1000)) return null;
    if (!claims.sub || !claims.openid) return null;
    return claims;
  } catch {
    return null;
  }
}

module.exports = { signJwt, verifyJwt };
