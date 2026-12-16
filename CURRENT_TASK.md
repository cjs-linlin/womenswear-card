# 当前任务交接：手机商家工作台 /m

> **2026-12-15 战略调整**：`src/miniprogram/` 与 `mini-formal` 正式封存（ARCHIVED / FROZEN，保留原目录，不删不改不挪）；验证期主线转为纯网页 H5：`/admin/` 总控后台 + `/m/` 商家手机工作台 + `/c/:slug` 访客 H5 + 海报二维码。后续需求不再要求同步小程序。详见 [H5 主线与小程序封存决策](docs/H5主线与小程序封存决策.md) 与 [AGENTS.md](AGENTS.md)。

更新时间：2026-12-14（北京时间）；2026-12-15 续接更新进度并准备独立云端测试环境（未执行云端）。用户要求2026-12-14停止开发，保存现有成果与本说明后上传GitHub。**当前为进行中的开发存档，不是可上线版本。**

## 2026-12-16 真机实测 12 项修复与体验精修（已提交推送并上线 card-serve-019，待用户确认）

- 分支 `feat/visitor-h5`：代码/测试/文档提交 `aacdf57`（`aacdf57b7b63a145a4bdf3668dcf7ca29251bcb0`）已 push 到远端 `feat/visitor-h5`（未合并 `main`、未删分支）。已部署 CloudRun `card-serve` 版本 `019`（BuildId `2619296274`，RunId `multi_tenant_1xdjbAZmFYP0rI`，发布任务 `finished`，状态 `normal`，流量 100%，镜像 `ccr.ccs.tencentyun.com/tcb-100055801641-yant/ca-augvhohc_card-serve:card-serve-019-20261216153859`）；保持域名 `card.zisen.work`、`0.5C/1G`、`MinNum=1/MaxNum=1`、通知 worker/send `1/1`、企微加密密钥、PG 33 链与所有环境变量不变，未触发真实企微通知。
- 上线只读冒烟（2026-12-16）：`https://card.zisen.work/db88ad9508bfe999518e45414826e70b.txt` GET 200 `text/plain; charset=utf-8` 40 字节正文精确 `86e9bbd5fd74b11f8bd15c41193c3fa2e2e1c603`、HEAD 200 空正文；`/healthz` 200、`/readyz` 200、`/admin/` 200、`/m/` 200（无 ui-kit 引用）、`/m/sw.js` 200 且为 `card-mobile-public-shell-v7`。配置审计全部通过。
- 12 项：① 409 根治：定位 PG `card_media_v2_commit` 推进 `merchants.data_version` 而 SQLite 不推进；仅前端修复，`editModule` 记录规范化模块基线，模块上传后 `saveModule` 先 `GET /home`，仅当最新模块快照与基线一致才接管最新 `dataVersion` 并一次 PUT 成功，否则保留旧版本走既有 409 冲突面板；预同步 GET 401/Abort 正确传播；不改后端/PG 迁移。② 清除 `/m` 访客预览与 `/c/:slug` 幽灵「商家简介」及海报 description 兜底（`visitor-view`/`visitor-preview`/`card-poster`/`visitor-poster`），后端字段保留。③ 通用图片裁剪弹层（TA56j，`upload-queue.js` `openImageCrop` + `app.js` 流程）：拖拽/缩放 1–3/重置/确认取消，白底 JPEG 0.92 长边 ≤1600，确认前不入队；比例 product/hero/featured 3:4、categories/contact-qr 1:1、factory 16:9、未知 3:4；不做旋转/弹层内更换按钮（已拍板）；修复外部关闭（401 等）时 Promise 悬挂与 `cropInFlight` 锁死、多文件 401 取消守卫、初始焦点/焦点陷阱。④ 底部抽屉 min 65vh/max 88vh（dvh fallback）、内部滚动、固定底栏、右侧安全区/box-sizing、`×` 与预览胶囊不裁切；款式操作菜单 `.sheet-product-menu` 豁免 `min-height: 0` 保持紧凑。⑤ 去除卡片灰块 `:hover`，保留 active 与 focus-visible；`/m` 移除 ui-kit CSS 依赖（`index.html` + SW SHELL 移除 4 个 ui-kit CSS 与 Inter 字体，SHELL 59 项）。⑥ 款式页去左侧「款式」标题、`上架 | 下架` 居中、右侧保留预览；主空态白卡向下铺满至底部 Tab。⑦ 删除款式抽屉展示标签下方两行提示。⑧ 访客问卷设置/留言通知入口与抽屉从名片 Tab 迁至联系 Tab（黑卡与编辑联系方式下方），`loadContact` 并行加载 `/contact`、`/home`、`/card`、`/notifications` 并同步刷新。⑨ 问卷抽屉删除提示文案（开/关两态）。⑩ 通知抽屉删除推送说明/未绑定状态行/如何获取/首次绑定提示，状态胶囊移至标题行右上角。⑪ `/m` 与 `/c` 海报弹窗移除下载按钮，底部仅居中 `× 关闭`，遮罩点击关闭，真实 `<img>`，不禁用长按，提示改为「长按上方海报保存图片或直接转发」。⑫ `/admin` 内容代建返回按钮改为无边框透明文字 `< 返回账号管理`（内联细线性 chevron，主标题上方左对齐，hover 平滑加深），保留退出/脏确认逻辑。⑬ SW 缓存 v6→v7。
- 测试同步：`mobile-web-static`（v7/SHELL/无 ui-kit）、`visitor-h5-static`（无 hero 简介/海报下载残留）、`frontend-preview`（seeded description 不显示）、`phase4-browser`（后台返回按钮样式/位置/hover）、两套无头脚本（迁移问卷/通知入口、删文案负例、抽屉高度、菜单紧凑、海报新弹窗、裁剪全交互/比例、409 上传后保存、401 期间裁剪回归、v7）；新增 409 HTTP/PGlite/VM 回归。
- 上线前补齐：微信网站管理员认证文件 `src/server/wechat-site-verification.txt`（精确 40 字节，无换行），服务端根路径 `GET/HEAD /db88ad9508bfe999518e45414826e70b.txt` 返回 `text/plain; charset=utf-8`、`Cache-Control: no-store`、`Content-Length: 40`（POST 405），`.dockerignore` 显式放行并由 `Dockerfile` 的 `COPY src/server/` 带入；`/m` 登录页底部与 `/c/:slug` 访客页底部补充极简浅灰小字 `粤ICP备2026173420号-3`，链接 `https://beian.miit.gov.cn/`（新窗口 + noopener noreferrer，触控热区 ≥44px）。
- 最终验证（本机隔离临时 SQLite/PGlite + 全新无头 Chromium + fake WeCom）：语法通过；A 服务端 SQLite/HTTP/静态 10 文件 70/70（含认证文件 GET/HEAD/POST 与 Docker 白名单断言）；B PGlite 8 文件 53/53；C VM/API/预览 18/18；D 总控浏览器/认证 4 文件 8/8（phase4-browser 70 checks / 14 截图）；`browser-pen-acceptance.mjs` exit 0，2663/2663 断言（含登录页 ICP 断言）、40 截图、49 layoutChecks、blocked/console/exceptions 0；`browser-redesign-e2e.mjs` exit 0，18/18 用例、534/534 断言、28 截图、blocked/console/exceptions 0、fake WeCom 1 次、uploadRequests 25 / unauthorizedUploads 1；`/c/:slug` 独立无头验证 ICP 链接在 390 视口居中、位于 Tab 栏上方且无溢出；`protected-boundary-check.mjs` exit 2（既有环境 inconclusive：miniprogram 基线缺失、mini-formal 缺失），failures []、迁移 33/33、legacy 29/29、mobile 4/4、gitDiff 0；`container-context-check.mjs` exit 0 passed true required 19 / denied 8 / dockerAvailable false。历史证据目录运行后已恢复；迁移/小程序封存目录零改动。
- 有意变更：新增图片裁剪弹层并接入全部图片上传/换图；`/m` 去 ui-kit 与灰块 hover，SW v7 且 SHELL 59 项（方案 B：清掉旧 ui-kit/Inter 缓存）；抽屉统一 min 65vh/max 88vh（操作菜单豁免）；问卷/通知入口迁至联系 Tab 并精简文案；`/m` 与 `/c` 首屏不再显示商家简介、海报去下载并改提示；`/c` `visitor-poster.js` 去 description 兜底；`/admin` 内容代建返回按钮重做。无后端/迁移/认证/接口契约变更。
- 未执行：真机 iOS/Android 微信长按保存/安全区/相册/分享、真实企微外发、真实 CloudBase/PG 多连接、Docker 构建（本机 dockerAvailable:false）；历史遗留脚本未改未跑。独立审查（`.tmp/team/review.md`）复核通过（阻塞 0）；上线后的真机验收待用户完成。

## 2026-12-16 本轮：/m .pen 全量对齐 + 总控自定义密码（已上线 card-serve-018，待真机验收）

- 分支与状态：`feat/visitor-h5`，基于 `a7e142c`；代码提交 `f73d431` 已推送远端（未合并 main、未删分支），已部署 CloudRun `card-serve-018`（100% 流量）；`card.zisen.work` 域名路由与既有运行配置保持不变。
- 范围一 `/m` 商家手机工作台按 `.pen`（UujIS）20 画板全量 UI/交互对齐：登录页全部居中 + 密码 6–128；首页顶栏去「首页」标题、商家名居中、右上常驻预览胶囊、去 `...` 菜单；6 模块卡右侧直接 Toggle（乐观 `PUT /home/layout`、失败回滚、409 刷新）；6 模块统一底部圆角抽屉（去编辑区顶部商家名/锁行/「显示此模块」，品牌门面抽屉去掉前端「商家简介」输入但保留后端字段）；款式列表 2 列 3:4 + 搜索/分类胶囊/上下架切换 + 操作菜单底部 sheet + 新增/编辑款式抽屉；分类管理全屏页（标题居中 + 左上 `<` 返回，批量 diff DELETE→PUT→POST，失败保留草稿）；联系页黑卡片 + 编辑联系方式抽屉；名片页海报卡/4 行规则/底部账号与退出 + 展示设置·问卷·通知 3 抽屉 + 5:8 海报弹窗；全局图片上传统一为 3 列正方形瓦片（右上小 `×`、右下小铅笔换图、并排 `+` 添加方块，原生 file picker；去旧「已完成」/大 X/「从相册选择」「+ 拍照」）；`UploadQueue.replace`；访客预览 4 Tab 重接入（名片 Tab 映射 `home`）；`sw.js` 缓存 v6 + SHELL 补 visitor-preview/lock/新图标；新增 8 个 lucide 图标及静态/Docker 白名单；新增 `tests/server/mobile-web-static.test.mjs`。
- 范围二 总控 `/admin` 凭证弹窗：管理员可手动输入自定义手机登录密码（6–128 位，仍 scrypt 哈希），保留「随机生成」16 位按钮；后端抽出 `hashPasswordVerifier(password,{minLength})`，移动登录密码下限 12→6，管理员配置密码仍要求 ≥12；`PUT /api/admin/merchants/:id/mobile-credentials` 现有接口兼容，原 `POST /reset` 保持兼容（UI 不再调用 reset）。
- 未实现：通用图片裁剪弹层（TA56j，按 plan 冲突点 #1 暂缓，本轮不做）。
- 验证结果（本地隔离临时 SQLite/PGlite + 全新无头 Chromium + fake WeCom，合成数据）：
  - 语法检查：全部通过（server domain/local-server/admin/mobile js + 新测试脚本）。
  - SQLite/HTTP/静态服务端测试集（10 文件）：tests 67 / pass 67 / fail 0。
  - PGlite 服务端测试集（8 文件）：tests 52 / pass 52 / fail 0。
  - 前端 VM/API/预览 + 总控凭证浏览器 + 总控认证：tests 18 / pass 18 / fail 0。
  - 总控场景配置浏览器：1/1 test pass（70 checks，14 screenshots，无外发）。
  - `browser-pen-acceptance.mjs`：exit 0，1970/1970 断言通过，20 个 /m 主屏 + 18 张 320/430 附加截图（共 38 张），layoutChecks 39/39，38/38 屏通过，blocked 0 / consoleErrors 0 / exceptions 0；输出 `tests/evidence/mobile-merchant-h5/pen-acceptance/` 与 `pen-acceptance-results.json`。
  - `browser-redesign-e2e.mjs`：exit 0，15/15 用例、352/352 断言通过，26 张截图，blocked 0 / consoleErrors 0 / exceptions 0，fake WeCom 调用 1 次；输出 `tests/evidence/mobile-merchant-h5/redesign-e2e/` 与 `redesign-e2e-results.json`。
  - `protected-boundary-check.mjs`：exit 2（既有环境已知 inconclusive：`src/miniprogram` 基线缺失、`.tmp/v2-phase4-release/mini-formal` 不存在），`failures:[]`，迁移 33 个未动、legacy 29/29、mobile 4/4、migrations git diff 0、protected schema contracts passed；运行后已恢复历史 JSON 文件未改动。
  - `container-context-check.mjs`：exit 0，`passed:true`，required 19，denied 8，`dockerAvailable:false`（仅静态审计，未构建 Docker）。
- 有意变更：管理员可自定义 6–128 位手机登录密码（原仅服务端随机）；`/m` 全量 UI/交互按 `.pen` 重构；首页模块显示/隐藏改为卡片直接 Toggle；全局图片上传改为方形瓦片 + 单添加方块；名片预览复用 `VisitorPreview`（名片 Tab 映射 `home`）；SW 缓存版本 v5→v6；前端 `minlength`/校验下限 12→6 与对应错误文案。未删除任何旧业务能力/已发布版本，未改认证/会话/权限/接口参数（除授权密码下限）。
- 遗留/未执行：未合并 main、未删分支；未执行真实设备/真机/原生相机相册/系统剪贴板/真实企微外发/真实云端 PG/真实多连接 PG/Docker 构建；旧 UI 历史证据脚本（`browser-card-acceptance.mjs`、`browser-e2e.mjs`、`frontend-check.mjs` 等）保留原样未改、未运行；既有基线 `tests/server/local-server.test.mjs` 1 项失败（期望对象缺少 `mediaUsage`，HEAD 既有，与本批无关）；测试期间曾一次性并发失败 `production-server.test.mjs`，单独及复跑 67/67 全过（偶发，不虚报为 0 风险）。
- 上线结果（2026-12-16 授权后）：CloudRun `card-serve-018` 构建/发布任务 2956174 finished，状态 normal，100% 流量；配置核对 worker/send=1/1、企微加密密钥有效、`ADMIN_PUBLIC_ORIGIN=https://card.zisen.work`、PG/私有桶正常；通过 `card.zisen.work` 只读冒烟 `/healthz`、`/readyz`、`/admin/`、`/m/` 及 `/m/styles.css`、`/m/app.js`、`/m/sw.js`（v6）、`/m/visitor-preview.css/.js`、新 lucide 图标全部 200；未触发真实企微通知，未改动 PG 迁移（33 链保持）。
- 下一步：等待用户手机真机验收，通过后统一收官（暂不合并 main、不删分支）。

## 代码位置与分支

- 项目：名片工具，工程目录为当前项目根目录（工作区 `Projects/` 下的本项目目录，即本仓库根目录）。
- 当前分支：`feat/visitor-h5`（2026-12-16；此前阶段为 `feat/mobile-merchant-h5`）。不合并、不强推，不部署生产；本轮未部署/未 push/未合并 main/未 commit。
- 上一个完成本地验收的基线：`836611c`（手机H5 SQLite MVP）；小程序纯展示基线为 `b69ae3d`。
- 本轮变更尚未完成联合验收。当前交接提交在上述分支保存，继续开发时先阅读本文。
- 用户指定的GitHub存档目标：[cjs-linlin/cloouhc](https://github.com/cjs-linlin/cloouhc)，上传当前功能分支，不合并主分支。以上传后远程分支SHA核对为成功依据。

## 原始目标与不可触碰边界

1. 为款式、首页、联系各增加Eye胶囊按钮，打开全屏只读访客预览；款式分类/双列/详情多图，首页六模块按最新保存内容与开关渲染，联系页还原品牌及联系方式。
2. 品牌门面统一常开，H5移除隐藏开关显示锁定状态；其余五模块仍可开关。
3. 完整适配生产使用的PG手机凭据、30天独立Token、租户隔离及媒体权限，编写向后兼容增量迁移和自动化测试。

严禁修改 `src/miniprogram` 或 `.tmp/v2-phase4-release/mini-formal`；严禁操作线上正式库、部署/切换 `card-serve-014` 或真实外发通知。本次没有执行这些操作。已有公开名片保持发布快照，不能因编辑或预览自动publish/sync。

## 已完成的前一阶段（836611c）

SQLite本地H5已完成：总控设置/重置手机号密码，独立HttpOnly Cookie及绝对30天会话；款式多图压缩/进度/单项重试/分类/主打/上下架/软删；首页与联系维护；PWA仅缓存公开壳。已有角色/租户隔离和密码重置、停用/到期撤销。

该阶段相关回归108项中107通过、1项既有Windows权限跳过；独立操作13组通过。见[原交付说明](docs/mobile-merchant-h5-delivery.md)。这些结果**不代表本轮PG及新预览已完成验收**。

## 本轮已经落盘

| 范围 | 当前状态 |
| --- | --- |
| 三个Tab访客预览 | 前端已实现 `src/mobile-web/visitor-preview.js`、`visitor-preview.css`，并接入app、index和PWA v4。预览仅GET读取现有手机API，支持跨页目录、分类、多图、最新保存顺序/显隐及关闭/账号代次隔离。 |
| 门面常显 | 前端已锁定常显并兼容历史false，新增复用Lucide锁图；SQLite服务端已统一常开（`1685885`）：历史false读取投影为true、写false拒绝（HTTP负例已补），严格规则移除`allowHeroHidden`参数；**PG侧尚待阶段实施**。 |
| 静态服务 | `local-server.mjs`已登记新预览JS/CSS/lock.svg；本地入口和3资源重启后均返回200。 |
| 镜像准备 | Dockerfile增加mobile-web COPY，dockerignore补精确公开资源、merchant-login.js和pencil.svg，静态上下文审计18项必需资源及8项私密排除通过；本机没有Docker CLI，未进行镜像实际构建/运行。 |
| 导航回归夹具 | 旧VM测试补VisitorPreview stub；旧导航3项+新模块4项合计7项通过。 |
| 前端开发者自测 | 隔离隐藏浏览器验证320/390/430、三预览/105项跨页/52项分类/多图详情/关闭等，16图、零写请求和零JS异常；见frontend-report及frontend-visual/results.json。 |
| 新预览独立审查 | **已通过**（`4f5aab5`）：隔离无头浏览器 320/390/430 全检查通过，`findings` 为空；`focus-after-load` 已修复（异步render替换DOM后恢复焦点，关闭还原触发按钮）。证据见 preview-independent-results.json 与 preview-independent-runtime-SAIpRi/。 |
| 路径与测试环境 | 旧绝对路径改为相对/工作区表述（`933dd50`）；PGlite 0.5.17 已装入 `.tmp/step8b-test-deps`，harness 与4个PG测试相对路径兜底完成（`7da1590`）。 |
| 当前阶段 | 准备进入 **PG 适配阶段 A**（尚未写PG迁移或运行时代码，等待阶段清单）。 |
| PG | 两份独立分析和独立裁决完成；**没有PG手机适配源码，没有新增三份PG迁移，没有PG手机鉴权测试通过结论**。 |
| 退路与测试清单（2026-12-15） | 已新增 `CARD_MOBILE_ENABLED` 启动开关（32 链兼容；默认 `1`，显式 `0` 关闭 `/m`、`/m/*`、`/api/mobile/*` 与管理员手机凭据接口并返回 503 `mobile_disabled`）及启动单测（24/24；手机相关 14/14、20/20、12/12 通过）。新增受保护并发脚本 `tests/cloud/cloudbase-pg-mobile-concurrency.mjs`（仅本机 PGlite 自测 34 项通过）与[独立云端测试环境操作清单](docs/cloud-test-environment-runbook.md)。**未执行任何云端、迁移、部署、push 或正式环境操作。** |

本轮资料目录：[tests/evidence/mobile-h5-production-prep](tests/evidence/mobile-h5-production-prep/)。

## 接下来按此顺序继续

1. 读取[任务边界](docs/mobile-h5-production-prep-task.md)、[分析A](tests/evidence/mobile-h5-production-prep/analysis-a.md)、[分析B](tests/evidence/mobile-h5-production-prep/analysis-b.md)和[独立裁决](tests/evidence/mobile-h5-production-prep/decision.md)。不要重新向用户确认已经明确授权的本地实施范围；今天的停止要求应在用户明确恢复后再继续开发。
2. ~~先关闭预览独立审查缺口~~：**已完成**（`4f5aab5`，见上表）。
3. 按裁决实施PG三窄RPC：`card_mobile_v1_auth/read/command`，独立 `{kind:'mobile',tokenDigest}` actor；不得冒充微信、admin或service调用商家业务。
4. **计划新增、当前尚不存在**的迁移文件：
   - `20261214010000_card_mobile_identity.sql`：凭据/会话/主打关联三表、严格actor、auth、撤销规则。
   - `20261214011000_card_mobile_content_media.sql`：窄内容读写、共用业务helper、主打联动、媒体stage/commit/reconcile身份。
   - `20261214012000_card_mobile_runtime.sql`：完整schema/ACL/RLS/签名/索引/触发器/readiness升级；预计84 RPC、27应用表，必须实际枚举核对。
5. JS运行时安装完整21个MOBILE方法，支持identity/bus两套上下文、严格DTO/错误、生产factory、媒体GET/HEAD/Range与最终鉴权；同时把SQLite手机门面改为常开，拒绝false写入，兼容已存false。
6. 跑全UI4链+新增迁移的隔离PG/PGlite测试，贯通真实production factory+本地RPC+内存私有桶；补租户越权、密码KDF/重置竞态、停用到期不复活、媒体提交/replay权限、主打事务回滚、旧分享快照保全。
7. 完成新预览与PG联合回归、独立审查和独立操作验收，重启本地服务，核对保护目录哈希，最后在当前分支提交。生产迁移、部署、合并需后续授权。
8. 等待用户提供**独立云端测试环境**参数与部署授权后，按 [独立云端测试环境操作清单](docs/cloud-test-environment-runbook.md) 执行 30–32 迁移、双镜像构建验证、真实 PG 多连接并发与真机验收；未授权前不调用 CloudBase、不部署、不迁移、不 push，严禁连接正式生产环境。

关键风险：SQL中UPDATE撤销后RAISE会回滚撤销；不能伪报持久失效。旧UI4镜像readiness精确要求旧版本向量，新迁移后不能直接当作可用回滚镜像；需准备兼容新schema而关闭手机能力的回滚构建。PGlite单连接不证明真实PG多连接锁等待。缺迁移必须fail-closed，禁止回落SQLite。

## 本地启动与资料保护

在项目根目录执行：

```powershell
node --import ./tests/support/offline-network.mjs tests/evidence/mobile-merchant-h5/preview.mjs
```

手机入口 `http://127.0.0.1:18985/m/`，总控入口 `/admin/`。只监听回环、只用 `.tmp/mobile-merchant-h5/preview/` 内本地验收库；测试账号见原交付说明。启动前检查18985占用，不要杀死未知进程或另一个项目。最近一次用户要求重启后该服务已运行；进程号在`.tmp/mobile-merchant-h5/preview-process-id.txt`。

本地真实数据库、私有环境变量/密钥、会话、`.tmp`、node_modules和原有未审计运维证据不随本次交接上传。仓库中仍有其他任务的历史未提交文件，需保留，不要`git add .`或擅自清理。本轮仅提交上表预览/静态准备、任务说明与相关证据。

**当前结论：可保存开发存档；尚不具备合并部署至card-serve-014的条件。**
