-- 启用 PostGIS 与加密扩展
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. 停车场主表（全链路统一使用 GCJ-02 坐标系）
CREATE TABLE IF NOT EXISTS parking_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  district TEXT,
  address TEXT NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  location GEOGRAPHY(POINT, 4326) NOT NULL,
  fee_desc TEXT NOT NULL,
  hourly_price NUMERIC(8,2),
  daily_cap NUMERIC(8,2),
  monthly_price NUMERIC(8,2),
  estimated_spaces INTEGER,
  has_charger BOOLEAN NOT NULL DEFAULT FALSE,
  charger_types TEXT[] NOT NULL DEFAULT '{}',
  policy_tags TEXT[] NOT NULL DEFAULT '{}',
  description TEXT,
  images TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'verified', 'rejected')),
  pending_correction_count INTEGER NOT NULL DEFAULT 0,
  creator_openid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 核心索引：空间索引 + 城市状态分页索引 + 标签/充电桩 GIN 索引
CREATE INDEX IF NOT EXISTS idx_parking_lots_location ON parking_lots USING GIST (location);
CREATE INDEX IF NOT EXISTS idx_parking_lots_city_status ON parking_lots (city, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_parking_lots_policy_tags ON parking_lots USING GIN (policy_tags);
CREATE INDEX IF NOT EXISTS idx_parking_lots_charger_types ON parking_lots USING GIN (charger_types);
CREATE INDEX IF NOT EXISTS idx_parking_lots_creator ON parking_lots (creator_openid, created_at DESC);

-- 2. 政策纠错表
CREATE TABLE IF NOT EXISTS corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parking_id UUID NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
  parking_name TEXT NOT NULL,
  types TEXT[] NOT NULL DEFAULT '{}',
  content TEXT NOT NULL,
  images TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'adopted', 'dismissed', 'rejected')),
  reporter_openid TEXT NOT NULL,
  reviewer_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_corrections_parking_status ON corrections (parking_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_corrections_reporter ON corrections (reporter_openid, created_at DESC);

-- 3. 用户与角色表
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  openid TEXT UNIQUE NOT NULL,
  nickname TEXT NOT NULL DEFAULT '热心车主',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 用户收藏表
CREATE TABLE IF NOT EXISTS user_favorites (
  user_openid TEXT NOT NULL,
  parking_id UUID NOT NULL REFERENCES parking_lots(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_openid, parking_id)
);

-- 5. 独立多模态 AI 内容安全审核日志表
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('parking', 'correction')),
  target_id UUID,
  submitter_openid TEXT NOT NULL,
  ai_result JSONB NOT NULL,
  action_taken TEXT NOT NULL CHECK (action_taken IN ('pass', 'blocked', 'error_blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_submitter_created ON audit_logs (submitter_openid, created_at DESC);

-- 自动更新 updated_at 与地理坐标点同步触发器
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sync_parking_location()
RETURNS TRIGGER AS $$
BEGIN
  IF NEW.lng IS NOT NULL AND NEW.lat IS NOT NULL THEN
    NEW.location = ST_SetSRID(ST_MakePoint(NEW.lng, NEW.lat), 4326)::geography;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_parking_lots_updated_at ON parking_lots;
CREATE TRIGGER trg_parking_lots_updated_at
  BEFORE UPDATE ON parking_lots
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_parking_lots_sync_location ON parking_lots;
CREATE TRIGGER trg_parking_lots_sync_location
  BEFORE INSERT OR UPDATE OF lng, lat ON parking_lots
  FOR EACH ROW EXECUTE FUNCTION sync_parking_location();

DROP TRIGGER IF EXISTS trg_corrections_updated_at ON corrections;
CREATE TRIGGER trg_corrections_updated_at
  BEFORE UPDATE ON corrections
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_users_updated_at ON users;
CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 行级安全策略（RLS）：仅开放已核实及待核实车场公开只读，所有写操作统一走 Edge Functions Service Role
ALTER TABLE parking_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_visible_parking_lots" ON parking_lots;
CREATE POLICY "public_read_visible_parking_lots"
  ON parking_lots FOR SELECT
  TO anon, authenticated
  USING (status IN ('unverified', 'verified'));
