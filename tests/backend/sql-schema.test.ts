import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");

function readSql(relPath: string): string {
  const fullPath = resolve(ROOT, relPath);
  assert.equal(existsSync(fullPath), true, `缺少 SQL 文件: ${relPath}`);
  return readFileSync(fullPath, "utf-8");
}

test("初始 Schema 迁移文件包含 PostGIS、全部核心表、索引、触发器与 RLS", () => {
  const sql = readSql("supabase/migrations/20261126000001_init_schema.sql");

  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS postgis/i);
  assert.match(sql, /CREATE EXTENSION IF NOT EXISTS pgcrypto/i);

  // 5 张核心表
  for (const table of [
    "parking_lots",
    "corrections",
    "users",
    "user_favorites",
    "audit_logs",
  ]) {
    assert.match(sql, new RegExp(`CREATE TABLE\\s+(?:IF NOT EXISTS\\s+)?${table}\\s*\\(`, "i"));
  }

  // 关键字段与索引
  assert.match(sql, /GEOGRAPHY\(POINT,\s*4326\)/i);
  assert.match(sql, /idx_parking_lots_location[\s\S]*USING GIST/i);
  assert.match(sql, /idx_parking_lots_city_status/i);
  assert.match(sql, /idx_parking_lots_policy_tags[\s\S]*USING GIN/i);
  assert.match(sql, /idx_parking_lots_charger_types[\s\S]*USING GIN/i);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);

  // 严禁包含腾讯安全相关表或字段
  assert.doesNotMatch(sql, /system_kv/i);
  assert.doesNotMatch(sql, /msgSecCheck|mediaCheckAsync|needs_priority_review/i);
});

test("RPC 函数迁移文件包含检索、100m 查重与纠错计数原子更新", () => {
  const sql = readSql("supabase/migrations/20261126000002_rpc_functions.sql");

  assert.match(sql, /CREATE OR REPLACE FUNCTION\s+search_parking_lots\s*\(/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION\s+find_nearby_parking_duplicates\s*\(/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION\s+increment_pending_correction\s*\(/i);
  assert.match(sql, /ST_Distance/i);
  assert.match(sql, /ST_DWithin/i);
});

test("Storage Bucket 迁移文件配置私有临时桶与公开正式桶", () => {
  const sql = readSql("supabase/migrations/20261126000003_storage_buckets.sql");

  assert.match(sql, /parking-images-tmp/);
  assert.match(sql, /parking-images/);
  assert.match(sql, /5242880/);
});

test("Seed 文件包含北京市与深圳市至少 12 条已核实种子数据", () => {
  const seed = readSql("supabase/seed.sql");

  const beijingMatches = seed.match(/'北京市'/g) ?? [];
  const shenzhenMatches = seed.match(/'深圳市'/g) ?? [];
  assert.ok(beijingMatches.length >= 6, `北京市种子数据应至少 6 条，实际 ${beijingMatches.length}`);
  assert.ok(shenzhenMatches.length >= 6, `深圳市种子数据应至少 6 条，实际 ${shenzhenMatches.length}`);
  assert.match(seed, /'verified'/);
});
