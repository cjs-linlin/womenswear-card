# 访客 H5 PoC（临时实验分支 `spike/visitor-h5-poc`）

> 仅验证「访客端 H5 网页 + 海报二维码引流」可行性。不合并、不推送、不部署；不触碰 `src/miniprogram`、mini-formal 与既有 PG 迁移。

## 一键启动（本地 SQLite + 局域网）

在分支工作区根目录执行：

```powershell
node --import ./tests/support/offline-network.mjs tests/evidence/visitor-h5-poc/serve.mjs
```

- 默认端口 `18986`（`VISITOR_H5_PORT` 可覆盖），监听 `0.0.0.0`（`VISITOR_H5_HOST` 可覆盖）。
- 数据目录：工作区 `.tmp/visitor-h5-poc/`（`business.sqlite` 业务库、`visitor.sqlite` 分享/问卷/解锁库、`admin-auth.sqlite` 总控会话）。
- 首次启动自动初始化合成商家「青禾制衣」、4 张合成图片、4 个款式（2 个主打）、首页六模块、联系资料与分享 slug，并把地址写入 `.tmp/visitor-h5-poc/access.json`。
- 终端会打印 `VISITOR_H5_READY http://127.0.0.1:18986/c/<slug>` 和 `LAN_URL http://<本机局域网IP>:18986/c/<slug>`。真手机与电脑连同一 Wi-Fi 后用 LAN URL 扫码/打开；若系统防火墙拦截 Node 入站需允许。
- 访客 H5 页面为 `/c/:slug`；商家工作台仍在 `/m/`（手机号 `13800138000` / `LocalMerchant@2026!`），总控在 `/admin/`（`visitor_admin` / `LocalAdmin@2026!`）。仅合成数据。
- 停止：终端 `Ctrl+C`。重置演示数据：删除工作区 `.tmp/visitor-h5-poc/` 后重新启动。

## PoC 范围

| 能力 | 实现 |
| --- | --- |
| 公开访客 H5 | `GET /c/:slug`（`src/mobile-web/visitor-h5.html/js/css`），三 Tab：介绍 / 展示 / 联系 |
| 公开只读投影 | `GET /api/visitor/cards/:slug/overview`、`/products?page=&limit=`；只输出白名单字段（隐藏 sku/tagIds/dataVersion/legacy） |
| 公开媒体 | `GET/HEAD /api/visitor/cards/:slug/media/:id`，按 share→merchant 归属校验，支持 Range/416，复用 `sendHttpMedia` |
| 问卷解锁 | `POST /api/visitor/cards/:slug/contact-unlock`（来访目的、留言必填；补充信息、联系方式选填）→ 持久化 `visitor_h5_leads` + 24h unlock token；`GET /contact` 需 Bearer token |
| 通知 | 仅本地 mock：`onMockNotification` 打印 `MOCK_NOTIFICATION {...}`，记录 `notification_status=mock`；不调用 WeCom/真实发送器 |
| 海报 | 页面右上「名片海报」：前端 Canvas 750×1200，封面图 + 商家名/英文名/口号 + 指向 `/c/:slug` 的二维码（复用 `src/admin-web/qr-code.js`），展示为可长按保存/下载的 PNG |
| 启动器 | `tests/evidence/visitor-h5-poc/serve.mjs`；通过 `local-server.mjs` 新增的 `host`/`validateHost`/`visitorH5Factory` 选项绑定局域网，Host 头仅允许本机与检测到的本机 IPv4 |
| 测试 | `tests/evidence/visitor-h5-poc/http.test.mjs`（隔离 HTTP 回归）、`browser-check.mjs`（隔离无头浏览器 320/390/430，18 张截图） |

## 验证记录（2026-12-15）

- `node --test tests/evidence/visitor-h5-poc/http.test.mjs`：1/1 通过（公开读、白名单、媒体 GET/HEAD/Range/416、跨租户 404、问卷校验/解锁/跨 share token 拒绝、停用商家 404、mock 通知且真实发送器 0 次）。
- `node tests/evidence/visitor-h5-poc/browser-check.mjs`：320/390/430 三宽度；16 项检查通过、18 张截图；首页/展示/详情/联系锁态/问卷/解锁/刷新保持/海报（图片 750×1200、二维码区域像素校验）均通过，零 JS 异常、零横向溢出。
- 既有预览测试：`frontend-preview.test.mjs` + `frontend-navigation.test.mjs` 7/7；`visitor-view.js` 抽取后与原 `VisitorPreview` 渲染输出 4 组样例逐字节一致。
- 既有服务端回归（`local-server` / `mobile-merchant-http` / `async-storage-http` / `ui2-http` / `local-leads` / `local-cards`）：21/24 通过。3 项失败均与本次无关：1 项 `local-server.test.mjs` 对 `GET /api/admin/merchants` 的旧断言未含基线已存在的 `mediaUsage` 字段；2 项 PGlite 测试因隔离 worktree 缺少原工程忽略目录 `.tmp/step8b-test-deps` 依赖而无法加载。

## 架构与鉴权结论（详见交付说明）

1. **公开快照与手机内容模型未打通**：现有 `/api/cards/:token` 依赖旧模板发布快照（`cards`/`shared_cards`）；手机工作台内容（UI2 表）没有发布快照，且裁决禁止手机写 publication/shared_cards。PoC 用独立 `visitor_h5_shares` + 只读投影直接读当前手机数据（实时，非快照）；生产前必须决定「为手机内容增加显式发布/快照」或「H5 明确采用实时读」，否则旧链接冻结约定会被破坏。
2. **问卷解锁契约绑定旧发布 revision**：旧 `createCardVisitor/getCardContact/submitCardContact` 只认已发布卡片快照与旧问卷模式；手机联系资料无对应字段。PoC 最小实现独立问卷/解锁表与 mock 通知，生产需在 PG 侧设计对应迁移、RPC 与通知 outbox。
3. **鉴权隔离可行**：访客 H5 不读不写手机 `/api/mobile/*` Cookie（`SameSite=Strict`、非回环 HTTP 拒绝），公开路由独立挂载；媒体按 share 归属校验，跨商户不可读。手机工作台与总控仍只在回环 HTTPS/回环访问下工作，无冲突。
4. **局域网 HTTP 只是 PoC 注入**：生产路径仍强制安全 Origin/Cookie；正式 H5 需 HTTPS 公网域名。微信内长按保存 data URL 图片、非安全上下文剪贴板降级（已兜底提示）需真机确认。
5. **PG/生产未覆盖**：本次仅本地 SQLite；PG 手机 21 方法已有，但 H5 公开投影、分享 slug、问卷/解锁表在 PG 上无迁移与 RPC，生产需新增迁移并接入 production handler。
