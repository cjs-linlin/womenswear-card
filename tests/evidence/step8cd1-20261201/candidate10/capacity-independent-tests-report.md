# 第10迁移独立本机测试结果

**本轮全量未通过：447 项中 445 通过、1 失败、1 原 Windows symlink skip。第10生产核心链路独立 8/8 通过。唯一失败项是保留历史9迁移夹具的 GC restart 测试，原样单独重复5次有3次失败、2次通过；不得用重复通过覆盖首次全量失败。真实云最大容量未由本测试者验证，也未通过本报告宣告通过。**

## 角色、版本与环境

- 测试者延续独立测试角色，未参与实现或审查。未改正式源码、旧测试或断言，无新增 skip，无 commit/push/merge。
- 项目 `D:\AI-Workspace\Projects\服装平台`，分支 `chore/cloudbase-pg-foundation`，基线 `5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0`。任务日期按用户客户端 2026-12-01；证据各自保留实际时钟。
- `runtime-freeze.json` 271 文件，SHA256 `3fab4e7e693210b84fa57566c4a754656412a110a00a76a5bf65752ce9349a2f`；运行前后 271/271 全部匹配，独立相关源码/测试165文件也无变化。
- 第8/9/10 SQL 分别保持 `07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31`、`b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61`、`56c3fd083909d92bbffa5e29f6d367c8288b931d8372dc3d7dc7d77a4013f1ca`。
- Node v24.19.0、Windows、Chrome 158.0.8127.38、内存 PGlite。本轮写入均为新的 `capacity-independent-tests*`，第9版 `independent-tests*` 历史报告和证据保留。
- 未读 `.private` 或真实 SQLite，未连接云、现有8787、现有浏览器/桌面/微信，未真实微信登录或 WeCom 发送。测试仅新临时端口、新无头profile、合成数据；offline预加载器始终禁止非回环 TCP。

## 最终执行与结果

| 检查 | 预期 | 实测 | 证据 |
| --- | --- | --- | --- |
| 冻结版本及保护哈希 | 与271文件清单、指定8/9/10一致 | 前后全部一致，0漂移 | `capacity-independent-tests-source-before.json`、`capacity-independent-tests-source-after.json` |
| 完整server/mini/admin-web离线回归 | 0失败，保留原Windows skip | **447 tests /445 pass /1 fail /1 skip，exit1，311170.9421ms** | `capacity-independent-tests-final-full.tap` |
| 独立生产8检查 | 0失败/skip | **8/8 pass，exit0，22712.7556ms** | `capacity-independent-tests-final-production.tap` |
| 原53个测试模块及7历史SQL | 原字节/原断言不变 | 共60文件逐字节一致 | `capacity-independent-tests-baseline-bytes.json` |
| 失败原样复现 | 保留随机UUID夹具和原断言 | 5次：fail、fail、fail、pass、pass；失败全在346行 | `capacity-independent-tests-gc-repeat.json`、五份同前缀TAP |

全量用 `rg --files tests -g '*.test.mjs'` 发现全部测试文件；明确设置本地 PGlite 模块，`node --import ./tests/support/offline-network.mjs --test --test-concurrency=1`，双reporter将完整TAP写入本轮新文件。没有筛选掉失败项，也没有为全量新增skip。

新增四项容量检查均通过：精确9/10覆盖目录/混合body拒绝、原Node标量/六模式snapshot canonical一致、16384候选小行分页完整进展、1000商品/10520资产中样完整metadata/指纹/commit/公开读取。新增正式工厂拒9检查也通过，拒绝发生在管理员初始化之前。这些中样/本机结果不能替代真实云20k最大组合。

## 唯一全量失败：GC restart结果不稳定

- 位置：`tests/server/cloudbase-pg-media-runtime.test.mjs:331`，断言失败在346行。
- 步骤：建立105个保留对象；加入第一个随机UUID键孤儿；`sweepMedia({limit:1})` 正常回收；加入第二个随机UUID键孤儿；新建media extension模拟worker restart；立即再次 `sweepMedia({limit:1})`。
- 预期：第二次 `{claimed:1,deleted:1}`，第二个孤儿不存在。
- 全量实测：第二次 `{claimed:0,deleted:0}`。随后未修改源码/测试/随机夹具，仅用原测试名称筛选单独执行5次；前三次同样失败于346行，后两次通过。五份独立TAP与首次全量TAP分别保留。
- 复现命令：`node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 --test-name-pattern='more than 100 retained prefix objects' tests/server/cloudbase-pg-media-runtime.test.mjs`，需同样设置PGlite模块。
- 此用例原 `fixture` 调用 `createRuntimeDatabase()`，其历史默认 `includeCapacity=false`；这是第10冻结代码全量里的历史9迁移GC夹具，并非本测试已证明由第10六覆盖SQL引起。第8/9SQL和本轮冻结代码前后均无漂移。
- 待主控核实的推断：第二个随机对象键若落在前次持久游标之前，本次从游标继续扫至末尾可能返回0，下次回绕才发现。当前证据只确认随机夹具下结果不稳定；没有修改正式扫页语义、放宽断言或把它降为skip。
- 本项使本轮本机全量不能标为通过。修复或确认处理后，应对新冻结版本重跑该项及受影响范围，必要时再跑全量。

## 第10生产核心链路实测

独立脚本调用 `createProductionHarness` 的默认 `includeCapacity=true`，实际装载十迁移，正式生产factory/adapter、真实新Node HTTP进程与既有目录保护均由本轮版本执行；PG/Storage HTTP输送由隔离harness模拟。

8项复核包含：14必要env逐项缺失时factory/transport均0；Docker正向白名单及原样健康命令；原测试/SQL字节；close拒新context而允许已接受nested read；两个新production进程分别驱动SIGTERM/SIGINT回调并等待慢accepted HTTP、关闭一次、claim0；真实HTTP七媒体字节链、上游Range、suffix/open/HEAD/416与权限；prepare/commit/来源变化/同owner新会话恢复首次回执；后台真实DOM登录、开合成账号、SQL持久化、重载、退出撤销。

媒体/恢复链38个结果检查及11次精确字节比较通过；后台15个结果检查通过，5张新截图，无页面异常或逃逸请求。已查看新桌面/390px账号截图，基础布局正常。所有新profile已清理。

浏览器固定HTTPS地址通过请求拦截桥转至本机真实production HTTP，保留Host/Origin/Secure Cookie语义；这是**模拟TLS**，不是公网HTTPS或反向代理部署。Windows `process.emit` 仅验证实际CLI信号回调，不代表POSIX OS信号或容器停止。24字节MP4用于字节容器，不代表视频解码/播放。

## 生成物与未执行范围

全量前无旧tracked evidence dirty；执行后仅下列两处可重复生成物变化，已报告主控按开工干净基线精确恢复，测试者未自行覆盖/恢复：

- `tests/evidence/platform-contact-20261130/admin-contact-filled-1440.png`
- `tests/evidence/step8a-20261130/unified-contact-auth-results.json`

真实CloudBase20k最大组合及清场由主控独占。本测试者未执行云容量；主控另报告该最大组合仍有阻断，本轮本机容量/production通过不消除该阻断。未运行Docker/Podman/WSL镜像build/run/layer、容器UID/POSIX信号/CloudRun部署；未真机、原生微信或实际WeCom发送。第11 prototype/正式候选均不属于本报告受测范围。
