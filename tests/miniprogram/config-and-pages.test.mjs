import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve, join } from "node:path";

const require = createRequire(import.meta.url);
const ROOT = resolve(import.meta.dirname, "../..");
const MP_DIR = resolve(ROOT, "miniprogram");

test("app.json 页面路径与 TabBar 路径四件套完整且可解析", () => {
  const appJson = JSON.parse(readFileSync(resolve(MP_DIR, "app.json"), "utf-8"));
  assert.ok(Array.isArray(appJson.pages) && appJson.pages.length === 6);

  for (const pagePath of appJson.pages) {
    for (const ext of [".js", ".json", ".wxml", ".wxss"]) {
      const file = resolve(MP_DIR, `${pagePath}${ext}`);
      assert.equal(existsSync(file), true, `缺少页面文件: ${pagePath}${ext}`);
    }
    const pageJson = JSON.parse(readFileSync(resolve(MP_DIR, `${pagePath}.json`), "utf-8"));
    const comps = pageJson.usingComponents || {};
    for (const compRel of Object.values(comps)) {
      const compPath = String(compRel).replace(/^\//, "");
      for (const ext of [".js", ".json", ".wxml", ".wxss"]) {
        assert.equal(
          existsSync(resolve(MP_DIR, `${compPath}${ext}`)),
          true,
          `缺少组件文件: ${compPath}${ext}`,
        );
      }
    }
  }

  for (const tab of appJson.tabBar.list) {
    assert.ok(appJson.pages.includes(tab.pagePath), `Tab 页面不在 pages 中: ${tab.pagePath}`);
    assert.ok(tab.iconPath, `Tab 缺少 iconPath: ${tab.text}`);
    assert.ok(tab.selectedIconPath, `Tab 缺少 selectedIconPath: ${tab.text}`);
    assert.equal(existsSync(resolve(MP_DIR, tab.iconPath)), true, `缺少图标文件: ${tab.iconPath}`);
    assert.equal(existsSync(resolve(MP_DIR, tab.selectedIconPath)), true, `缺少选中图标文件: ${tab.selectedIconPath}`);
  }
});

test("app.json 正确声明微信隐私定位权限且不触发互斥冲突", () => {
  const appJson = JSON.parse(readFileSync(resolve(MP_DIR, "app.json"), "utf-8"));
  const priv = appJson.requiredPrivateInfos || [];
  assert.ok(priv.includes("chooseLocation"));
  // 微信规范要求 getLocation 与 getFuzzyLocation 互斥，只能声明其一
  const hasExact = priv.includes("getLocation");
  const hasFuzzy = priv.includes("getFuzzyLocation");
  assert.equal(hasExact !== hasFuzzy, true, "getLocation 与 getFuzzyLocation 互斥，必须且只能声明其一");
});

test("miniprogram 目录所有 JSON 文件语法合法", () => {
  function walkJson(dir) {
    const out = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkJson(full));
      else if (entry.name.endsWith(".json")) out.push(full);
    }
    return out;
  }

  const jsonFiles = walkJson(MP_DIR);
  assert.ok(jsonFiles.length >= 10);
  for (const file of jsonFiles) {
    assert.doesNotThrow(() => JSON.parse(readFileSync(file, "utf-8")), `JSON 解析失败: ${file}`);
  }
});

test("小程序默认处于正式环境模式（USE_MOCK_DATA 为 false）", () => {
  const cfg = require("../../miniprogram/utils/config.js");
  assert.equal(cfg.USE_MOCK_DATA, false);
});
