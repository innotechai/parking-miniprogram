import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { resolve, join } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

function collectFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(full));
    } else if (/\.(ts|js|wxml|wxss|json|sql|toml)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

test("静态红线扫描：cloudbase、cloudfunctions、supabase 与 miniprogram 源码绝不含腾讯/微信自身安全审核接口", () => {
  const files = [
    ...collectFiles(resolve(ROOT, "cloudbase")),
    ...collectFiles(resolve(ROOT, "cloudfunctions")),
    ...collectFiles(resolve(ROOT, "supabase")),
    ...collectFiles(resolve(ROOT, "miniprogram")),
  ];

  assert.ok(files.length > 50);
  const forbiddenPatterns = [
    /msgSecCheck/i,
    /mediaCheckAsync/i,
    /openapi\.security/i,
    /tencentcloudapi/i,
    /wechat-media-callback/i,
    /wxa\/msg_sec_check/i,
    /wxa\/media_check_async/i,
  ];

  for (const file of files) {
    const content = readFileSync(file, "utf-8");
    for (const pattern of forbiddenPatterns) {
      assert.doesNotMatch(
        content,
        pattern,
        `检测到禁止使用的腾讯/微信安全审核标识 (${pattern}) 于文件: ${file}`,
      );
    }
  }
});

test("静态安全扫描：源码无硬编码真实 API Secret", () => {
  const files = [
    ...collectFiles(resolve(ROOT, "supabase")),
    ...collectFiles(resolve(ROOT, "miniprogram")),
  ];

  for (const file of files) {
    const content = readFileSync(file, "utf-8");
    assert.doesNotMatch(
      content,
      /sk-[A-Za-z0-9]{20,}/,
      `检测到疑似硬编码 API Key 于文件: ${file}`,
    );
  }
});
