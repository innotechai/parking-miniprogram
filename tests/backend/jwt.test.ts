import test from "node:test";
import assert from "node:assert/strict";
import { signJwt, verifyJwt } from "../../supabase/functions/_shared/jwt.ts";

const TEST_SECRET = "super-secret-jwt-key-for-testing-123456";

test("JWT 正常签发与验证通过", async () => {
  const token = await signJwt(
    { sub: "user-uuid-1", openid: "ox_openid_1", role: "user" },
    TEST_SECRET,
    3600,
  );
  assert.equal(token.split(".").length, 3);

  const decoded = await verifyJwt(token, TEST_SECRET);
  assert.ok(decoded);
  assert.equal(decoded.sub, "user-uuid-1");
  assert.equal(decoded.openid, "ox_openid_1");
  assert.equal(decoded.role, "user");
  assert.ok(decoded.exp > decoded.iat);
});

test("篡改 payload 后 JWT 校验失败", async () => {
  const token = await signJwt(
    { sub: "user-uuid-1", openid: "ox_openid_1", role: "user" },
    TEST_SECRET,
    3600,
  );
  const parts = token.split(".");
  const tamperedPayload = Buffer.from(
    JSON.stringify({
      sub: "user-uuid-1",
      openid: "ox_openid_1",
      role: "admin",
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
    }),
  ).toString("base64url");

  const tamperedToken = `${parts[0]}.${tamperedPayload}.${parts[2]}`;
  const decoded = await verifyJwt(tamperedToken, TEST_SECRET);
  assert.equal(decoded, null);
});

test("篡改签名或使用错误密钥均校验失败", async () => {
  const token = await signJwt(
    { sub: "user-uuid-1", openid: "ox_openid_1", role: "admin" },
    TEST_SECRET,
    3600,
  );

  assert.equal(await verifyJwt(`${token}tampered`, TEST_SECRET), null);
  assert.equal(await verifyJwt(token, "wrong-secret-key"), null);
});

test("过期 Token 或格式非法 Token 返回 null", async () => {
  const expiredToken = await signJwt(
    { sub: "user-uuid-1", openid: "ox_openid_1", role: "user" },
    TEST_SECRET,
    -10,
  );
  assert.equal(await verifyJwt(expiredToken, TEST_SECRET), null);
  assert.equal(await verifyJwt("not-a-jwt", TEST_SECRET), null);
  assert.equal(await verifyJwt("", TEST_SECRET), null);
});
