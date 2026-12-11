# 阶段2独立测试报告

测试角色：`p2_test`，未参与实现，仅新增本报告与 `tests/server/ui2-http.test.mjs`。日期：2026-12-11，北京时间；冻结版14文件及HTTP最终复验于20:51完成并记录。范围为已授权的P2.1–P2.6服务端隔离验收，阶段3未启动。

## 版本与环境

- 当前分支 `chore/cloudbase-pg-foundation`，HEAD `515cc3ee34e8b9341d57c193ab834fe87a750a72`；测试实际运行的是当前未提交工作区，不能把HEAD单独当作本轮实现版本。
- 已实际读取工作区/项目AGENTS、软件开发技能及独立测试角色、开发计划、阶段2计划与工作记录、项目索引/记忆。旧个人偏好路径不存在，实际读取当前 `Skills/ui-design/01-规范与流程/01-个人规范.md`，未修改共享规则。
- 全部命令预加载 `tests/support/offline-network.mjs`，禁止非回环TCP；未调用CloudBase工具、真实微信/企微、部署、Git写操作或用户界面。
- SQLite：`startLocalMerchantServer`，系统临时目录独立SQLite文件、内存管理员会话、随机回环端口、模拟微信换码与假通知发送器，结束清理测试目录。
- PG：`createProductionHarness`在PGlite真实执行迁移；通过 `createStorageServices` 的生产工厂、真实bus/DTO/鉴权/SQL、`createMerchantHttpHandler`与Node HTTP随机回环端口调用。仅云HTTP交付与对象存储由测试内存夹具替代；没有使用真实云库。
- 最初在限制环境内运行HTTP测试时连接回环返回EACCES；同一离线命令在已授权的本地测试权限下重跑成功，该环境限制不计为产品缺陷。

20:28单独HTTP复验对应的SHA256（最新版复验补充见下文）：

| 文件 | SHA256 |
| --- | --- |
| `tests/server/ui2-http.test.mjs` | `AB103B83E266AFBC81521AE54A40FEDFC53217C52DD5EDEDD108872703BE2E87` |
| `src/server/storage/cloudbase-pg/production-runtime.mjs` | `D1D518D59F27218E772CC6FFC78CEB66E5A584F5D07FBBEBA9581EC463C5704E` |
| `cloudbase/migrations/20261211101000_card_ui2_cards.sql` | `660914C927DB500317792F02AC77DDE7FA668F4E26C68AE56989B9666BD6CE62` |
| `src/server/local-server.mjs` | `63785A570C15800F3E87B92D32E5711BE15EBE531C77A2CA67D414CD1CADB8CC` |

## 真实HTTP验收

20:28单独执行命令（最新版8文件内再次重跑本测试）：

```powershell
node --import ./tests/support/offline-network.mjs --test tests/server/ui2-http.test.mjs
```

退出码0，Node测试计数 **17通过、0失败、0跳过**，耗时9.382秒。计数包括父/子测试；不是17个独立产品功能。两库使用相同HTTP场景，PG另有连接池重试场景。

| 验收内容 | SQLite | 生产PG工厂/PGlite |
| --- | --- | --- |
| 真登录获取HttpOnly Cookie；无Cookie/owner Bearer不得访问admin；错误Origin拒绝 | 通过 | 通过 |
| 管理员Cookie不能替代owner会话，owner不能读另一账号 | 通过 | 通过 |
| admin-content保存、同键重放、同键异内容拒绝、旧版本409、不覆盖资料 | 通过 | 通过 |
| 批量逐项成功/冲突回执与状态重查；失败项无成功回执 | 通过 | 通过 |
| 真审计接口按游标分两页拼回全量；无重复/缺失，非法分页拒绝 | 通过 | 通过 |
| 新UI2配置保存后旧owner session仍200，英文副标持久化 | 通过 | 通过 |
| 单模块CAS合并保留hero，旧版本/伪造副标拒绝且状态不变 | 通过 | 通过 |
| 预览GET/HEAD/允许媒体；截断媒体及私有QR拒绝 | 通过 | 通过 |
| 预览无联系私密字段和内部备注；后续编辑不改变已冻结预览 | 通过 | 通过 |
| 预览码不能POST预览、不能写owner或admin；撤销/到期后内容和媒体404 | 通过 | 通过 |
| displayLimit=1的发布/详情/媒体范围一致，截断款详情404 | 通过 | 通过 |
| v2 contact缺失400且仍锁定；越权意向款400；合法提交后再次GET仍解锁并返回独立微信号 | 通过 | 通过 |
| 删除模板和入选款后旧公开卡/详情/媒体保留；日常库get/list不含软删款 | 通过 | 通过 |
| 显式解绑后原session、owner读取和写入401，admin内容完整保留 | 通过 | 通过 |
| 内部备注不进入owner首页/session、只读预览、公开卡与锁定联系响应 | 通过 | 通过 |
| 新contact.save两次PGRST003预执行失败后重试；三次相同请求体，版本只+1，幂等记录只1条 | 不适用 | 通过 |

独立测试初次发现PG截断款详情返回503而SQLite返回404，已报实现方；修复后在上述最终命令重新运行确认404及其余链路通过。初次失败没有以改预期隐藏。

## 受影响服务端回归

实际执行命令：

```powershell
node --import ./tests/support/offline-network.mjs --test --test-concurrency=2 tests/server/ui2-admin.test.mjs tests/server/ui2-cards.test.mjs tests/server/ui2-content.test.mjs tests/server/ui2-media-quota.test.mjs tests/server/async-storage-http.test.mjs tests/server/card-config-snapshots.test.mjs tests/server/local-cards.test.mjs tests/server/local-content.test.mjs tests/server/local-leads.test.mjs tests/server/local-media-upload.test.mjs tests/server/local-notifications.test.mjs tests/server/local-ops.test.mjs tests/server/local-scene-config.test.mjs tests/server/local-ui-config.test.mjs tests/server/wechat-auth.test.mjs tests/server/wecom-notifications.test.mjs tests/server/platform-contact.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs tests/server/cloudbase-pg-production-bus.test.mjs tests/server/cloudbase-pg-content.test.mjs tests/server/cloudbase-pg-engagement.test.mjs tests/server/cloudbase-pg-identity-integration.test.mjs tests/server/cloudbase-pg-runtime-public-read.test.mjs tests/server/production-server.test.mjs
```

退出码1，**158测试计数：142通过、16失败、0跳过**，95.845秒。四个UI2文件共30项全部通过，涵盖真实SQL约束、历史快照原字节保留、问卷版本冻结、意向快照与通知失败后解锁、配额临界/并发/失败保留与GC恢复、旧源对象/封面/孤儿占用、双库限制一致及严格DTO。旧身份/邀请/到期、模拟企微、平台联系、生产Host/Origin/关闭、异步HTTP与公开PG读取等已选回归通过。

首轮失败时本测试角色保持历史测试文件不变并交给主Agent核对。父测试失败会重复计入Node总数，16不代表16个独立缺陷；这些失败已在下文最新版针对性复验中关闭：

| 文件/位置 | 失败计数 | 实测与判断 |
| --- | --- | --- |
| `card-config-snapshots.test.mjs:115/142/170/201` | 9（含父项） | K系列仍要求启动时回填历史snapshot、据回填重用旧fingerprint或因回填失败而拒绝启动；阶段2明确要求不改历史snapshot/token/hash。当前结果与该旧迁移测试预期不兼容，需按当前契约重新审定，不能为通过而恢复启动重写。 |
| `local-scene-config.test.mjs:104` | 5（含父项） | 旧精确列清单未包含新增的 `data_version/internal_note/media_limit_bytes`。实际新增列属于已授权schema；需更新测试契约。 |
| `cloudbase-pg-production-factory.test.mjs:126` | 1 | 仍在旧 `card_content_v1_contact_save` 路径注入并计数，实际联系保存已走 `card_ui2_v1_command/contact.save`，故0对3。新增HTTP测试已对新路径真实注入两次池等待并验证单次持久化通过。 |
| `local-ops.test.mjs:175` | 1 | 失败的是审计总行数：旧预期500、实际503，并非HTTP状态。审计故障注入的HTTP500及邀请回滚已通过。旧总表裁剪预期与本轮完整历史分页目标冲突，需按新契约审定。先前报告把计数误述为HTTP503，现已核对原测试及堆栈更正；测试角色未改该历史测试。 |

以上大组回归发生于最后HTTP修复之前；最后变更后已重跑真实HTTP，但未重新宣称这24文件整组全绿。

## 20:36版8文件独立复验与闭环

主Agent完成实现修复及历史测试契约更新后，本独立测试角色重新读取并运行最新版8文件，没有修改实现和这批历史测试。实际执行命令：

```powershell
node --import ./tests/support/offline-network.mjs --test --test-concurrency=2 tests/server/ui2-http.test.mjs tests/server/ui2-admin.test.mjs tests/server/ui2-migration.test.mjs tests/server/async-storage.test.mjs tests/server/card-config-snapshots.test.mjs tests/server/local-scene-config.test.mjs tests/server/local-ops.test.mjs tests/server/cloudbase-pg-production-factory.test.mjs
```

退出码0，**80通过、0失败、0跳过**，56.387秒。计数包含父/子测试，HTTP文件的17项也包含在80项内，不重复相加。

- 真实HTTP双库场景、PG详情404与两次池等待重试再次通过。
- `async-storage`的旧能力断言更新后，同时验证原方法与UI2扩展方法完整暴露、无重复、所有facade方法均为函数；不是删除能力检查。
- 历史快照契约更新为启动不写旧snapshot/hash/token/指针、读时纯投影、显式发布可创建独立新版且不改变旧分享，均通过。损坏历史revision的公开读取与媒体/lead上下文拒绝404、健康分享仍可用。损坏版本缺少failclosed保护属于真实实现问题，已由实现方修复，不能仅称为旧测试错误；本次独立复验验证了修复后的行为。
- SQLite旧表增列仍逐项校验原值、幂等性和新增列，不再要求只能有旧列；通过。
- 审计注入故障仍返回HTTP500/internal_error、不暴露SQL诊断且邀请回滚；503条历史保留并通过真实HTTP游标分页完整取回、无重复、概览保持20条；通过。首轮失败确为旧总量500断言，先前HTTP状态误述已纠正。
- 工厂测试改在新UI2路径注入预执行池等待，保持三次相同请求体、幂等记录一条、真实联系写入一次；通过。
- 新迁移测试在有真实v1发布记录的PGlite上追加全部UI2迁移，逐表原文本对比publication、分享token、开通码、身份/session、旧通知绑定/密文/outbox，另校验精确到期时间；迁移及兼容读取均不改这些记录。readiness缺迁移、低角色授权、额外函数、表改名四种破坏均拒绝工厂启动，且管理员凭据尚未初始化；通过。

该轮复验后记录的新增文件/实现SHA256（最终冻结版变更见下一节）：

| 文件 | SHA256 |
| --- | --- |
| `src/server/local-cards.mjs` | `5FFA0456FAF67EBF8E07704B4826F40A3A455830B97A1B119B7E170E6997DCC7` |
| `tests/server/ui2-migration.test.mjs` | `EF66746F0926CA496287981ECDEEA7A8F14049DDB572CCA4888F30CD73C48924` |
| `tests/server/async-storage.test.mjs` | `9BB701B5E8C78350345C3401E4F1D31B30A6DB6CA6A9E9C552C40D814A98ABBE` |
| `tests/server/card-config-snapshots.test.mjs` | `FE005468AB6DCFA471BAAED9663D305AC1BDA33EFAD4D3CD0BA6CCAB0D752367` |
| `tests/server/local-scene-config.test.mjs` | `11F9D52AB1F142787DEC1FC19CE4501998D14A4EEED305DFAF30653CADC8F255` |
| `tests/server/local-ops.test.mjs` | `69C5ACCB9251276ED5CA79BA163C7AD2F7897EAAD5771B58F8789A75C8E95F18` |
| `tests/server/cloudbase-pg-production-factory.test.mjs` | `CF45695F69873E29307A4A55B6908D937C77E62BFDC2274DD3B2BFDB4B55047A` |

## 冻结版14文件最终独立复验

主控提供的91文件首轮全量结果为643测试计数：608通过、33失败、2条件跳过。这不是本独立角色执行的首轮命令。本角色按主控列出的全部33失败对应的14文件集合，在实现冻结后实际重跑，未改实现或旧测试：

```powershell
node --import ./tests/support/offline-network.mjs --test --test-concurrency=2 tests/server/async-storage.test.mjs tests/server/card-config-snapshots.test.mjs tests/server/cloudbase-pg-runtime-gateway-budget.test.mjs tests/server/cloudbase-pg-runtime-lock-budget.test.mjs tests/server/cloudbase-pg-runtime-sql.test.mjs tests/server/d3-cli-backup.test.mjs tests/server/d3-cli-flow.test.mjs tests/server/d3-core.test.mjs tests/server/d3-legacy-cli.test.mjs tests/server/d3-legacy-source.test.mjs tests/server/d3-rehearsal.test.mjs tests/server/d3-reverse.test.mjs tests/server/d3-source-lease.test.mjs tests/server/production-startup-diagnostics.test.mjs
```

退出码0，**93通过、0失败、0跳过**，111.807秒。首轮33失败对应文件的复验全部关闭。93包含父/子测试与新增反例，不能按33逐一相加或与首轮608相加推导新的全量总数。

| 复验组 | 实际结果及关闭依据 |
| --- | --- |
| 异步能力与历史快照 | 原能力/UI2扩展并集、旧快照原文与指针不变、损坏历史公开读取拒绝、健康分享继续可用，全部通过。 |
| gateway/lock/runtime SQL | 原36条生产写RPC在历史隔离库中的精确预算、ACL、函数体与调用后GUC恢复不变；池等待与锁错误重试边界、历史及UI2精确错误tuple和安全映射通过。历史fixture和新生产全集分别验证，不将旧36断言直接改成新总数。 |
| D3备份与迁移CLI | 实际子进程执行加密备份、恢复校验、全域迁移、验证、resume、目标归档、全量diff与回滚，均为合成SQLite/PGlite及私有临时文件，全部通过。 |
| D3核心/legacy源/反向恢复 | 冻结v1 DDL精确表/列/存储类型、合法完整v1快照、原文件与媒体字节、provenance/FD密钥/异常输入、33表映射、反向新改删及实际双SQLite恢复、两路回滚通过。原恢复器复用当前应用初始化而混入UI2 schema属于真实实现回归，现改为独立冻结v1 DDL；不能仅描述为旧测试错误。 |
| Windows源文件租约 | 本机实际租约、只读读取、禁止写/删/替换、已开写者、WAL/SHM/journal、心跳/陈旧proof、hardlink与目录junction反例全部通过。本次14文件没有条件跳过。 |
| 启动诊断 | 新readiness RPC接线后的配置、桶授权、readiness授权、管理员读/配置授权、网络分类、诊断脱敏和不初始化凭据等10项通过。 |

因最后的legacy `hasPoster`读取兼容变更涉及同一公开读取路径，本角色另以冻结版再次执行：

```powershell
node --import ./tests/support/offline-network.mjs --test tests/server/ui2-http.test.mjs
```

退出码0，**17通过、0失败、0跳过**，8.176秒。双库真实HTTP、预览范围/撤销/到期、私密数据、问卷持久化、软删除旧卡保留、解绑以及新PG命令重试均在最后冻结版重新通过。各轮有重叠，不累加为独立功能总数。

冻结版关键实现和测试SHA256：

| 文件 | SHA256 |
| --- | --- |
| `src/server/local-cards.mjs` | `3EF46D9228A2714672A2B66987CA115ACBC6F8B36C8CDFFCA502BAB407EB02BD` |
| `src/ops/d3/source.mjs` | `40F5FA090434F6587DD923742836E2C5F92B60945669BD965AE6D2582BB0108D` |
| `src/ops/d3/sqlite-v1-schema.mjs` | `36360374C66A401F5C0784E24E62CFFA6879C8A9EB56A64ED4C6480EABBBC95F` |
| `src/server/storage/cloudbase-pg/production-runtime.mjs` | `BAB82B06B6AC8612F6553EFF0B3E88299F4315D025C8C40BB1C4A88F3782D006` |
| `tests/server/ui2-http.test.mjs` | `AB103B83E266AFBC81521AE54A40FEDFC53217C52DD5EDEDD108872703BE2E87` |

## 结论与未验范围

冻结版阶段2新接口的临时SQLite和生产PG工厂/PGlite真实HTTP验收17/17通过；首轮全部失败文件集合的最终独立复验93/93通过，此前8文件复验80/80通过。PG详情错误状态、坏历史版本failclosed及D3恢复schema回归均已修复并复验；旧契约/fixture更新与真实缺陷分别记录。各轮首测结果保留追溯，没有将主控执行的全量结果算作独立测试，也不据此宣称重新执行过全91文件。

未操作或验证真实CloudBase、企微发送、生产迁移/回退、部署、微信原生/真机/二维码扫码和UI视觉；本轮只有服务端接口与隔离数据层验证。预览凭据服务可读/撤销/到期不等于二维码真机扫码已验。没有执行全仓测试，也没有进行阶段3/4客户端开发。主控全量首轮的条件跳过不由本报告自动转为通过；其中另一个文件受OS创建symlink条件限制，仍不能声称已验证，不能与本次已通过的Windows hardlink/junction租约反例混同。测试报告不替代人工验收、生产迁移审批或正式发布。
