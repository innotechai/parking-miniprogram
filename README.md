# 停优惠 微信小程序（腾讯云 CloudBase PostgreSQL 版）

面向车主（尤其是新能源车主）的**省钱停车与充电免停查询小程序**，基于 **原生微信小程序 + 腾讯云 CloudBase PostgreSQL（`glad-toad` 环境 + HTTP 云函数）+ 腾讯位置服务 + 外部独立多模态 AI 大模型** 构建。

> **核心原则**：
> 1. **坚决不使用腾讯/微信自带安全审核接口**（零 `msgSecCheck`、零 `mediaCheckAsync`、零 `openapi.security`），内容合规全部通过外部独立多模态 AI 同步前置审核（Fail-Closed）。
> 2. **完整商业激励闭环**：发布车场核实通过奖励 **2 积分**（防重），**20 积分**兑换 **1 个月免广告会员**（自动顺延），支持 **¥9.9** 开通终身免广告会员。

---

## 腾讯云 CloudBase（`glad-toad`）3 步上线部署指南

### 第 1 步：初始化 PostgreSQL 数据库与 12 条种子数据
1. 打开你的 CloudBase 控制台（`glad-toad`）→ 左侧 **「PostgreSQL → SQL 编辑器」**。
2. 复制 [cloudbase/init-postgres.sql](cloudbase/init-postgres.sql) 的全部内容，粘贴并点击 **「运行」**。
   - 自动创建 7 张核心表（`parking_lots`、`corrections`、`users`、`user_favorites`、`audit_logs`、`point_logs`、`membership_orders`）、索引、RLS 策略及北京市 6 条 + 深圳市 6 条种子停车场数据。

### 第 2 步：部署 `parking-http` HTTP 云函数并配置环境变量
1. 在项目根目录执行一键打包（或直接压缩 `cloudbase/functions/parking-http` 目录为 zip，零外部依赖）：
   ```bash
   cd /Users/hul/Projects/parking-miniprogram/cloudbase/functions/parking-http && zip -r ../../parking-http.zip .
   ```
2. 在 CloudBase 控制台左侧 **「云函数 / 托管」** → 新建云函数 `parking-http`（运行环境选 **Node.js 18**，超时设为 **20 秒**），上传 `parking-http.zip`。
3. 在云函数配置中添加环境变量：
   - `CLOUDBASE_REST_URL`：你的 PostgreSQL PostgREST 地址（在控制台「身份认证 / API」查看，形如 `https://glad-toad-d4qi6wgsq3c47543b.api.tcloudbasegateway.com/rest/v1`）
   - `CLOUDBASE_API_KEY`：CloudBase Secret Key（用于云函数服务端读写 PostgreSQL）
   - `WECHAT_APPID`：`wx7af40a8cd07c8fa9`
   - `WECHAT_APPSECRET`：你的小程序 AppSecret（仅用于 `code2Session` 微信登录）
   - `APP_JWT_SECRET`：任意 32 位以上随机字符串
   - `TENCENT_LBS_KEY`：腾讯位置服务 WebService API Key
   - `AI_API_BASE_URL` / `AI_API_KEY` / `AI_TEXT_MODEL` / `AI_VISION_MODEL`：外部多模态大模型配置
4. 在左侧 **「HTTP 网关」** 为 `parking-http` 绑定路径 `/parking-api`，复制完整 HTTPS 触发地址。

### 第 3 步：核对前端网关地址并编译运行
1. 打开 [miniprogram/utils/config.js](miniprogram/utils/config.js)，将第 4 行的 `API_BASE_URL` 核对为第 2 步复制的实际 HTTP 网关地址。
2. 在微信公众平台「开发管理 → 服务器域名」将该网关域名加入 `request` 合法域名（本地调试可在微信开发者工具勾选「不校验合法域名」直接联调）。

---

## 本地自动化测试

```bash
npm test
```
