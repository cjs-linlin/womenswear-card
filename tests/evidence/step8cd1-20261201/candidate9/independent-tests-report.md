# 8C / 8D-1 独立测试结果（冻结版本）

- 角色：本轮全新独立测试者，未参与实现或独立审查。
- 日期：按任务用户日期 2026-12-01，Asia/Shanghai。
- 目录：`D:\AI-Workspace\Projects\服装平台`；分支 `chore/cloudbase-pg-foundation`；基线 `5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0`。
- 受测版本：主控最终 `runtime-freeze.json` 共 269 文件，独立运行前后逐文件 SHA256 完全匹配；相关源码/测试另 163 文件前后哈希也无变化。环境 Node v24.19.0、Windows、Chrome 158.0.8127.38；镜像声明 Node 24.22.3，未运行镜像。
- 最终本机独立验收通过：全部测试 442 项，441 通过、0 失败、1 项原 Windows symlink skip；另独立生产验收 8/8 通过，0 失败、0 skip。本结论不包含真实云端/镜像/真机验收。
- 写入仅限 `.tmp/step8cd1-20261201/independent-tests*`。未读 `.private` 或真实 SQLite，未接触现有 8787、现有浏览器/桌面/微信；没有云访问、实际微信/WeCom、安装系统组件、commit/push/merge。

## 最终执行结果

| 检查 | 预期 | 实际 | 证据 |
| --- | --- | --- | --- |
| 冻结指纹 | 前后与 269 文件清单一致 | 269/269 匹配；相关 163 文件无变化 | `independent-tests-source-before.json`、`independent-tests-source-after.json` |
| 全量离线回归 | 原断言保留、无新增 skip、无失败 | 442 tests，441 pass，0 fail，1 原 Windows symlink skip；342405.9721 ms，exit 0 | `independent-tests-final-full.tap` |
| 配置缺项、Docker、原字节、nested close、SIGTERM/SIGINT、HTTP 媒体恢复、后台浏览器 | 全部通过 | 8/8 pass，0 fail/skip；24283.1201 ms，exit 0 | `independent-tests-final-production.tap` |
| 原 364 断言与 7 历史迁移保护 | 不修改、不放宽 | 原 53 个 `.test.mjs` 与 7 条 SQL 共 60 文件全部逐字节一致 | `independent-tests-baseline-bytes.json` |
| 浏览器持久化与界面 | 登录/写入/重载/退出正确，基础布局无错 | 15 个结果检查通过，5 张截图；无页面异常/逃逸请求；profile 已清理 | `independent-tests-browser-results.json`、五张截图 |
| 生产 HTTP 媒体与恢复 | 授权、字节、Range、首次回执正确 | 38 个结果检查及 11 次精确字节比较通过（涵盖原七条字节链与额外 Range/HEAD） | `independent-tests-http-e2e.json` |

最终全量命令（PowerShell，仅精确临时回环权限；离线预加载器始终禁止非回环 TCP）：

```powershell
$env:CARD_PGLITE_MODULE = (Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$independentFullTests = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 --test-reporter=tap --test-reporter-destination=.tmp/step8cd1-20261201/independent-tests-final-full.tap --test-reporter=spec --test-reporter-destination=stdout @independentFullTests
```

独立生产 8 项使用相同 Node/PGlite/offline/single-concurrency 参数，目标为本轮独立 `.tmp/step8cd1-20261201/independent-tests-production.test.mjs`。

## 生产配置与容器准备

逐项移除 14 个必要配置字段，均在工厂及外部交换调用前以 `production_configuration_error` 拒绝；计数为 factory=0、transport=0。Dockerfile 固定 Node patch、声明 `USER node`、exec CMD、SIGTERM、三项正向 COPY；`.dockerignore` 默认拒全部，仅放行服务端 mjs、后台四资源及根公共 AppID 配置，并显式排除私有、临时、数据库和环境文件。静态检查未发现本次打包路径包含这些类型。

从 Dockerfile 原样取出健康命令，在真实本机 production Node 服务的新端口执行，退出 0。该项证明健康命令可用，不能证明镜像已构建、镜像层无秘密、实际 UID 或容器内运行。

证据：`independent-tests-config.json`、`independent-tests-docker-static.json`、`independent-tests-final-production.tap`。

## 关闭、已接受工作与通知默认关闭

真实正式 PG runtime 在 close 发起后拒绝新请求上下文，但已接受上下文仍可完成后续嵌套读取，顺序为 accepted-nested-read→closed。

两个独立 Node 子进程均使用正式生产 HTTP 入口、正式工厂、真实版本化 SQL 和虚拟 provider HTTP。逐个驱动 SIGTERM、SIGINT 回调，并重复触发另一信号。已接受 HTTP 的 RPC 被测试屏障暂停；开始关闭时 ready=false，新连接拒绝，尚未关闭存储；释放后原 HTTP 200，存储仅关闭一次，通知 claim=0，进程退出 0。

Windows 使用 `process.emit` 驱动实际 CLI 信号回调；这不是 POSIX OS 信号、容器停止或 CloudRun 终止宽限验证。

证据：`independent-tests-process-SIGTERM.json`、`independent-tests-process-SIGINT.json`、`independent-tests-final-production.tap`。

## 正式后台同源界面与持久化

实际层级为 production HTTP/factory/adapter + 内存 PGlite 的真实九迁移 SQL；PG/Storage HTTP 响应由隔离 harness 模拟。全新无头 Chromium 使用全新临时 profile；全部页面请求被拦截，仅允许固定 `https://production.invalid`，通过 Node HTTP 转发到本任务临时回环端口并保留固定 Host。该桥接模拟 TLS，未创建/信任系统证书，也不代表公网 HTTPS 或反向代理部署通过。浏览器额外使用仅回环代理，Node 离线预加载器拒非回环 TCP。

实际 DOM 操作：匿名页面→管理员登录→Secure/HttpOnly/Lax、host-scoped Cookie→开通合成账号→SQL 查询证实落库→重载恢复会话及账号→运行状态页→退出→旧 Cookie 401。页面 localStorage/sessionStorage 无会话，密码已清空。没有页面异常或逃逸请求；通知 claim=0。截图只含合成管理员/账号，不含 Key、Token、签名 URL 或个人内容。

已目视 1440×900 登录、账号列表、运行状态以及 390×900 账号列表；布局对齐、文本和控件正常。390px 账号表保留容器内横向滚动。运行状态的“通知状态暂不可用”符合现有未配置 WeCom 的 DTO/界面合同，未因此修改产品 UI。

证据：`independent-tests-browser-results.json`；`independent-tests-admin-login-1440.png`、`independent-tests-admin-login-390.png`、`independent-tests-admin-accounts-1440.png`、`independent-tests-admin-accounts-390.png`、`independent-tests-admin-operations-1440.png`。

## 媒体、Range 与发布恢复真实 HTTP 链

合成管理员 HTTP 开账号和发邀约→显式假微信 code 交换→HTTP 绑定→PNG/24字节 MP4/封面上传→正式生产对象字节 provider→原七条 HTTP 字节链全部精确：owner主内容/封面、公开主内容/封面、解锁联系QR、管理员平台QR、当前公开平台QR。小 MP4 仅用于字节容器检查，不声称视频解码/播放通过。

Range start/end、suffix、open-ended 和 HEAD 路径通过；206/Content-Range/实际字节一致，主 Range 只发一个上游 Range GET，没有完整 GET；越界、多段、畸形为416。未授权 owner Range 在对象访问前401，联系 QR 未解锁时 Range 仍被拒绝；问卷实际持久化后解锁。

发布未预准备时428；prepare handle→带原 ID/hash/issuedAt 提交→修改来源→新同 owner session 保持相同 scope→recover 返回首次完整回执；公开卡仍首版冻结内容。没有调用被生产替换的 v1 大结果/发布/finalize 路径；worker claim=0。微信交换只由本测试 fake handler 明确模拟两次，真实 WeChat/WeCom 均未执行。

首次补充测试夹具把视频放入原契约只允许图片的商品 mediaIds，按预期400；修正夹具为简介视频/商品图片后通过。没有改业务源码或原断言。

证据：`independent-tests-http-e2e.json`、`independent-tests-final-production.tap`。

## 原有回归及版本完整性

已逐文件从 `git show 5f6c91a:<path>` 比对原 53 个 `.test.mjs` 与七条历史 SQL，全部字节一致。全量发现所有测试文件执行，新增测试没有修改原断言或新增 skip。冻结文件与独立相关文件前后 SHA256 均一致；全量 442/441/0/1 及独立 8/8/0/0 按最终 TAP 记录。

全量自动生成的旧 tracked evidence 与执行前相比仅两处发生可重复变化，已交主控按开工干净基线处理，测试者未自行覆盖/恢复：

- `tests/evidence/platform-contact-20261130/admin-contact-filled-1440.png`
- `tests/evidence/step8a-20261130/unified-contact-auth-results.json`

证据：`independent-tests-baseline-bytes.json`、最终两份 TAP、source-before/after。测试中发现的问题仅为新增合成夹具误用原商品媒体类型（已更正夹具），没有本轮正式源码失败项、待开发修复项或新增 skip。

## 明确未执行

- 主控独占的真实 CloudBase/私有桶/RLS/最大组合云容量/清场验收。
- Docker/Podman/WSL 镜像 build/run/layer、容器真实 OS 信号、实际容器 UID、CloudRun 部署。
- 真微信登录、原生小程序、真实设备、实际 WeCom 通知、真实视频解码播放。

本机独立测试可交主控汇总；真实云容量、清场、镜像与最终交付结论分别办理。
