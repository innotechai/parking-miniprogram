# 「省钱停 / 充电免停」微信小程序产品与技术设计文档

> **文档状态**：待确认（v1.2 - Supabase + 独立多模态 AI 审核版）  
> **创建日期**：2026-11-24  
> **更新日期**：2026-11-26  
> **适用范围**：第一版（MVP）产品设计与技术架构规格说明

---

## 1. 产品意图与背景（Intent & Why）

驾车（尤其是新能源车主）前往陌生商圈、办公区或景点时，普遍面临两个痛点：
1. **停车贵、信息不透明**：传统地图软件只标注“有停车场”，很少展示真实收费细则、免费时长、消费减免或月卡价格，车主容易踩坑高价车场。
2. **新能源充电免停信息分散**：大量停车场提供“充电免停车费 2 小时”等政策，但需要翻找各个充电 App 或到现场看告示牌，无法按“充电桩类型 + 免停政策”一站式筛选。

本产品旨在打造一款**轻量、高实用性的省钱停车与充电免停查询小程序**：通过**运营种子数据 + 车主 UGC 共建 + 纠错机制**沉淀真实的停车收费与免停政策，并结合**自然语言文字筛选**与**地图/列表双视图**，让车主快速找到最划算的停车及充电地点。

---

## 2. 目标、非目标与反目标

### 2.1 第一版目标（Goals）
- **快速找便宜车位**：默认展示当前所在城市车场，支持**地图 / 列表**双视图切换，直观呈现距离、收费标准、免费政策标签、充电桩类型。
- **高效多维筛选**：支持一键勾选免费政策与充电桩标签，同时支持**文字自然语言描述需求**（如“找个万象城附近有快充、充电免停2小时、月卡500以内的”），自动解析为结构化筛选条件与地标坐标。
- **低门槛 UGC 共建闭环**：支持用户发布新停车场（完整字段 + 现场图 + 标签）及提交政策纠错。
- **即发即显 + 独立 AI 同步合规**：采用**先发后审**策略（人工运营后置核实，新内容打“待核实”标签立刻展示），提交时**坚决不使用腾讯/微信自身安全审核**，全部通过**外部独立多模态 AI 大模型同步前置审核**（文本 + 图片并行检测），严格拦截涉黄、涉毒、涉政等违规内容，全部通过后才入库展示。

### 2.2 第一版非目标（Non-goals）
- **不做语音输入筛选**：第一版用“文字输入描述”替代语音输入（预留后续迭代入口）。
- **不接入第三方地图 POI 同步**：第一版不拉取高德/腾讯地图全量 POI 底库，全部车场数据来源于自有数据库（运营种子录入 + 用户 UGC）。（仅使用腾讯位置服务做逆地理编码与搜索地标转坐标）
- **不使用腾讯/微信自带内容安全审核接口**：严禁调用微信 `msgSecCheck`、`mediaCheckAsync` 或腾讯云内容安全，内容合规完全由独立外部 AI 模型完成。
- **不做在线缴费/预约车位/充电启停**：仅提供信息查询与拉起地图导航，不涉及交易支付与充电桩物联网对接。
- **不做独立 Web 运营后台**：第一版运营核实、纠错处理和种子录入通过小程序内“管理员模式”及 Supabase Dashboard 完成。

### 2.3 反目标（Anti-goals）
- **绝不曝光违规或未审内容**：任何涉黄、涉毒、涉政、暴恐或恶意广告的文字与图片，必须在同步前置 AI 审核阶段直接拦截，绝不入库、绝不在前台展示（无异步审核曝光窗口期）。
- **避免误导车主**：未经运营核实的 UGC 信息必须有清晰视觉区分（`用户提供·待核实` 标签），不可与已核实车场混为一谈。
- **避免搜索不可用与合规漏网**：AI 文字筛选解析超时或失败时自动降级到本地关键词匹配；AI 合规审核服务故障时采取 **Fail-Closed（宁可提示稍后重试，绝不无审核直接放行）** 策略守住合规底线。

---

## 3. 技术方案对比与选型（Approaches）

在架构设计阶段，综合评估了多套方案，最终在“方案 A（原生小程序 + 轻量大模型）”的基础上，将后端底座确定为 **Supabase**，形成最终选型：

| 方案 | 架构概述 | 核心权衡 |
| :--- | :--- | :--- |
| **最终选定方案（方案 A · Supabase 版）** | **原生微信小程序 + Supabase（PostgreSQL/PostGIS + Storage + Edge Functions）+ 腾讯位置服务 + 轻量大模型** | 保留原生小程序最佳体验与低前端成本，同时借助 Supabase 免自建运维、原生 PostGIS 空间索引、开箱即用的 Dashboard 数据管理与导入能力，且不绑定微信云开发生态，未来扩展 Web 后台或跨端零迁移成本。 |
| 备选方案 A（原 CloudBase 版） | 原生微信小程序 + 微信云开发（CloudBase）+ 轻量大模型 | 无需配置微信合法域名、免调 access_token，但深度绑定微信云开发生态，空间查询与复杂后台数据管理不如 PostgreSQL/PostGIS 灵活。 |
| 备选方案 B | Uni-app + 自建独立服务器（Node/Python + PostGIS）+ 独立 Web 后台 | 架构最自由，但首期服务器采购、运维与 Web 后台开发周期过长。 |
| 备选方案 C | 原生小程序 + 微信云开发 + 纯关键词规则引擎（无 LLM） | 零 AI 接口费用，但口语化自然语言筛选与隐晦违规文本识别体验明显弱于大模型方案。 |

---

## 4. 系统整体架构与核心约束

### 4.1 系统架构图

```mermaid
flowchart TD
    subgraph MiniProgram["微信小程序端（原生 WXML/WXSS/JS）"]
        Home["首页（列表/地图双视图 + 文字筛选 + 标签）"]
        Detail["停车场详情页（导航 + 政策纠错）"]
        Publish["UGC 发布页（选点 + 100m防重 + 表单 + 图片）"]
        Profile["我的（发布/纠错/收藏 + 管理员模式）"]
    end

    subgraph Supabase["Supabase 后端平台"]
        EF_Auth["Edge Function: auth-wechat\n(换取 openid + 签发 JWT)"]
        EF_Search["Edge Function: search-parking & parse-query-nlp"]
        EF_LBS["Edge Function: lbs-proxy\n(逆地理编码 / 地标解析)"]
        EF_Submit["Edge Function: submit-parking & submit-correction\n(独立多模态 AI 同步合规审核 + 入库)"]
        EF_Admin["Edge Function: admin-review\n(待核实审核 / 纠错采纳)"]
        PG[("PostgreSQL + PostGIS\nparking_lots / corrections / users / audit_logs")]
        Storage[("Supabase Storage\n车场实拍图 / 纠错凭证图")]
    end

    subgraph External["外部能力接口"]
        WX_Auth["微信登录接口\ncode2Session (仅鉴权)"]
        Tencent_LBS["腾讯位置服务 WebService API\n逆地理编码 / 地标转坐标"]
        LLM["外部多模态大模型 API\n(文本筛选 + 文本/图片同步合规审核)"]
    end

    MiniProgram -->|JWT + HTTPS| EF_Auth --> WX_Auth
    Home --> EF_Search --> PG
    Home --> EF_LBS --> Tencent_LBS
    EF_Search --> LLM
    EF_Search --> Tencent_LBS
    Publish --> Storage
    Publish --> EF_Submit
    Detail --> EF_Submit
    EF_Submit --> LLM
    EF_Submit --> PG
    EF_Submit -->|拦截时清理临时图| Storage
    Profile --> EF_Admin --> PG
```

### 4.2 关键约束与前提
1. **小程序主体与定位权限（*需上线前确认*）**：
   - 开放式 UGC 发布在微信小程序提审阶段需要**企业/个体户主体**资质（个人主体不支持社区/信息发布类目）。
   - 调用定位（`wx.getLocation` / `wx.chooseLocation`）需在微信公众平台申请隐私接口权限并在 `app.json` 声明 `requiredPrivateInfos`。**兜底兼容**：若前期未获批精确定位 `wx.getLocation`，前端代码需平滑兼容 `wx.getFuzzyLocation`（模糊定位）或引导用户在地图上手动点选当前位置。
2. **微信合法域名与国内访问**：
   - 小程序端请求的 Supabase API/Edge Functions 域名与 Storage 域名，必须配置在微信公众平台「开发管理 → 服务器域名」的 `request`、`uploadFile`、`downloadFile` 合法域名列表中（要求 HTTPS，如使用自定义域名指向 Supabase 需确保完成 ICP 备案）。
3. **独立 AI 同步审核时延控制**：
   - 因文本与图片均采用外部多模态 AI 同步审核，前端上传图片前需调用 `wx.compressImage` 压缩（长边 ≤ 1080px），后端并行审核文本与多张图片，将单次提交等待时间控制在 3-5 秒内，并提供明确的“AI 安全审核中...”加载提示。
4. **冷启动空态兜底**：
   - 因采用纯自有数据（运营种子 + 用户 UGC），用户所在城市或周边 5km 内初期可能暂无数据，必须提供友好的空态提示与“成为本区域第一位分享者”快速发布引导，同时支持切换查看其他已开通城市。

---

## 5. 功能模块与页面设计

### 5.1 首页（找车位主入口）
- **顶部栏**：
  - 左侧：**当前城市选择器**（首次打开获取经纬度后，经 `lbs-proxy` 调腾讯位置服务逆地理编码解析出标准城市名；拒绝定位时默认回落预设城市如“北京市”并允许手动切换，*设计默认决策*）。
  - 右侧：**自然语言文字搜索框**，占位提示如 `试试输入：万象城附近有快充、充电免停2小时`。输入回车后触发 `parse-query-nlp`，在搜索框下方渲染可单独关闭的“已解析条件胶囊”（如 `[📍万象城附近 ×] [⚡快充 ×] [🏷充电免停2h ×]`）。
- **快捷筛选栏（横向滚动胶囊）**：
  - 政策标签：`半小时免费`、`1小时免费`、`充电免停2小时`、`充电全免`、`消费减免`、`夜间封顶优惠`、`免费停车`。
  - 充电桩筛选：`有充电桩`、`快充`、`慢充`、`超充`。
  - 排序方式：`距离最近`（默认）、`时价最低`、`月卡最低`。
- **视图切换**：右下角悬浮按钮一键切换 **列表视图** 与 **地图视图**。
  - **列表视图**：卡片展示车场名称、核实状态徽章（`已核实` / `待核实`）、直线距离、政策标签（最多高亮 3 个）、充电桩类型图标、核心价格摘要（如 `¥5/时 · 封顶¥40 · 月卡¥450`）、首张实拍缩略图（无图时显示默认占位图）。
  - **地图视图**：使用原生 `<map>` 组件。Marker 气泡直接显示简短价格或免费标签（如 `⚡充电免2h` 或 `¥5/时`）；点击 Marker 在地图底部弹出简洁预览卡片，点击进入详情页。右上角提供“回到当前定位”按钮。

### 5.2 停车场详情页
- **顶部轮播图**：展示用户或运营上传的车场实拍图（均已通过 AI 同步安全审核；无图时显示默认占位图）。
- **核心信息区**：
  - 停车场名称 + 状态标签（`已核实` / `用户提供·待核实`；若 `pending_correction_count > 0` 温和提示 `有车主反馈政策可能变动，核实中`）。
  - 详细地址 + 距离 + **一键导航**（调用 `wx.openLocation` 拉起微信内置地图导航）。
  - 全部政策标签展示。
- **收费与车位详情卡片**：
  - 临停收费标准（参考时价 + 24小时封顶价 + 完整文字说明）。
  - 月卡价格（具体金额或“暂无/未知”）。
  - 预估总车位数。
- **充电桩信息卡片**：
  - 是否有充电桩（有 / 无）；若有，展示充电桩类型标签（`慢充` / `快充` / `超充` 多选）。
- **车场简介**：入口指引、限高、消费减免兑换方式等补充说明。
- **底部操作栏**：`收藏`、`政策有误？去纠错`、`导航前往`（主按钮）。

### 5.3 UGC 发布停车场页
- **选点与防重（*设计默认决策*）**：
  - 用户点击“选择位置”调用 `wx.chooseLocation` 选点，后端通过 `lbs-proxy` 调腾讯位置服务逆地理编码自动填充标准 `city`、`district` 与详细地址。
  - 选点完成后自动查询周边 **100 米内**已存在的有效车场；若查到结果，弹窗列出附近车场并提示“附近已有相似停车场，是否是同一个？”，提供 **`去纠错/补充`** 与 **`不是同一个，继续发布`** 两个选项，避免重复建档。
- **表单字段**：
  - **必填**：停车场名称（2-40字）、地图选点位置、临停收费标准文字说明、是否有充电桩（选“有”后必选至少一种类型：`快充` / `慢充` / `超充`）。
  - **选填**：参考时价（元/小时）、24h封顶价（元）、月卡价格（元/月）、预估停车位数、免费/优惠政策标签（多选预设 + 简短自定义）、停车场简介（最多300字）、实拍图片（最多6张，直传 Supabase Storage 后将路径随表单提交）。
- **提交与反馈**：
  - 提交后由 Edge Function 并行执行 **独立多模态 AI 同步安全与合规审核**（文本 + 全部上传图片）：
    - **全部通过**：立刻写入 `parking_lots`（状态为 `unverified`，若提交者为管理员则直接 `verified`），文字与图片同步在前台展示。提示“发布成功！已展示并标记为待核实，感谢分享”。
    - **任一拦截**：拒绝入库，立即从 Supabase Storage 清理已上传的临时图片，提示“您提交的文字或图片包含不符合规范的内容，请修改后重试”。
    - **审核服务异常/超时**：按 Fail-Closed 策略拒绝入库，提示“安全审核服务繁忙，请稍后重试”。

### 5.4 政策纠错页
- **表单字段**：纠错类型多选（`收费标准变更`、`免费/减免政策有误`、`充电桩信息有误`、`月卡/车位信息有误`、`车场已关闭/不存在`、`其他`）、纠错说明（必填 10-300 字）、凭证图片（选填最多 3 张）。
- **提交与流转**：
  - 同样执行 **独立多模态 AI 同步文本 + 图片安全审核**，全部通过后写入 `corrections`（`status = 'pending'`），对应 `parking_lots.pending_correction_count + 1`。不自动覆盖主车场信息，待管理员核实采纳后更新主表。

### 5.5 个人中心与轻量管理员模式
- **普通用户**：微信静默登录（`wx.login` → `auth-wechat` 获取 JWT），查看“我的发布”（含待核实/已核实/已下架状态）、“我的纠错”（含待处理/已采纳/已忽略）、“我的收藏”。
- **管理员模式**（仅 `users.role = 'admin'` 可见入口）：
  - **待核实车场队列**：按 `created_at ASC` 排序，支持编辑修正字段后一键“核实通过（`verified`）”或“下架（`rejected`）”。
  - **纠错工单队列**：对比原车场信息与纠错说明/凭证图，支持“采纳并同步更新车场”或“忽略”。
  - **种子数据导入**：单条可直接用管理员账号通过发布页录入（直接 `verified`）；批量种子数据可直接通过 Supabase Dashboard 的 CSV/SQL 导入功能批量写入 `parking_lots`。

---

## 6. 核心机制与数据模型设计（PostgreSQL + PostGIS）

### 6.1 数据库表设计

#### 1) `parking_lots`（停车场主表）
```sql
-- 需提前启用 PostGIS 扩展: CREATE EXTENSION IF NOT EXISTS postgis;
CREATE TABLE parking_lots (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  city TEXT NOT NULL,                        -- 标准城市名，如 "深圳市"
  district TEXT,                             -- 标准区县名，如 "南山区"
  address TEXT NOT NULL,
  location GEOGRAPHY(POINT, 4326) NOT NULL,  -- PostGIS 经纬度点（WGS84/GCJ02 统一约定，见下）
  fee_desc TEXT NOT NULL,
  hourly_price NUMERIC(8,2),                 -- 参考每小时价格（元）
  daily_cap NUMERIC(8,2),                    -- 24小时封顶价（元）
  monthly_price NUMERIC(8,2),                -- 月卡价格（元/月）
  estimated_spaces INTEGER,                  -- 预估停车位数
  has_charger BOOLEAN NOT NULL DEFAULT FALSE,
  charger_types TEXT[] NOT NULL DEFAULT '{}',-- 枚举: 'fast', 'slow', 'super'
  policy_tags TEXT[] NOT NULL DEFAULT '{}',  -- 枚举: 'free_30m', 'charge_free_2h', 'consume_discount' 等
  description TEXT,
  images TEXT[] NOT NULL DEFAULT '{}',       -- 通过 AI 同步审核后的图片公开 URL 列表
  status TEXT NOT NULL DEFAULT 'unverified', -- 'unverified' | 'verified' | 'rejected'
  pending_correction_count INTEGER NOT NULL DEFAULT 0,
  creator_openid TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 核心索引
CREATE INDEX idx_parking_lots_location ON parking_lots USING GIST (location);
CREATE INDEX idx_parking_lots_city_status ON parking_lots (city, status, updated_at DESC);
CREATE INDEX idx_parking_lots_policy_tags ON parking_lots USING GIN (policy_tags);
CREATE INDEX idx_parking_lots_charger_types ON parking_lots USING GIN (charger_types);
```
> **坐标系约定（*设计默认决策*）**：微信小程序 `<map>`、`wx.getLocation(type='gcj02')`、`wx.chooseLocation` 和腾讯位置服务均默认使用 **GCJ-02（火星坐标系）**，全链路统一存储和使用 GCJ-02 经纬度，避免坐标偏移转换误差。

#### 2) `corrections`（政策纠错表）
- `id (UUID)`、`parking_id (UUID FK)`、`parking_name (TEXT)`、`types (TEXT[])`、`content (TEXT)`、`images (TEXT[])`、`status ('pending'|'adopted'|'dismissed'|'rejected')`、`reporter_openid (TEXT)`、`reviewer_note (TEXT)`、`created_at (TIMESTAMPTZ)`。

#### 3) `users`（用户与角色表）
- `id (UUID)`、`openid (TEXT UNIQUE)`、`nickname (TEXT)`、`role ('user'|'admin')`、`created_at (TIMESTAMPTZ)`。

#### 4) `user_favorites`（收藏关联表）
- `user_openid (TEXT)`、`parking_id (UUID FK)`、`created_at (TIMESTAMPTZ)`，联合主键 `(user_openid, parking_id)`。

#### 5) `audit_logs`（独立 AI 内容安全审核日志表）
- `id (UUID)`、`target_type ('parking'|'correction')`、`target_id (UUID，拦截时可为空)`、`submitter_openid (TEXT)`、`ai_result (JSONB，记录文本及每张图的审核结论与原因)`、`action_taken ('pass'|'blocked'|'error_blocked')`、`created_at (TIMESTAMPTZ)`。

### 6.2 自然语言文字筛选机制（`parse-query-nlp` + `search-parking`）
1. **输入**：用户的自然语言描述（如 `"万象城附近有快充、充电免停2小时、月卡不超过500的"`）及当前城市。
2. **LLM 结构化解析**：Edge Function 调用高性价比大模型（开启 JSON Output，超时 5 秒），强制输出：
   ```json
   {
     "location_landmark": "万象城",
     "keyword": null,
     "policy_tags": ["charge_free_2h"],
     "has_charger": true,
     "charger_types": ["fast"],
     "max_hourly_price": null,
     "max_monthly_price": 500,
     "sort_by": "distance"
   }
   ```
3. **地标坐标解析**：若 `location_landmark` 非空，自动调用腾讯位置服务地标解析（限定当前城市）将其转为中心坐标 `(lng, lat)`，再调用 PostGIS RPC 按该地标周边半径（默认 3km，无结果自动扩至 10km）检索排序；若解析失败，则降级为按车场名称/地址模糊匹配。
4. **LLM 失败降级**：大模型超时、报错或返回非法 JSON 时，自动回退到本地关键词规则提取器，确保搜索始终可用。

### 6.3 独立多模态 AI 同步内容安全与合规审核机制
**原则：坚决不使用腾讯/微信自带的任何内容安全接口，全部由独立外部多模态 AI 大模型同步前置审核。**

针对**停车场发布**与**政策纠错**：
1. **图片预上传至临时目录**：前端压缩图片（长边 ≤ 1080px）后上传至 Supabase Storage 的私有临时目录（`tmp/{openid}/...`），拿到 `storage_path` 后随表单文字一并提交给 Edge Function。
2. **同步并行多模态 AI 审核**：
   - Edge Function 生成临时签名 URL（短效 60 秒）供视觉模型读取，并行发起：
     - **文本合规审核**：拼接名称、地址、收费说明、自定义标签、简介/纠错内容，要求模型严格检测涉黄低俗、涉毒违禁、涉政敏感、暴恐违法、恶意辱骂、黑产引流广告及无意义乱码，输出 JSON `{ "pass": boolean, "category": string, "reason": string }`。
     - **图片合规审核**：对每张上传图片调用多模态视觉模型（VLM），检测涉黄裸露、涉毒物品、涉政敏感标志/人物、血腥暴恐、违禁标语及非法引流二维码，输出 JSON `{ "pass": boolean, "category": string, "reason": string }`。
3. **判定与清理规则（*设计默认决策*）**：
   - **全部 `pass: true`**：将临时目录图片移至公开目录（`public/...`），写入主表（`status = 'unverified'`，前台立即展示文字与图片），记录审核日志。
   - **任意一项 `pass: false`**：立即删除临时目录图片，拒绝入库，记录 `audit_logs`，向用户返回友好拦截提示。
   - **AI 接口超时或 5xx 故障（Fail-Closed）**：不放行入库，删除临时图片，返回“安全审核服务繁忙，请稍后重试”，确保零未审内容进入前台。
4. **防刷频控（*设计默认决策*）**：单用户每小时最多发布 5 条新停车场、10 条纠错，在 Edge Function 中查询数据库近期提交数拦截超限请求。

---

## 7. 默认设计决策汇总与留给实现者的空间

### 7.1 本次代为做出的默认决策（请审阅确认）
1. **图片安全隔离与同步审核**：上传图片先入私有临时目录，经外部多模态 AI 同步审核全部通过后再移入公开目录并入库展示；拦截或异常时立即清理临时文件，既零曝光窗口又无需维护异步回调。
2. **AI 审核故障 Fail-Closed**：外部多模态审核服务超时或异常时拒绝放行并提示稍后重试，严守涉黄/涉毒/涉政零漏网底线。
3. **发布选点 100 米防重**：地图选点后自动检索 100 米内已有车场并弹窗提示，引导用户优先去纠错而非重复建档。
4. **未授权定位与坐标系统一**：拒绝定位时回落预设默认城市；全链路统一采用 GCJ-02 坐标系。
5. **纠错提示与防刷频控**：车场有待处理纠错时不直接改写主数据，仅在详情页温和提示“政策核实中”；限制单用户每小时发布/纠错频次。

### 7.2 留给实现者（Builder）自行决定的部分
- **UI 视觉风格与组件库**：可自由选用原生组件或轻量微信生态组件库（如 TDesign Miniprogram / Vant Weapp），保持清晰的价格与标签信息层级即可。
- **外部多模态大模型具体供应商**：任意支持 OpenAI 兼容协议、JSON 输出且具备视觉理解能力的高性价比低延迟模型（如 Qwen-VL / Qwen-Turbo、Gemini Flash、DeepSeek 等，**排除腾讯系安全接口**），密钥通过 Supabase Secrets 环境变量注入。
- **Supabase RLS 策略与 RPC 函数细节**：由实现者按最小权限原则编写（公开读仅限 `status IN ('unverified', 'verified')`，写操作统一经 Edge Functions 校验后使用 Service Role 执行）。
- **小程序隐私协议文案、合法域名配置及提审 checklist**：按微信最新规范补齐。
