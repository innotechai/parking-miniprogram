-- 1. 多维条件与空间距离检索停车场 RPC
CREATE OR REPLACE FUNCTION search_parking_lots(
  p_city TEXT DEFAULT NULL,
  p_lng DOUBLE PRECISION DEFAULT NULL,
  p_lat DOUBLE PRECISION DEFAULT NULL,
  p_radius_m INTEGER DEFAULT NULL,
  p_keyword TEXT DEFAULT NULL,
  p_policy_tags TEXT[] DEFAULT NULL,
  p_has_charger BOOLEAN DEFAULT NULL,
  p_charger_types TEXT[] DEFAULT NULL,
  p_max_hourly_price NUMERIC DEFAULT NULL,
  p_max_monthly_price NUMERIC DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'distance',
  p_limit INTEGER DEFAULT 20,
  p_offset INTEGER DEFAULT 0
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  city TEXT,
  district TEXT,
  address TEXT,
  lng DOUBLE PRECISION,
  lat DOUBLE PRECISION,
  fee_desc TEXT,
  hourly_price NUMERIC,
  daily_cap NUMERIC,
  monthly_price NUMERIC,
  estimated_spaces INTEGER,
  has_charger BOOLEAN,
  charger_types TEXT[],
  policy_tags TEXT[],
  description TEXT,
  images TEXT[],
  status TEXT,
  pending_correction_count INTEGER,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  distance_m DOUBLE PRECISION,
  total_count BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_point GEOGRAPHY;
BEGIN
  IF p_lng IS NOT NULL AND p_lat IS NOT NULL THEN
    v_point := ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography;
  ELSE
    v_point := NULL;
  END IF;

  RETURN QUERY
  SELECT
    pl.id,
    pl.name,
    pl.city,
    pl.district,
    pl.address,
    pl.lng,
    pl.lat,
    pl.fee_desc,
    pl.hourly_price,
    pl.daily_cap,
    pl.monthly_price,
    pl.estimated_spaces,
    pl.has_charger,
    pl.charger_types,
    pl.policy_tags,
    pl.description,
    pl.images,
    pl.status,
    pl.pending_correction_count,
    pl.created_at,
    pl.updated_at,
    CASE
      WHEN v_point IS NOT NULL THEN ST_Distance(pl.location, v_point)
      ELSE NULL
    END AS distance_m,
    COUNT(*) OVER() AS total_count
  FROM parking_lots pl
  WHERE pl.status IN ('unverified', 'verified')
    AND (p_city IS NULL OR p_city = '' OR pl.city = p_city)
    AND (
      v_point IS NULL
      OR p_radius_m IS NULL
      OR ST_DWithin(pl.location, v_point, p_radius_m)
    )
    AND (
      p_keyword IS NULL
      OR p_keyword = ''
      OR pl.name ILIKE '%' || p_keyword || '%'
      OR pl.address ILIKE '%' || p_keyword || '%'
      OR COALESCE(pl.district, '') ILIKE '%' || p_keyword || '%'
      OR COALESCE(pl.description, '') ILIKE '%' || p_keyword || '%'
    )
    -- 政策标签多选采用包含交集逻辑（同时满足所有勾选的政策标签）
    AND (
      p_policy_tags IS NULL
      OR cardinality(p_policy_tags) = 0
      OR pl.policy_tags @> p_policy_tags
    )
    AND (p_has_charger IS NULL OR pl.has_charger = p_has_charger)
    -- 充电桩类型多选采用重叠匹配（具备任意一种所选充电桩即命中）
    AND (
      p_charger_types IS NULL
      OR cardinality(p_charger_types) = 0
      OR pl.charger_types && p_charger_types
    )
    AND (
      p_max_hourly_price IS NULL
      OR (pl.hourly_price IS NOT NULL AND pl.hourly_price <= p_max_hourly_price)
    )
    AND (
      p_max_monthly_price IS NULL
      OR (pl.monthly_price IS NOT NULL AND pl.monthly_price <= p_max_monthly_price)
    )
  ORDER BY
    CASE WHEN p_sort_by = 'hourly_price' THEN COALESCE(pl.hourly_price, 999999) END ASC NULLS LAST,
    CASE WHEN p_sort_by = 'monthly_price' THEN COALESCE(pl.monthly_price, 999999) END ASC NULLS LAST,
    CASE WHEN (p_sort_by = 'distance' OR p_sort_by IS NULL) AND v_point IS NOT NULL THEN ST_Distance(pl.location, v_point) END ASC NULLS LAST,
    pl.status = 'verified' DESC,
    pl.updated_at DESC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 50))
  OFFSET GREATEST(0, COALESCE(p_offset, 0));
END;
$$;

-- 2. 发布选点 100m 内防重检测 RPC
CREATE OR REPLACE FUNCTION find_nearby_parking_duplicates(
  p_lng DOUBLE PRECISION,
  p_lat DOUBLE PRECISION,
  p_radius_m INTEGER DEFAULT 100
)
RETURNS TABLE (
  id UUID,
  name TEXT,
  address TEXT,
  status TEXT,
  fee_desc TEXT,
  distance_m DOUBLE PRECISION
)
LANGUAGE sql
SECURITY DEFINER
AS $$
  SELECT
    pl.id,
    pl.name,
    pl.address,
    pl.status,
    pl.fee_desc,
    ST_Distance(
      pl.location,
      ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography
    ) AS distance_m
  FROM parking_lots pl
  WHERE pl.status IN ('unverified', 'verified')
    AND ST_DWithin(
      pl.location,
      ST_SetSRID(ST_MakePoint(p_lng, p_lat), 4326)::geography,
      GREATEST(10, COALESCE(p_radius_m, 100))
    )
  ORDER BY distance_m ASC
  LIMIT 5;
$$;

-- 3. 原子增减车场待处理纠错计数 RPC
CREATE OR REPLACE FUNCTION increment_pending_correction(
  p_parking_id UUID,
  p_delta INTEGER
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_new_count INTEGER;
BEGIN
  UPDATE parking_lots
  SET pending_correction_count = GREATEST(0, pending_correction_count + p_delta)
  WHERE id = p_parking_id
  RETURNING pending_correction_count INTO v_new_count;

  RETURN COALESCE(v_new_count, 0);
END;
$$;
