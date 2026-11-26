# 「省钱停 / 充电免停」微信小程序完整实施计划（Supabase + 独立多模态 AI 审核版）

> **对应设计文档**：[2026-11-24-parking-miniprogram-design.md](../specs/2026-11-24-parking-miniprogram-design.md)

## 全局约束与核心原则
1. **坚决不使用腾讯/微信自身安全审核**：严禁调用 `msgSecCheck`、`mediaCheckAsync`、`security.` 或腾讯云内容安全；微信服务端仅用于登录鉴权 `code2Session`。
2. **独立多模态 AI 同步前置审核（Fail-Closed）**：前端压缩图片上传至私有临时桶 `parking-images-tmp`，Edge Function 并行审核文本与图片（检测涉黄、涉毒、涉政、暴恐及黑产引流），全部通过才转存至公开桶 `parking-images` 并入库；拦截或 AI 异常一律 Fail-Closed 并清理临时文件。
3. **文字自然语言筛选与降级**：第一版采用文字输入描述筛选，LLM 解析超时或非法 JSON 时无缝降级至本地规则提取器。
4. **纯自有数据 + 腾讯位置服务**：仅使用腾讯位置服务 WebService API 做逆地理编码与地标转坐标，不拉取第三方 POI 底库；全链路统一 GCJ-02 坐标系，定位兼容 `wx.getLocation` 自动降级 `wx.getFuzzyLocation`。
5. **Node v26 + Deno 双向兼容**：`supabase/functions/_shared/*.ts` 仅使用标准 Web API 与带 `.ts` 后缀的相对导入，禁用 TS `enum`、`namespace` 与构造函数参数属性，类型导入统一 `import type`。

## 分阶段实施清单
- **阶段 1**：项目脚手架、Git 初始化、Supabase 3 个 Migration（Schema / PostGIS RPC / Storage Buckets）、`seed.sql`、SQL 结构单元测试。
- **阶段 2**：后端 `_shared/` 核心模块（`constants`, `cors`, `jwt`, `validators`, `lbs`, `nlp`, `moderation`, `supabase-client`）及全套 TDD 单元测试。
- **阶段 3**：9 个 Supabase Edge Functions（`auth-wechat`, `create-upload-url`, `lbs-proxy`, `parse-query-nlp`, `search-parking`, `submit-parking`, `submit-correction`, `user-data`, `admin-review`）。
- **阶段 4**：原生微信小程序前端（配置与工具层、`parking-card` & `filter-bar` 组件、6 个完整页面及内置可交互 Mock 模式）。
- **阶段 5**：小程序单元测试、静态安全合规扫描、`README.md` 运维与导入指南、全量测试与语法检查、提交 Git。
