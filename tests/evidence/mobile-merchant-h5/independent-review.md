# 手机商家 H5 独立代码审查

- 日期：2026-12-12 13:04（北京时间）。角色：L3 独立审查，未参与本轮 H5 业务实现。
- 任务：`docs/mobile-merchant-h5-task.md` 与本目录 `decision.md` 的本地 `/m/` MVP；分支 `feat/mobile-merchant-h5`，HEAD 基线 `b69ae3d87cb34ec2905b443b68e35ffc47c6dca0`。受审实现尚未提交，本报告不代办提交。
- 已实际读取工作区/项目 AGENTS、software-development SKILL、长期开发偏好、reviewer、review-rules、任务说明及完整裁决 HTTP/事务/PWA 契约。规定的完整 UI 偏好文件仍不存在，未声称已读取。
- 版本证明：已逐项核对 `build-check.json` 的 19 份正式实现文件摘要与冻结源码一致，无差异。以路径按 `localeCompare('en')` 排序、拼接 `path:sha256(bytes)` 后的清单 SHA-256 为 `98ef7df7e61122946234d41c27e742384e8da5578bc993a1a2a2dcd937f876e8`。

## 结论

**当前冻结源码通过独立代码审查，已确认问题均已修复并复验，未发现剩余的交付阻断。** 结论限本轮本地 SQLite MVP。独立操作测试、人工验收、真实手机相机/iOS/微信浏览器/PWA 安装、生产与 PG 手机认证分别办理，不能由本结论替代。

本轮以同一隔离 SQLite 库保存独立手机凭据与会话，密码只存带盐 scrypt verifier、Token 只存摘要，手机号与公开联系方式分开。原样密码含首尾空格的情况已独立验证；总控密码框不回填，身份清理后旧密码不保留。KDF 在事务外计算并统一限并发，签发在事务内重查 epoch/verifier/商家状态；手机业务命令在最终同步事务内从 Token 派生租户并再次核验，路由不能通过请求体选择商家。

HTTP 路由采用显式白名单，admin Cookie、微信 Bearer、mobile Cookie 相互不能替代。Origin、Sec-Fetch-Site、重复 Cookie、越权 body/query 字段、私有媒体 GET/HEAD/Range、缺失/部分手机能力组均有拒绝路径。未通过 service actor 或 SQLite 回落扩大 PG 权限。Cookie 路径、HttpOnly、SameSite、TLS Secure 与固定 30 天绝对期限符合裁决；重置、改号、停用和观察/未观察到期均持久撤销会话。

产品、主打关系、首页和版本计数在同一事务内写入；共享 owner/admin 产品入口也经过同步包装，保留人工主打、排序及模块 enabled。旧发布行、contact revision、share 行和公开媒体字节有完整保全验证。hero 隐藏为显式 opt-in，内部持久化保留 raw false；默认旧规则与 PG 默认投影保持原行为。没有为 H5 改动小程序或既有正式包。

前端接口使用同源 Cookie，不持久化 Token/密码或私有业务数据。上传限制两项并发、真实 XHR 进度、单项重试和取消；已成功 mediaId 保留，队列/ObjectURL 在退出或身份清理时释放。首页 409 保留草稿，用户核对最新内容并明确选择后才以新版本再次保存。PWA SW 仅处理明确静态白名单、同源 GET、无 query 的请求，不拦截 API/私有媒体/上传，不后台重放业务写入。

## 确认的问题与复验

| 编号 | 复现、影响与位置 | 修复与独立复验 | 状态 |
| --- | --- | --- | --- |
| R1 / P2 | `app.js` 原 `editProduct` 在详情读取后无导航 scope guard。A 详情保持 pending → 切到联系并编辑草稿 → A 返回，实际强制切回 product 并覆盖联系草稿。 | 加 navigationSequence、来源 screen、merchant 对象身份 guard，导航/新编辑/清理身份时失效。已独立重跑 A→联系、A→B 且 A 最后返回、clearPrivate 后迟到共 3 例。 | 已关闭 |
| R2 / P2 | `mobile-api.js` 原 JSON catch 在 generation guard 前把 AbortError 改成 MobileApiError。已复现 fetch 返回后暂停 JSON → reset → body 中止，旧调用错误可进入新身份保存 catch 并改变 error/saving。 | JSON catch 与外层错误翻译均先保留中止及代次失效。已独立重跑 JSON 迟到成功/解析失败/AbortError、网络迟到失败及当前代次格式错误共 5 例。 | 已关闭 |
| R3 / P2 | 原 SW 未缓存 HTML 引用的 `ui-kit.css` 及完整 import 链，离线壳样式依赖缺失。 | 公共缓存 v3 补 CSS、字体与真实图标链。独立 SW 模拟验证 6 个壳/CSS 请求离线回退，5 类 API/媒体/写入/query/跨域请求不进入缓存；实现方真实隔离浏览器另记录 46 个静态项全 200 和无 API 缓存。 | 已关闭 |
| R4 / P3 | 总控 `merchant-login.js` 最初允许全空格密码发 PUT，与规则不符；服务端仍有校验。 | 已补非全空白客户端校验，仍原样发送有效密码。内存 DOM 竞态验证旧商家读取及旧 401 均不覆盖/退出新上下文，切换后密码为空。 | 已关闭 |
| R5 / P3 | 较早 `frontend-products-320.png` 实际有 pencil 破图。 | 已补精确静态白名单并刷新隔离服务与截图。本 Agent 目视复核最新 `visual/product-list-390.png` 编辑图标正常；较早截图不作为当前通过证据。 | 已关闭 |

## 本 Agent 实际执行的验证

| 验证 | 实际结果与边界 |
| --- | --- |
| 手机后端新增专项 | **13/13 通过**：独立执行 `mobile-merchant-storage.test.mjs` 与 `mobile-merchant-http.test.mjs`，预加载 `offline-network.mjs`，新建临时库及回环端口；没有使用常驻 preview 库。覆盖 TTL/重启/重置/过期不复活、KDF、角色租户/Origin、媒体 Range、事务回滚、旧快照保全、默认 hero 兼容与 fail-closed。 |
| 导航与请求代次回归 | **8/8 通过**：独立执行 `frontend-navigation.test.mjs` 与 `frontend-api.test.mjs`。另有本 Agent 在修复前完成的上述 R1/R2 最小复现，未把实现方自检当成复现证据。 |
| 独立补充存储场景 | `:memory:` 合成库：原样含首尾空格密码；跨租户产品/媒体；手机编辑保留 sku/tagIds；人工主打、关联条目身份/位置及 disabled 状态；5 个并行 KDF 仅 4 个执行。全部通过。 |
| 独立补充协议场景 | 重复 Cookie、Origin/Sec-Fetch-Site、Cookie 属性、部分 provider 在消费 body 前 503，全部通过。 |
| 独立补充真实 HTTP | 3 组通过：分块 POST 停在请求体读取期间重置密码，余下 body 到达后 401 且产品无落库；私有媒体 HEAD/Range 206 的长度/字节/no-store；重复同名 Cookie 401。使用单独 `review-http-*` 合成库，关闭服务后逐文件清理。 |
| 静态与版本 | 13 份 JS/MJS 逐个 `node --check` 通过；19 文件源码摘要与 build-check 一致；`/m/manifest.json` 为明确白名单别名，不是任意路径拼接。 |
| 受保护目录 | 对开工 `protected-baseline.json` 独立重算：`src/miniprogram` **146 文件不变**，`.tmp/v2-phase4-release/mini-formal` **147 文件不变**。仅比较字节摘要，不修改目录。 |
| 当前视觉证据复核 | 本 Agent 目视查看最新 390 列表、上传失败、1440 总控手机登录弹窗，以及前端登录/hero 画面。居中弹窗、空密码、失败项重试、禁用保存与单主按钮可见；当前图标正常。图片来自其他角色的隔离运行，不能计为本 Agent 独立浏览器操作测试。 |

上表测试项包含重叠验证，不累加成一个业务通过数量。后端实施方另提供的 99 pass / 1 skip 既有回归和主控浏览器 7 组/15 图已读取核对，但不计为本 Agent 自己执行的测试；独立操作测试角色仍应交付其单独结果。

## 剩余限制与操作边界

- PG 手机认证与生产启用未实现，缺能力返回 503；本轮未连接云、生产数据库、现有桌面/浏览器或微信工具，未触发真实通知。
- hero=false 只保证本地当前资料与 H5，不扩大为小程序/所有端新分享均支持；旧分享不自动更新。
- 上传响应丢失后的人工重试可能留下未关联、计入配额的媒体；没有 exactly-once 或物理 GC 承诺。
- 相机、iOS/微信内浏览器与真实 PWA 安装待人工；离线只提供静态壳/离线状态，不支持业务离线读写。
- 本角色仅写本审查记录，未修改正式业务代码、提交、合并、推送或部署。若独立操作测试发现新问题，应重开对应修复与复审，不用当前通过结论覆盖后续发现。
