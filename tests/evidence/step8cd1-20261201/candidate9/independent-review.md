# 8C / 8D-1 独立实现审查

审查者为全新独立角色，未参与分析、裁决、实现。基线 `5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0`，分支 `chore/cloudbase-pg-foundation`。适用项目/工作空间 AGENTS、软件开发技能 reviewer 及 review-rules、任务说明、裁决、PG 方案/业务验收记录均已读取。

## 已完成的9迁移冻结候选复审结论

**9迁移冻结候选的源码 / DDL 复审通过，原 R-01 / R-02 / R-03 均已关闭，60项冻结版本目标测试全部通过。没有发现阻止该候选的已授权增量迁移及有界合成云验收的新 P1 / P2。此结论不代表本轮完整验收或生产可用性已通过。**

当前主控已启动第10迁移 `20261201093000_card_runtime_capacity.sql` 的容量修复；尚未通知最终10迁移哈希。本报告既有通过结论仅适用于下述9迁移/269文件冻结版本，不自动覆盖正在开发的容量修复。新容量增量需冻结后单独独立审查。

- 当轮锁定 `.tmp/step8cd1-20261201/runtime-freeze.json` 的 **269 / 269** 个源码、测试和运行配置哈希；该轮复审前后均全部匹配，清单 SHA256 `76bd2784375f68aab8237e74c936148ed2d392d90f908885b92f088f10a1684d`。本审查核验另存 `review-manifest-frozen-check.json`。这是已完成复审的历史冻结，不把正在变化的容量修复文件算作仍匹配。
- publication 增量 SQL SHA256：`07a0b87facd1c39787ffd9e118bbe95091e66119e934728171a79013ff3c6a31`；media 增量 SQL SHA256：`b9d5972a4fd9815136c40488c7cdf70e6dc6646a3c8e59eaea95ebe34dc97d61`。保持 9 迁移、21 应用表、76 public RPC；新增 inspect / scan_state 后 helper 总数 **106**，精确目录与定义 hash validator 已随最终 SQL 一致更新，未扩大 public RPC 清单。
- 冻结内既有源码/测试均核验；初审后变化的 25 个原清单文件，以及新增维护 CLI、容量脚本和维护测试均重新阅读。正文后段保留首轮历史记录，不再代表当前问题状态。

## 第10迁移容量约束预读（尚未审查增量）

- 最大合法夹具仍须是20,000有效满字段商品、每商品30个40字标签及9个独立资产、完整181,520资产和1520 profile资产上限；不能用无效选择、较少媒体或降低字段长度替代。publication canonical 的384MiB保护预算仅约束已证明有限的publication，不给无总数上限的列表新增截断。
- 只读核对现有 `live/capacity-probe.json` 与 `native-capacity-probe.mjs`：脚本先测2个selected页，然后进入prepare；字段 `selectedPageCount=96` 实际记录该页items长度，不是96页。227次query累计163486.04ms，前2页2934.60ms，prepare内余225次query累计约160551.44ms。该9迁移实测不能满足55s终端prepare预算；只改善commit或单页耗时不足以关闭容量缺口。
- 同一native报告中commit返回 `DATABASE_57014`，实测8191.10ms；这是上游SQL取消的观测，不是客户端55s超时。第10增量必须在目标实际SQL期限内完成最大原子提交，不能仅调客户端/Node超时后宣称修复。PGlite `53200` 为主控另报的容量内存失败，本审查尚未独立复现实例。
- 下一轮只在最终10迁移hash到位后审查：旧9迁移文件保持原字节；新版本替换/新增函数、GUC和目录定义有精确期望；snapshot/canonical降峰后仍与原Node逐字节、SHA、cap/私有QR/顺序/legacy等值；4MiB线性分页仍按完整JSON字节限制、全部cursor/version与身份绑定，无漏项/重复/新总数上限；native最大prepare总耗时、单次commit、公开全页及selected全量都需真实客户端证明。
- 目标证据需分列每RPC最大请求/响应字节、页数/实际记录数、全部canonical字节、prepare/commit/公开读取各自耗时和真正峰值内存。当前容量脚本的 `peakRssBytes: process.memoryUsage().rss` 是结束时采样，不能独自当作全过程峰值证据。
- 本阶段未运行容量probe、未读取 `.private`、未接触云或未冻结开发SQL；不把9迁移已通过结果套用至第10增量。

## R-01 稳定身份恢复复审

- `local-server.mjs:227,233` 仅在 PG publicationControls 存在、微信换码/会话验证成功后，按服务端确认的 `appId + NUL + openId` 生成 ownerScope 响应头；不取请求 actor/自报 scope。SQLite 的原成功 body DTO 不变。
- `api.js:39-46,69-75` 对新会话在 PG 发布前读取 `/api/auth/session` 核 scope，token 摘要只作内存缓存键；持久 pending 的键改为 `publication-operation.js:35-42` 的稳定 scope + origin/path。同 owner 新 session 查回原 handle，不把未知结果换成新 prepare；不同 owner 不能取到另一人的本地 handle，SQL 仍独立复核 principal/hash/绑定。
- 独立执行小程序 8 项测试通过，含原丢响应/重载、同 owner 换 session 只1次prepare/commit而1次recover、跨 owner 不取旧句柄。R-01 关闭。

## R-02 GC 公平进度与权限复审

- BlobStore `listPage/listPages` 只取固定桶/业务前缀 metadata，检查有序 key、游标循环和实际响应预算；不再下载所有正常对象。`hashUnknownObject` 只在 PG service-only `media_inspect` 判定 untracked 后完整 GET 计算 SHA。已存在 metadata / dangling 或矛盾引用一律保留；inspect 的稳定 ID 索引快路径没有赋予删除权。
- `production-media-adapter.mjs` 的回收预算仅扣实际 claim，检查普通保留对象继续推进；PG 固定小行 `runtime:media:v2:gc-scan / card_media_v2_scan_checkpoint / storage` 保存 cursor/afterKey/version。`gc_finish` 的 scan 分支严格 shape、service-only、原事务锁后刷新身份，并以完整旧 scan 值 CAS 更新；发生并发/丢回执时停止当前轮，由下轮重读持久状态。
- checkpoint 完全不代替删除 claim。原 `gc_claim` 仍在同锁中检查所有 metadata/历史/source/私有 QR 引用、年龄、stage 和对象围栏；只有精确 delete_claimed 才到 Storage DELETE，`gc_finish` 删除确认仍要求对象确实不在 storage.objects。晚到 POST 的已 sealed/deleted stage 可重用原围栏回收，不能重新 commit。
- 独立执行105个保留对象后尾部孤儿、worker重建、45次checkpoint后丢回执、16MiB正常对象零GET / 孤儿仅1GET、service-only inspect / CAS拒绝与不创建删除围栏用例，全部通过。R-02 关闭。

## R-03 关闭时停止新 claim 复审

- `production-server.mjs:77` 进入 close 立即调用 `stopNotificationClaims`；`production-runtime.mjs:53-57,91-100` 的实际 guardedClient 在停旗后只对 notification_claim 返回合法空 job，让原批循环停止。已认领任务的鉴权/实际 sender/finish 仍完成，未改旧 engagement adapter 合同或伪造发送成功。
- 除新增真实 PG 两队列 factory 测试外，独立新增 `review-frozen-server-close-probe.mjs` 将**真实 production server close → 真实 PG 生产 runtime claim gate → 既有批循环 → 显式模拟 sender** 连起来验证：只1次云客户端 claim、1次模拟发送，第二条保持 pending，realExternalSends=0。结果保存在同名 JSON。R-03 关闭。

## 大包 / 维护 CLI 复审

- SQL 页完整 JSON 的上限调整至 **1 MiB**，query 客户端解码预算 **2 MiB**；SQL实际逐项字节打包、最多2048候选和最终完整响应字节检查均保留，未裁短业务容量。Node 新增 dataset/version 与 selector 绑定、行顺序、末游标一致性检查。
- owner keyset 使用原 timestamp/id 顺序，public immutable 数组只访问当前 ordinal 窗口；独立重跑页边界最后/空页、来源变动、template visibility、公共撤销、selected重复去重、旧大 cap / 非总条数上限合同，全部通过。publication 原 canonical 转义/安全整数/ASCII域与旧 v2 / legacy 复用、首次 frozen receipt、晚异常回滚也再次通过。
- `media-maintenance.mjs` 为显式 `--once [--limit=1..100]` 运维命令；导入和正常服务启动都不调度，先验证生产配置，使用真实生产 provider 组合但显式关闭通知 sender/worker，执行一次服务上下文 sweep，成功/失败 finally close。两项维护测试通过。没有引入自动调度器或云资源开通。
- PG 小程序发布/同步的内部网络期限改55s；完整最大合法组合是否能在实际端到端预算内完成仍必须实测，不能由1MiB页、15分钟服务端期限或当前小夹具推导。

## 云运行器增量复审

- `cloudbase-pg-private-runtime.mjs` 新 orphan 合成对象仍限定本轮随机 merchant/media key，先登记精确对象与围栏 hash。用显式 service clock +31min 测试年龄边界，报告准确标为 controlled_service_clock；没有改变真实时钟或批量读取正常字节。
- 新全局 checkpoint 清理严格锁定 scope/operation/request_id，且 `created_at >= startedAtMs`；这要求主控在 configure/fixture 前确认21表全0（包含无既存 checkpoint）并保持本轮隔离。stage/orphan/fence 的 operationId / object-key hash 继续进入精确 manifest，其余按本轮合成 merchant、digest、ID 清理，没有全桶递归或清全库命令。
- API Key 只用于服务端 Authorization，报告/manifest无 Key、签名URL、明文凭据或真实资料。finally 等本轮 bundle / HTTP关闭后只删除已跟踪对象，PG cleanup由主控 finally执行；随后仍须回读全部表、桶0与精确9迁移/目录/远端原文。可继续已授权的有界合成云验证；未授予真实数据、部署或发送权限。
- 复读主控 offline-private.log：145次RPC/6组合成路径已成功，最后独立列出21表全0；这仍是**离线 PGlite + 模拟 Storage HTTP**证据，不冒称目标云已通过。匿名 Storage GET 拒绝仍不能替代有效 anon/authenticated JWT HTTP 证据。

## 冻结版本实际验证与剩余条件

- 独立执行6文件 **42/42 pass，0 fail/skip，23060ms**：小程序恢复、Blob provider、media runtime、production factory、SQL/canonical/目录、维护命令。
- 再独立执行 publication/query 两文件 **18/18 pass，0 fail/skip，42069ms**：完整恢复/丢回执/晚回滚/legacy/sync原子性、分页/版本/兼容边界。另上述真实生产入口关闭组合probe通过。共60项冻结版本目标测试，不能当作全部本地回归。
- `git diff --check` 通过，7历史迁移和原364测试代码仍无差异。并行全量测试改写的两份历史 evidence 已告知主控：`platform-contact-20261130/admin-contact-filled-1440.png`、`step8a-20261130/unified-contact-auth-results.json`；主控确认测试结束后仅恢复这两份历史文件，将新结果留 step8cd1，需最终交付清单再核。
- 尚待独立完整回归、目标云实际媒体/恢复/权限与清场、20k有效商品/181520资产的 native 最大组合（总 canonical字节、各RPC与全流程期限、内存）、客户端55s可用性、最终文档/evidence补审。镜像build/run仍因无Docker环境未验。上述缺证不能被本次源码/DDL通过结论覆盖。
- 审查者全程不读 `.private`、不连接/写云、不读真实 SQLite、不操作旧服务/桌面/微信、不真实发送、不 commit/push/merge；仅写本目录报告/manifest/probe。

## 首轮审查记录（历史，当前状态以上述冻结复审为准）

## 范围与版本

- 初始完整差异清单和 SHA256：`review-manifest-initial.json`，47 份新增/变更文件。基线后的 10 份已跟踪变更与所有新增源码、迁移、部署配置、新测试/云运行器逐项核对。
- 初审时 P/M/root 仍在修改其受控源、目录 hash 与测试；`review-manifest-issues.json` 记录当时中途哈希。该阶段未给最终冻结通过；随后9迁移冻结候选的独立复审与通过证据见报告前半部分。
- 初审后新增 `tests/cloud/cloudbase-pg-capacity.mjs` 已补读，随后已纳入9迁移完整冻结清单复核。最终容量证据和文档仍须随主控冻结补审。
- 初审时 `git diff --name-only <baseline> -- tests <7历史迁移>` 无输出；当时旧测试与 7 份历史迁移没有已跟踪差异。审查者未修改正式源、测试或 SQL。

## 已确认问题

| 编号 | 优先级 / 状态 | 观察、位置与影响 | 复审条件 |
| --- | --- | --- | --- |
| R-01 | 原P1 / 9迁移复审已关闭 | 初审版本 `src/miniprogram/lib/publication-operation.js:35-43,50-51` 以 session token 的 SHA 命名持久操作。首次 commit 成功但丢响应后，同 owner 重新登录取得新 token，再次发布找不到旧 handle，直接 prepare/commit 新操作；旧 handle 残留且没有 recover。来源改变时可能生成第二分享，未恢复首次结果。真实会话 1 小时，服务端 SQL 已允许同 principal 新会话恢复，此问题发生在终端定位。`review-mini-session-probe.mjs/.json` 初审入口复现：2 prepare、2 commit、0 recover、1 旧 handle 残留。 | 已使用服务器验证的稳定ownerScope，并通过同owner换session/跨owner实际API链测试；详见前文R-01复审。 |
| R-02 | 原P2 / 9迁移复审已关闭 | 初审版本 `src/server/storage/cloudbase-pg/production-media-adapter.mjs:202-212` 每次从 Storage.list 起点补扫，keep/pending 对象也扣 limit；100 个已老化正常对象排在前面后，默认 limit=100 的每次 sweep 都重复同一批，后续完全孤儿始终不检查。`review-gc-fairness-probe.mjs/.json`：连续3次 sweep，300次 claim 仅100个不同 key，第101个孤儿0次，0删除。初审 list 还完整读取/计算全部对象 SHA。 | 已实现metadata分页、service inspect与PG持久CAS进度，并通过105+保留对象后孤儿/重启/丢checkpoint测试；详见前文R-02复审。 |
| R-03 | 原P2 / 9迁移复审已关闭 | 初审版本 `src/server/production-server.mjs:close`（原81-108）仅停 timer 并等待 notificationWork，旧批循环仍会在 finish 后认领下个任务。`review-worker-stop-probe.mjs/.json` 初审真实production server+显式模拟sender复现：第1次发送阻塞时 close，释放后仍新增2次claim、1次发送。 | 已由production server关闭立即触发实际PG guardedClient停claim；独立真实入口组合probe确认仅1claim/1发送，第二任务pending；详见前文R-03复审。 |

## 已实际核查的关键行为

- 两份增量 DDL 保持 21 业务表、原7迁移；新增13 public RPC / 22 helpers，精确 ACL、SECURITY INVOKER、固定 search_path、服务角色首检，写函数先统一事务锁再刷新身份。meta 只新增 service_role schema USAGE / ledger SELECT；目录 validator 独立检验后剥增量交旧 validator，未知函数/重载不被宽泛忽略。
- 分页 SQL 的版本校验和取页处于 STABLE 同语句快照，返回按实际 JSON 字节限制；模板选择大数组拆行。Node 串行分页、冻结版本、检查游标进展/去重；生产剔除了大返回/旧发布/旧 finalize RPC 的 client 描述符，无 SQLite 或旧 RPC 回退。
- SQL canonical 逐字符处理转义、ASCII 固定键、有限安全整数；集合构造 snapshot 保留类别/内容/资产顺序、先 cap 后产品私有 QR 过滤、模块私有 QR 后 cap。节点仍用原 publicationIdentity/fingerprint；旧 v2/legacy revision 复用保持。
- prepare/commit/recover/abort 持久小 intent；commit 已提交结果直接回首次 result，未 JOIN 今日 share；当前 owner 鉴权先于恢复，24h提交/48h墓碑、晚异常事务回滚、无 active sync 的小回执路径均逐段读过并运行对应测试。
- 媒体 stage 在上传前持久化，commit 前 Node 完整 GET/SHA；SQL 只核 Storage 元数据存在/size/MIME。GC 同锁检查所有元数据、历史/私有 QR/source 引用，claim 先封存 stage/object key，再允许锁外 DELETE，finish 需 storage.objects 已不存在；孤儿与 stage 的两种先后顺序有真实 SQL 测试。
- BlobStore 为固定目标 HTTPS、私有桶/固定业务前缀、禁 upsert/重定向、总期限/字节预算/错误脱敏；完整 GET 重新校验 SHA，Range 真正调用上游 GET Range 并校验 206 / Content-Range / 长度 / MIME，不冒充全 SHA。HTTP owner/公开/联系 QR/平台各路先授权，畸形/多Range/越界416，HEAD无 body，no-store。
- 正式工厂缺 PG 开关/必要配置在导入/联网之前拒启；生产创建同一 bundle，原双工厂显式投影可共用，MemoryBlob 不能由生产环境配置注入。3开发身份持续403；默认通知 test/drain 在 claim 前拒绝。
- 同源后台保留白名单，固定 Host/HTTPS Origin、Cookie/epoch/管理员 body 前后授权，不信任 Forwarded 头。旧 local-server 回环/production拒启保留。关闭有 deadline，ready撤销且新请求拒绝，接受操作/实际 sender 跟踪保留；初审发现的R-03新claim例外已在9迁移冻结复审中确认修复关闭。
- Docker 正向 COPY、白名单 context、非root、exec CMD与健康检查原样 Node 子进程测试已审查。未执行镜像构建或运行。

## 云验收运行器专项

- `tests/cloud/cloudbase-pg-private-runtime.mjs` 固定环境 ID，与实际请求 origin 相等校验；API Key 仅传 Authorization，不写报告/manifest。异常输出仅受控 name/code/status/本脚本行号；所有句柄/身份/二维码为合成材料。
- 运行时/HTTP服务 close 后精确删除本轮跟踪对象；只有 stage 所属对象 key 进入清单，没有全桶或环境递归删除。围栏 request_id 的 `SHA256(JSON.stringify([bucket,key]))` 与 SQL 固定 ASCII 键的 `media_v2_hash` 一致，已纳入 manifest 的 requestIds。DB 清理 SQL 先核本轮 merchant/admin/system_settings 归属，再按依赖删精确 ID；由主控 finally 执行。
- 主控仍须在任何 configure 前确认应用21表空、没有既存 admin/system_settings；运行器本身不在 configure 前完成这个全空检查。其 anonymous GET 拒绝测试不等于有效 anon/authenticated JWT HTTP 验证。主控已另报真实 provider bucket/put/info/get/range/list 微型探针通过，此审查没有访问云端或私有凭据。
- 最大容量构造确实20,000有效满字段商品、181,520独立 metadata 资产，而非无效选择。它不上传181,520字节对象，代表媒体另验。仍需实际目标容量、每RPC/全流程时限和内存/字节证据，不以函数存在/静态上界替代。

## 已运行与待完成

- 独立运行4文件目标测试：32 / 32 pass，0 fail / skip（真实离线 PGlite、合成 provider，无云）。包含SQL目录/权限/canonical/集合snapshot、丢响应/重启/新会话/首次回执、晚异常回滚、GC两序/Range、最初小程序持久恢复。
- 另7文件目标命令已收到5个非回环文件的21个通过结果；新进程测试在沙箱回环返回 `connect EACCES`，同命令其余回环文件挂起后已仅用会话 Ctrl-C 结束。对明确受阻的 `production-server.test.mjs` / `production-process.test.mjs` 两文件以受控新端口、合成服务、30s测试期限申请隔离回环权限重跑，**12/12 pass，0 fail/skip**，564ms。未将沙箱拒绝记作产品缺陷；也未把中断命令写作整体通过。
- 三份独立缺陷 probe 均已复现并保存 JSON；`git diff --check` 当前通过。上述测试读取的是并行修改中的各文件快照，仍需最终 hash 冻结后按改动范围复验。
- 尚未执行真云、读取 `.private`、打开真实 SQLite、操作旧服务/桌面/微信、发送、CloudRun/Docker部署或 Git 写入。
- **初审当时未通过的结论已被9迁移冻结复审结论取代：R-01/02/03全部关闭，269文件哈希核对通过，60项冻结目标测试全通过，源码/DDL可进入已授权的隔离云验证。** 当前正在开发的第10容量迁移尚未冻结、尚未独立复审；最大合法容量和客户端预算、完整本地回归、最终云清场/目录及文档证据仍须分别核验，不作整项完成声明。
