# 8B 第一阶段交付

本地统一异步接口和 SQLite 对接完成。前置存档为 `ac9206b73d03faef86b56b2d6ff54a1ea4b6bc89`；当前分支 `chore/async-storage-interface`。重构保留为独立可审阅改动，没有混入前置提交或推送远端。

## 实施

- 新增 `src/server/storage/{errors,contracts,sqlite-adapter,create-store}.mjs` 及 README；66 个业务命令返回 Promise，独立管理员持久会话异步；关闭等待在途操作，只释放一次。
- `local-server.mjs` 和 content/card/lead/notification/platform-contact 五份路由完整 await，保留 body 前后鉴权、媒体与错误响应；启动失败和停止均等待清理。
- `local-merchant-store.mjs` 仅迁移原错误类并兼容重新导出；SQLite SQL、事务、快照/指纹、问卷、通知、微信、管理员及平台资料算法保持。
- SQLite 默认，未实现的 cloudbase-pg 以 `storage_backend_unavailable` 拒启，不联网、建本地库/目录或降级。没有 CloudBase 假实现。
- 新增两份测试和离线网络预加载器；原服务端、小程序及后台测试文件与前置提交相同，没有放宽断言。
- 新增 `docs/cloudbase-pg-verification.example.json`；真实凭据由用户另行放入忽略的 `.private/cloudbase-pg-verification.json`，当前应用不会读取该文件。

## 实测

| 验证 | 结果 |
| --- | --- |
| 前置全量 | 204项，203通过、0失败、1Windows符号链接权限跳过；约159秒 |
| 首批延迟 HTTP + 管理员/平台回归 | 24/24通过 |
| 新增存储契约 | 14/14通过，含真实SQLite往返与通知drain关闭等待 |
| 独立复核 | 新增18/18通过，另补验16条写路由拒绝和生命周期；无P1/P2 |
| 当前候选离线全量 | **222项，221通过、0失败、1跳过，187.56秒**；退出码0 |
| 静态与范围 | Node语法、JSON模板解析、CRLF兼容Git空白检查通过；前端、原业务核心与原测试相同 |

全量复现命令（先预置依赖，测试时不下载）：

```powershell
$env:CARD_PGLITE_MODULE = (Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$testFiles = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @testFiles
```

PGlite `0.5.17` 只预置在忽略的测试依赖目录，既有 PG 回归已实际在内存执行。测试不需要互联网、运行 Key 或云环境；Node 非回环 TCP 被阻断，HTTP/CDP 仅使用测试自建随机回环端口。第一次普通沙箱运行的 EACCES 单列保留，不计通过。

唯一跳过为既有 Windows 文件符号链接权限条件测试，未改断言或系统权限；硬链接/直接路径拒绝已实际验证。**不能宣称零跳过或222/222通过**，该项需在具备文件符号链接权限的环境补验。

原始日志为本目录忽略的 `baseline-full.log`、`final-full.log`、`first-integration.log` 等；测试清单、本文、候选逐文件哈希及独立审查保留。全量测试覆盖了两份固定路径历史 UI 产物，已按字节核对归档到 `ui-regression/` 后从前置提交恢复原8A文件；实际查看新个人场景截图，无本轮明显布局异常。

## 边界

仅临时/内存库及合成账号；未打开真实SQLite、重启现有服务、调用微信/真实群、读取真实私有配置、创建云资源或云端表。没有merge、push或修改远程。

下一阶段需另行启动隔离RPC演练；先本地验证原子性、幂等、canonical bytes、角色拒绝与故障注入。目标环境测试资源/DDL仍需单独授权。RPC传输、调用者上下文、云端BlobStore和正式迁移未实现。
