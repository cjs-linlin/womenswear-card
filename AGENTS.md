# 项目专属规则

## 通用研发规则

执行本项目的研发任务前，先读取并遵循工作空间通用研发规则 `E:\AI-Workspace\AGENTS.md`。

## 项目约定

- 项目定位：本地独立的多图参考 AI 生图工作台，面向固定几类日常出图需求；核心能力为「点选预设新增出图 + 复用历史成图作为参考图参数 + 常驻资产库（模特等）」。
- 项目边界：全新独立项目；不复用、不改动 `Projects/画布演示工作台`（不做 Codex 寄生插件或无限画布），也不改动 `Projects/草稿箱` 及其他已有项目。
- 开发与设计约定：技术方案与任务状态以 `docs/development-plan.md` 为准（当前 P1–P4 / T01–T11 已完成）；需求与交互基线为 `design/prototype.html`（需求 v1 / 原型 v2）；颜色等 Token 单一真源为 `src/static/tokens.css`，运行时 `styles.css`/`js/` 禁止字面色值；自动化测试与走查一律使用临时 `ST_DATA_DIR` + `MockTransport` / 本地 loopback mock，严禁调用真实付费外部 API 或触碰其他项目数据。
- 验证方式与验收标准：`python -m pytest -q`（当前 86 passed）+ 真实浏览器 1440×900 全链路走查（console error 0，含刷新/重启恢复）+ 截图存 `docs/evidence/`；真实渠道调用仅在用户授权后配真实 Key 手工验收。生成任务为轻量并发池（`maxConcurrentJobs` 1–4 默认 3），涉及 Job/历史落盘的改动必须验证并发追加不丢记录。
