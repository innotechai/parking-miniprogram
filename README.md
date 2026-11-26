# 省钱停 / 充电免停 微信小程序

面向车主（尤其是新能源车主）的**省钱停车与充电免停查询小程序**，基于 **原生微信小程序 + Supabase（PostgreSQL/PostGIS + Storage + Edge Functions）+ 腾讯位置服务 + 独立多模态 AI 大模型** 构建。

> **核心原则**：
> 1. 坚决不使用腾讯/微信自带安全审核接口（`msgSecCheck` / `mediaCheckAsync`），内容安全合规（涉黄、涉毒、涉政等）全部通过**外部独立多模态 AI 模型同步前置审核**（Fail-Closed）。
> 2. 第一版内置可交互 Mock 演示模式：下载后导入微信开发者工具即可直接体验列表/地图找车位、自然语言文字筛选、发布防重、纠错与管理员审核全流程。

---

## 目录结构

```text
parking-miniprogram/
├── docs/superpowers/
│   ├── specs/2026-11-24-parking-miniprogram-design.md   # 完整产品与技术设计文档
│   └── plans/2026-11-26-parking-miniprogram.md          # 工程实施计划
├── supabase/
│   ├── config.toml                                      # Edge Functions 配置
│   ├── migrations/                                      # PostgreSQL + PostGIS + Storage 迁移脚本
│   ├── seed.sql                                         # 北京、深圳 12 条首批种子车场数据
│   └── functions/                                       # 9 个独立 Edge Functions 与共享模块
├── miniprogram/                                         # 原生微信小程序代码
│   ├── components/                                      # parking-card / filter-bar 组件
│   ├── pages/                                           # 首页 / 详情 / 发布 / 纠错 / 我的 / 管理员审核台
│   └── utils/                                           # 请求、定位降级、图片上传、Mock 数据
└── tests/                                               # Node 原生单元测试与合规静态扫描
```

---

## 1. 本地体验与测试（零配置开箱即用）

### 1.1 运行自动化单元测试与静态红线扫描
要求 Node.js `>= 22.18`（推荐 `24+` / `26+`）：

```bash
npm test
```

### 1.2 在微信开发者工具中立即体验（Mock 演示模式）
1. 打开**微信开发者工具**，选择「导入项目」，目录指向本项目下的 `miniprogram/`。
2. `miniprogram/utils/config.js` 在未填写真实 `SUPABASE_URL` 时会自动开启 `USE_MOCK_DATA = true`：
   - 首页默认展示北京市（可左上角切换至深圳市）6 个种子车场；
   - 支持**列表 / 地图双视图**切换、政策标签/充电桩多选、**自然语言文字筛选**（如输入“万象城附近有快充、充电免停2小时、月卡不超过500的”）；
   - 发布页测试含敏感词（如“涉黄”“赌博”）会触发模拟 AI 拦截；
   - 在「我的」页面点击**体验管理员**，即可进入「管理员审核台」核实车场或采纳纠错。

---

## 2. 线上环境部署（Supabase + 外部多模态 AI）

### 2.1 创建 Supabase 项目并执行数据库迁移
1. 在 Supabase 控制台创建新项目（建议选择新加坡或东京节点）。
2. 在 SQL Editor 中依次执行以下脚本：
   - `supabase/migrations/20261126000001_init_schema.sql`
   - `supabase/migrations/20261126000002_rpc_functions.sql`
   - `supabase/migrations/20261126000003_storage_buckets.sql`
   - `supabase/seed.sql`（导入北京/深圳 12 条种子数据）
   - 或使用 Supabase CLI：`supabase db push`

### 2.2 配置 Edge Functions 环境变量（Secrets）
```bash
supabase secrets set \
  WECHAT_APPID="你的小程序AppID" \
  WECHAT_APPSECRET="你的小程序AppSecret" \
  APP_JWT_SECRET="至少32位随机安全字符串" \
  TENCENT_LBS_KEY="腾讯位置服务WebServiceKey" \
  AI_API_BASE_URL="https://dashscope.aliyuncs.com/compatible-mode/v1" \
  AI_API_KEY="你的多模态大模型API_KEY" \
  AI_TEXT_MODEL="qwen-turbo" \
  AI_VISION_MODEL="qwen-vl-plus"
```
> **说明**：任何支持 OpenAI 兼容协议与视觉理解（`image_url`）的模型均可使用（如通义千问 Qwen-VL / Qwen-Turbo、Gemini Flash 等）。

### 2.3 部署全部 9 个 Edge Functions
```bash
for fn in auth-wechat create-upload-url lbs-proxy parse-query-nlp search-parking submit-parking submit-correction user-data admin-review; do
  supabase functions deploy "$fn" --no-verify-jwt
done
```

### 2.4 绑定管理员账号
首次在小程序登录后，`users` 表会生成您的用户记录。在 Supabase Table Editor 中将对应用户的 `role` 改为 `admin`，重进「我的」页面即可看到「管理员审核台」入口。

### 2.5 配置小程序前端与微信公众平台
1. 修改 `miniprogram/utils/config.js` 中的 `SUPABASE_URL` 与 `SUPABASE_ANON_KEY`。
2. 修改 `miniprogram/project.config.json` 中的 `appid`。
3. 登录[微信公众平台](https://mp.weixin.qq.com/)：
   - **开发管理 → 服务器域名**：将 Supabase 项目域名加入 `request`、`uploadFile`、`downloadFile` 合法域名列表（如在国内使用自定义域名指向 Supabase，请先完成 ICP 备案）。
   - **接口设置**：申请开通 `wx.getLocation`（或 `wx.getFuzzyLocation`）及 `wx.chooseLocation` 隐私权限。
   - **主体验证**：带开放式 UGC 发布的小程序在正式提审时需使用**企业或个体户主体**资质。
