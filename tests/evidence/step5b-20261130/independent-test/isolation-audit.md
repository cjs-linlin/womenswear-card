# 独立测试执行前隔离核查

本角色实际读取以下六个测试和其运行依赖，才执行对应子集。以下是窄范围核查，不沿用主控的全量安全声明。正式源码没有修改。

| 目标 | 明确数据/服务边界 | 外部适配与清理 |
| --- | --- | --- |
| `card-config-snapshots.test.mjs` | `mkdtemp(tmpdir/card-snapshots-)` 新目录内 `isolated.sqlite`；仅 store/DatabaseSync，无监听。 | 合成 PNG/联系人/问卷；inspector/store 关闭并仅删除本 filename 后缀与自建空目录。 |
| `local-ui-config.test.mjs` | 纯函数，不读写数据库、不监听。 | 无外部调用。 |
| `local-cards.test.mjs` | `mkdtemp(tmpdir/enterprise-card-shares-)` 内 `merchants.sqlite`，显式 `authMode:development, port:0`；所有 fetch 使用本次返回 service.url。 | 合成开发身份、媒体和资料；close/restart 仅自身句柄，t.after 删除自建库。 |
| `local-leads.test.mjs` | `mkdtemp(tmpdir/enterprise-card-leads-)` 内 `test.sqlite`，显式开发认证和 `port:0`；所有 HTTP 同次 service.url。 | 没有群地址或通知绑定，只做合成问卷；关闭自身服务和库后删除自有文件。 |
| `scene-flows.test.mjs` | 使用已读 `sceneFixture`：`mkdtemp(tmpdir/mini-scenes-)` 内 `test.sqlite`，显式开发认证/`port:0`。 | `scene-harness` 的 wx.request 取 URL 的 path 后交本次 service.url；downloadFile 只返回 `/isolated/*.png`，不联网；Page 在 Node 内加载，不打开 IDE。 |
| `card-version-consistency.test.mjs` | HTTP 项使用同一 `sceneFixture`；其余纯 Page mock。 | wx/storage 为 Map 与 handler；迟到/冲突用 deferred 模拟，不访问微信。 |
| `compile.mjs` | 读取 src/miniprogram 的 JS/WXML/WXSS，直接 spawn 官方 wcc/wcsc 与 Node `--check`。 | 不读 private，不连 IDE；写本 step5b 编译结果与 `.tmp/step5b-20261130/build`，保留独立日志/副本。 |
| `visual-check.mjs` | 只起 `createServer.listen(0,'127.0.0.1')` 静态映射，URL 取实际端口；合成 Page 状态。 | 已读 helper：全新 `mkdtemp(tmpdir/codex-plain-card-visual-)` profile，`--headless=new --remote-debugging-port=0 --disable-background-networking --disable-sync`；只连其 DevToolsActivePort，关闭自身进程后检查 temp 根及前缀才删除。8张图带“网页映射·非微信原生”水印。 |

已读 `startLocalMerchantServer`：import 不执行 main；development 必须显式独立 filename；监听固定回环。正式 main 下读取默认库、private配置、AppID的分支不会执行。本次六个目标不触发 notification 配置写入或地址绑定。

独立测试额外 `--import isolation-preload.mjs` 强制只允许 port:0 回环监听、fetch/TCP 仅指向同进程打开的端口；违反立即拒绝并留证。该守卫不改业务源码或断言，不允许回退到 8787/9420。此子集没有任何 provider/通知网络需求。

未核查且未申请运行其他20份测试；不复用复审者已被拒绝的全量请求。若本子集的回环仍被沙箱拦截，会记录环境失败后申请一次针对上述已证明边界的窄范围权限；若仍被拒，停止网络项目，不绕过。
