-- 「停优惠」腾讯云 CloudBase PostgreSQL 一键初始化脚本
-- 使用方式：在 CloudBase 控制台「PostgreSQL → SQL 编辑器」中全选粘贴并点击运行即可
-- 特点：不强依赖 PostGIS 扩展，100% 兼容 CloudBase PostgreSQL 体验版/标准版

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. 停车场主表（统一 GCJ-02 坐标系）
CREATE TABLE IF NOT EXISTS public.parking_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  district TEXT DEFAULT '',
  address TEXT NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  lat DOUBLE PRECISION NOT NULL,
  fee_desc TEXT NOT NULL,
  hourly_price NUMERIC(8,2),
  daily_cap NUMERIC(8,2),
  monthly_price NUMERIC(8,2),
  estimated_spaces INTEGER,
  has_charger BOOLEAN NOT NULL DEFAULT FALSE,
  charger_types TEXT[] NOT NULL DEFAULT '{}',
  policy_tags TEXT[] NOT NULL DEFAULT '{}',
  description TEXT DEFAULT '',
  images TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'unverified' CHECK (status IN ('unverified', 'verified', 'rejected')),
  reward_granted BOOLEAN NOT NULL DEFAULT FALSE,
  pending_correction_count INTEGER NOT NULL DEFAULT 0,
  creator_openid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cb_parking_city_status ON public.parking_lots (city, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_cb_parking_policy_tags ON public.parking_lots USING GIN (policy_tags);
CREATE INDEX IF NOT EXISTS idx_cb_parking_charger_types ON public.parking_lots USING GIN (charger_types);
CREATE INDEX IF NOT EXISTS idx_cb_parking_creator ON public.parking_lots (creator_openid, created_at DESC);

-- 2. 政策纠错表
CREATE TABLE IF NOT EXISTS public.corrections (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  parking_id UUID NOT NULL REFERENCES public.parking_lots(id) ON DELETE CASCADE,
  parking_name TEXT NOT NULL,
  types TEXT[] NOT NULL DEFAULT '{}',
  content TEXT NOT NULL,
  images TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'adopted', 'dismissed', 'rejected')),
  reporter_openid TEXT NOT NULL,
  reviewer_note TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cb_corrections_parking_status ON public.corrections (parking_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cb_corrections_reporter ON public.corrections (reporter_openid, created_at DESC);

-- 3. 用户与积分会员表
CREATE TABLE IF NOT EXISTS public.users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  openid TEXT UNIQUE NOT NULL,
  nickname TEXT NOT NULL DEFAULT '微信车主',
  avatar_url TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  points INTEGER NOT NULL DEFAULT 0,
  total_points_earned INTEGER NOT NULL DEFAULT 0,
  membership_type TEXT NOT NULL DEFAULT 'none' CHECK (membership_type IN ('none', 'monthly', 'lifetime')),
  membership_expire_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. 用户收藏表
CREATE TABLE IF NOT EXISTS public.user_favorites (
  user_openid TEXT NOT NULL,
  parking_id UUID NOT NULL REFERENCES public.parking_lots(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_openid, parking_id)
);

-- 5. 独立多模态 AI 安全审核日志表
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  target_type TEXT NOT NULL CHECK (target_type IN ('parking', 'correction')),
  target_id UUID,
  submitter_openid TEXT NOT NULL,
  ai_result JSONB NOT NULL,
  action_taken TEXT NOT NULL CHECK (action_taken IN ('pass', 'blocked', 'error_blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cb_audit_submitter ON public.audit_logs (submitter_openid, created_at DESC);

-- 6. 积分明细流水表（发布核实 +2 积分 / 兑换月度免广告会员 -20 积分）
CREATE TABLE IF NOT EXISTS public.point_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_openid TEXT NOT NULL,
  delta INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('publish_verified', 'redeem_monthly')),
  ref_id UUID,
  remark TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cb_point_logs_user ON public.point_logs (user_openid, created_at DESC);

-- 7. 终身免广告会员订单表（¥9.9 = 990 分）
CREATE TABLE IF NOT EXISTS public.membership_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  out_trade_no TEXT UNIQUE NOT NULL,
  user_openid TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'lifetime',
  amount_fen INTEGER NOT NULL DEFAULT 990,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'closed')),
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 启用 RLS（公开只读可见车场，所有写操作统一经云函数 Secret Key 鉴权后执行）
ALTER TABLE public.parking_lots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.corrections ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.point_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "public_read_visible_parking_lots" ON public.parking_lots;
CREATE POLICY "public_read_visible_parking_lots"
  ON public.parking_lots FOR SELECT
  USING (status IN ('unverified', 'verified'));

-- 预置北京市（6条）与深圳市（6条）已核实种子停车场数据（幂等）
INSERT INTO public.parking_lots (
  id, name, city, district, address, lng, lat,
  fee_desc, hourly_price, daily_cap, monthly_price, estimated_spaces,
  has_charger, charger_types, policy_tags, description, images,
  status, reward_granted, creator_openid
)
VALUES
  (
    '10000000-0000-4000-8000-000000000001',
    '国贸商城北区地下充电停车场', '北京市', '朝阳区', '建国门外大街1号国贸商城北区B3层',
    116.4586, 39.9096,
    '前30分钟免费，之后10元/小时，消费满300元在服务台领券减免2小时；新能源充电免停2小时',
    10.00, 120.00, 1200.00, 680,
    TRUE, ARRAY['fast', 'super'], ARRAY['free_30m', 'charge_free_2h', 'consume_discount'],
    'B3层C区集中配有超充与快充桩，扫码充电订单满15分钟自动抵扣2小时停车费。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '10000000-0000-4000-8000-000000000002',
    '朝阳合生汇地下车库（充电免停）', '北京市', '朝阳区', '西大望路甲21号合生汇B3-B4层',
    116.4787, 39.8935,
    '前30分钟免费，每小时6元，消费满199元免停2小时；B4新能源专区充电免2小时',
    6.00, 60.00, 800.00, 1200,
    TRUE, ARRAY['fast', 'slow'], ARRAY['free_30m', 'charge_free_2h', 'consume_discount'],
    '建议从九龙山路口东门进地库，B4层东南角快充位周内中午较充足。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '10000000-0000-4000-8000-000000000003',
    '中关村欧美汇地面及地下停车场', '北京市', '海淀区', '丹棱街甲1号欧美汇购物中心',
    116.3137, 39.9803,
    '会员首小时免费，白天8元/小时，夜间21:00-次日7:00封顶15元',
    8.00, 80.00, 900.00, 320,
    TRUE, ARRAY['slow', 'fast'], ARRAY['free_1h', 'night_cap', 'consume_discount'],
    '夜间封顶非常划算，适合在海淀黄庄附近加班或过夜停放，限高2.1米。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '10000000-0000-4000-8000-000000000004',
    '望京SOHO T1/T2新能源超充站', '北京市', '朝阳区', '望京街10号望京SOHO地下B2层',
    116.4806, 39.9964,
    '前30分钟免费，6元/小时，48元封顶；充电订单满20元自动免2小时停车费',
    6.00, 48.00, 650.00, 550,
    TRUE, ARRAY['super', 'fast'], ARRAY['free_30m', 'charge_free_2h'],
    '地库信号较好，支持800V超充桩，充完记得扫码核销停车费。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '10000000-0000-4000-8000-000000000005',
    '西单大悦城周边平价公共立体车库', '北京市', '西城区', '西单北大街131号西侧辅路入口',
    116.3731, 39.9107,
    '前30分钟免费，5元/小时，24小时封顶40元，周边少有的平价月卡',
    5.00, 40.00, 480.00, 180,
    FALSE, '{}', ARRAY['free_30m', 'night_cap'],
    '比核心商圈商场车库便宜一半，机械立体车位限宽1.9米。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '10000000-0000-4000-8000-000000000006',
    '亦庄龙湖天街露天及地库充电场', '北京市', '大兴区', '科创六街与经海路交叉口东南角',
    116.5649, 39.7848,
    '注册会员前1小时免费，之后4元/小时，全天封顶28元；充电期间免收停车费',
    4.00, 28.00, 360.00, 950,
    TRUE, ARRAY['fast', 'slow', 'super'], ARRAY['free_1h', 'charge_free_all', 'consume_discount'],
    '车位极为宽敞，绑定车牌可自动享消费减免，慢充适合通勤整天停放。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000001',
    '深圳湾万象城地下超充停车场', '深圳市', '南山区', '科苑南路2888号深圳湾万象城B2层',
    113.9499, 22.5177,
    '前30分钟免费，首小时10元，之后5元/小时，封顶60元；超充/快充免停2小时',
    10.00, 60.00, 1000.00, 820,
    TRUE, ARRAY['super', 'fast'], ARRAY['free_30m', 'charge_free_2h', 'consume_discount'],
    'B2层F区设有多座液冷超充桩，充电完成后在充电站页面一键申领2小时减免券。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000002',
    '南山海岸城购物中心地下停车场', '深圳市', '南山区', '文心五路33号海岸城广场B2层',
    113.9362, 22.5168,
    '微信注册会员前1小时免费，之后5元/小时，消费满200元减免2小时；充电免停2小时',
    5.00, 45.00, 600.00, 1100,
    TRUE, ARRAY['fast', 'slow'], ARRAY['free_1h', 'charge_free_2h', 'consume_discount'],
    '工作日下班后车位宽松，南山逛街吃晚饭首选。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000003',
    '高新园科技生态园快充示范停车场', '深圳市', '南山区', '沙河西路与白石路交汇处深圳湾科技生态园7栋地库',
    113.9547, 22.5315,
    '前30分钟免费，5元/小时，夜间20:00后封顶10元，月卡仅450元；快充免停2小时',
    5.00, 35.00, 450.00, 1500,
    TRUE, ARRAY['fast', 'super'], ARRAY['free_30m', 'charge_free_2h', 'night_cap'],
    '科技园片区性价比最高的大车库之一，快充桩数量多不用排队。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000004',
    '福田卓悦中心 One Avenue 地库', '深圳市', '福田区', '福华一路348号卓悦中心B3层',
    114.0663, 22.5356,
    '前30分钟免费，首小时10元，次小时起5元/小时；场内消费任意金额免2小时，慢充全免',
    10.00, 60.00, 880.00, 1300,
    TRUE, ARRAY['slow', 'fast'], ARRAY['free_30m', 'charge_free_all', 'consume_discount'],
    'B3东区慢充位插入枪即计入充电免停时段，适合周末在福田CBD逛街半天。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000005',
    '宝安大仟里平价充电停车场', '深圳市', '宝安区', '海城路3号宝安大仟里购物中心B2层',
    113.8645, 22.5707,
    '工作日全天免费停3小时，周末前1小时免费，超充/快充免停2小时，月卡400元',
    4.00, 30.00, 400.00, 1400,
    TRUE, ARRAY['fast', 'slow', 'super'], ARRAY['free_1h', 'charge_free_2h', 'consume_discount'],
    '西乡坪洲片区最省钱停车场，工作日3小时免费非常友好。', '{}',
    'verified', TRUE, 'seed_admin'
  ),
  (
    '20000000-0000-4000-8000-000000000006',
    '龙岗大运中心文体公园公益停车场', '深圳市', '龙岗区', '龙翔大道3001号大运中心南广场地面停车场',
    114.2156, 22.6952,
    '非大型演出赛事日全天免费停车！带慢充和快充公共充电桩',
    0.00, 0.00, NULL, 700,
    TRUE, ARRAY['fast', 'slow'], ARRAY['all_free', 'charge_free_all'],
    '平时散步健身全天免费停，演唱会及体育赛事日会临时封闭。', '{}',
    'verified', TRUE, 'seed_admin'
  )
ON CONFLICT (id) DO NOTHING;
