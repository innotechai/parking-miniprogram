# 省钱停 / 充电免停 微信小程序（微信云开发版）

面向车主（尤其是新能源车主）的**省钱停车与充电免停查询小程序**，基于 **原生微信小程序 + 微信云开发（CloudBase 云数据库 / 云存储 / 统一云函数 `parking-api`）+ 腾讯位置服务 + 外部独立多模态 AI 大模型** 构建。

> **核心安全与架构原则**：
> 1. **坚决不使用腾讯/微信自带安全审核接口**（零 `msgSecCheck`、零 `mediaCheckAsync`、零 `openapi.security`），内容合规（涉黄、涉毒、涉政、暴恐、黑产引流）全部由**外部独立多模态 AI 模型同步前置审核**，异常时严格 `Fail-Closed` 并立即物理删除临时图片。
> 2. **零域名备案、极简部署**：采用微信云开发单聚合云函数 `parking-api`，无需配置微信 HTTPS 合法域名，无需维护 `code2Session` 与 JWT 鉴权，右键一次即可完成全量后端部署。
> 3. **内置 Mock 演示模式**：未填写云环境 ID 时自动开启本地演示数据，导入微信开发者工具即可直接交互体验全流程。

---

## 目录结构

```text
parking-miniprogram/
├── project.config.json                    # 微信开发者工具根目录配置（同时挂载 miniprogram + cloudfunctions）
├── cloudfunctions/
│   └── parking-api/                       # 微信云开发统一后端云函数（支持一键初始化表与种子数据）
│       ├── index.js                       # 云函数入口
│       ├── router.js                      # 全部 9 个业务路由（init-seed / auth-wechat / search-parking / submit-parking 等）
│       ├── config.json                    # 空 openapi 权限（不申请微信内容安全接口）
│       └── shared/                        # 校验、距离计算、腾讯LBS、自然语言解析、独立多模态AI审核、种子数据
├── miniprogram/                           # 原生微信小程序前端代码
│   ├── components/                        # parking-card / filter-bar 组件
│   ├── pages/                             # 首页 / 详情 / 发布 / 纠错 / 我的 / 管理员审核台
│   └── utils/                             # 微信云函数调用、定位、云存储上传、Mock 演示数据
├── supabase/                              # （历史保留）原 Supabase 版本迁移脚本与 Edge Functions
└── tests/                                 # Node 原生全量单元测试与安全红线静态扫描
```

---

## 1. 微信云开发 4 步极速部署上线

### 第 1 步：用微信开发者工具导入项目根目录
1. 打开 **微信开发者工具**，选择「导入项目」，目录选择本项目**根目录** `/Users/hul/Projects/parking-miniprogram`（注意不是 `miniprogram/` 子目录，导入根目录才能同时识别 `cloudfunctions/`）。
2. 填入你的真实小程序 `AppID`。

### 第 2 步：开通云开发并填写云环境 ID
1. 点击开发者工具顶部「云开发」按钮开通云开发环境，复制你的 **环境 ID**（如 `cloud1-xxxxxxxx`）。
2. 打开 [miniprogram/utils/config.js](miniprogram/utils/config.js)，将 `CLOUD_ENV_ID` 替换为你的真实云环境 ID：
   ```js
   const CLOUD_ENV_ID = "cloud1-xxxxxxxx";
   ```
   保存后小程序会自动从本地 Mock 模式切换为真实微信云开发模式。

### 第 3 步：上传部署 `parking-api` 云函数并配置环境变量
1. 在左侧文件树右键 `cloudfunctions/parking-api`，选择 **「上传并部署：云端安装依赖」**（云函数运行环境建议选择 **Node.js 18.15**，超时时间建议调大至 **20 秒** 以适配多模态 AI 同步审核）。
2. 打开「云开发控制台 → 云函数 → `parking-api` → 版本与配置 → 环境变量」，配置以下 5 个变量：
   - `TENCENT_LBS_KEY`：腾讯位置服务 WebService API Key（用于定位转城市及地标转坐标）
   - `AI_API_BASE_URL`：外部多模态大模型 OpenAI 兼容接口地址（如 `https://dashscope.aliyuncs.com/compatible-mode/v1`）
   - `AI_API_KEY`：外部大模型 API Key
   - `AI_TEXT_MODEL`：文本模型名（如 `qwen-turbo`）
   - `AI_VISION_MODEL`：视觉模型名（如 `qwen-vl-plus`）
   - `WX_PAY_SUB_MCH_ID`：（选填）微信支付特约/云支付商户号，配置后自动启用 **¥9.9 终身免广告会员** 微信支付下单与自动回调发货（流量主广告位 ID 在 `miniprogram/utils/config.js` 的 `AD_UNIT_ID_HOME` / `AD_UNIT_ID_DETAIL` 中配置，会员自动免广告）

### 第 4 步：一键初始化数据库集合与 12 条种子数据
在「云开发控制台 → 云函数 → `parking-api` → 云端测试」中，输入以下测试参数点击「运行测试」：
```json
{
  "action": "init-seed"
}
```
云函数会自动创建 `parking_lots`、`corrections`、`users`、`user_favorites`、`audit_logs` 5 个集合，并幂等导入北京市（6 条）与深圳市（6 条）共 12 条已核实种子停车场数据。

### 设置管理员账号
在小程序中进入「我的」页面完成首次静默登录后，在云开发控制台数据库 `users` 集合中找到你的记录，将 `role` 字段从 `"user"` 改为 `"admin"`，重新进入「我的」即可看到「管理员审核台」入口。

---

## 2. 运行本地自动化测试与合规红线扫描

要求 Node.js `>= 22.18`：

```bash
npm test
```

测试套件包含：
- 微信云开发 `parking-api` 完整内存集成测试（`init-seed`、多维检索、100m 查重、独立多模态 AI 审核合规放行/违规删图/Fail-Closed 删图、纠错与管理员审核权限校验）；
- 小程序配置与格式化单测；
- 全仓库静态红线扫描（验证 `cloudfunctions/`、`miniprogram/`、`supabase/` 零调用任何腾讯/微信自带安全审核接口）。
