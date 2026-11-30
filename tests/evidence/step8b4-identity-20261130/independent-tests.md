# 8B-4 独立全量测试报告

- 角色：未参与实现的独立测试者；本轮仅运行测试、只读核验及产出报告，未修改源码、既有测试断言或 skip。
- 项目：D:/AI-Workspace/Projects/服装平台；分支 chore/cloudbase-pg-foundation；HEAD 7d3027dc08d207c7ba01aeb25bf7f7cb262e4b97。
- 开始：2026-11-30T19:51:44.7278842+08:00；结束：2026-11-30T19:54:06.0408988+08:00。受测为主控冻结的 fresh-clock 修正版。
- 结论：**301项，300通过，0失败，1项原Windows文件symlink权限条件跳过；46文件，exit 0。** node:test耗时140653.2706ms，外层记录140715.1217ms。
- 原42文件264项保持263过/0失败/1原跳过，原221适用项全部保留；本轮4新文件为33顶层+4子项=37项全通过。

## 环境与可复现命令

Windows 10.0.26300；PowerShell 7.6.9；Node v24.19.0；npm 11.17.0；PGlite 0.5.17；Chrome 158.0.8127.38（只读取可执行文件版本信息）。本轮有界测试的提权已获准，用于本机回环服务和新临时无头Chrome；没有操作既有浏览器、桌面或服务。

```powershell
$env:CARD_PGLITE_MODULE=(Resolve-Path '.tmp/step8b-test-deps/node_modules/@electric-sql/pglite/dist/index.js').Path
$files=@(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @files
```

实际由tester-run.ps1执行等价命令，并按行保存原始UTF-8输出。test-files.txt保存完整46文件清单。Node preload先于测试载入，仅允许回环TCP/本地IPC；独立探针确认example.com:443在调用原始Socket.connect前同步抛出OFFLINE_NETWORK_BLOCKED，没有发出外连。浏览器只新建临时配置，以headless模式运行并禁用background-networking，不连接已有用户配置。

## 关键验收实测

| 验收条件 | 实际步骤与输入 | 预期与实测 | 证据 | 结果 |
| --- | --- | --- | --- | --- |
| 增量迁移与完整目录 | 内存PG应用基础层及本轮迁移，检查19RPC、23helper；碰撞、ACL/函数体/重载漂移及迁移末尾失败注入 | 42函数与guard/权限精确匹配；foundation不变；末尾失败完整回滚 | independent-tests.log；cloudbase-pg-identity-sql.test.mjs | 通过 |
| 身份能力与正式工厂边界 | 显式fixture调用66方法，核对15完成与51拒绝；原async-storage正式工厂拒启回归 | 不做SQLite回退、不伪装未实现能力；两PG正式工厂保持拒启 | independent-tests.log；identity-adapter及async-storage测试 | 通过 |
| 管理员认证契约 | pure helpers、原SQLite HTTP/Cookie/Origin/Map限流、PG双factory/epoch/CAS/KDF中轮换 | 同一AdminAuthError及原中文/状态，旧会话和过期epoch拒绝，KDF并发释放正确 | independent-tests.log；admin-core/adapter/admin-auth*测试 | 通过 |
| 当前时间与排队过期 | 对owner与admin故意延迟传输；在全局锁中等待后执行50ms会话写入；检查商户显示时钟推进 | 延迟后过期读取或写入拒绝，owner identity/merchant均未新增；已到期isExpired及时反映 | independent-tests.log的transport/queue/fresh wall-clock条目 | 通过 |
| 共享合成scenario端到端 | 使用同一cloud scenario经真实内存SQL、decoder、adapter执行10组；8方同码与同身份异码竞态；精确清场 | 同码1成功/7个400；同身份败方409且败方码未用；晚失败业务/审计/op均回滚；21表0行、双版本账保留 | independent-tests.log；cloudbase-pg-identity-integration.test.mjs | 通过 |
| 会话、跨AppID与幂等重放 | 明确owner参数、并行/嵌套ALS、同信封重放、fresh授权复核、失效/撤销与商户停用 | actor不串扰，原秘密只在内存信封返回，权限变化拒绝重放，数据库仅摘要和脱敏result | independent-tests.log；identity-adapter/sql测试 | 通过 |
| 联系方式与运维审计 | 省略/null/替换/保存空对象/default边界；插入500审计与非零媒体/队列夹具后查询 | 不误回退默认；原Unicode校验；审计保留500/返回20及PG实际存储统计 | independent-tests.log；admin-core/sql/原platform-contact测试 | 通过 |
| 旧业务完整回归 | 所有原42文件：账号、媒体、内容、发布/同步、问卷、通知、本机备份恢复、异步门面与HTTP | 原264项263过/0失败/1条件跳过；原221适用项未回退 | independent-tests.log；test-files.txt | 通过，保留原条件跳过 |
| 真实网页操作与画面 | 4个新隔离无头Chrome、临时SQLite端口0；登录/退出/会话恢复、场景配置、开通联系方式 | 4个suite case均过，内部104检查步骤、24截图，浏览器异常0；不是生产PG工厂UI验收 | 原浏览器结果JSON、independent-tests.json | 通过 |

## 截图实看

已实际读取并查看本轮生成的3张图（图像SHA见independent-tests.json）：

- admin-authenticated-1440.png，1440×900：列表和导航、按钮对齐正常，无横向裁切。
- unified-contact-expired-390.png，390×900：过期后抽屉关闭，仅空登录表和过期提示，无旧联系方式残留。
- scene-regression/drawer-bottom-320.png，320×844：窄屏字段、滚动区域与固定按钮完整，无明显重叠或横向溢出。

其余浏览器布局断言涵盖1440/980/390/320宽度。截图路径仍为既有tests/evidence历史目录，属于旧测试固定输出；24张图测试前后SHA均同，不因本轮重写而更改历史内容。

## 版本与证据封存

- 逐文件SHA256范围：src/server全部文件、tests/**/*.mjs、cloudbase/migrations及verify；不含evidence图片/JSON、外部docs与.tmp输出。共155文件，前后聚合SHA均为 087e36b5e5ecf4a30ea4dd77ad662cef3bc0a5d4afd8265c0fa12d48b7d9e0ea，变化0。
- 与主控candidate.json重合的155文件全部一致；主控另计cloudbase/README.md，故主控156与本报告155是范围差异。
- git diff未发现任何已跟踪测试.mjs变化；原断言/skip未修改。日志为316行、32950字节、UTF-8有效，SHA256 48133a7dfa2535c23ab47d9bd9215565b3acffc5ca8f0cff52f95b93519f40f2。
- 原始完整日志：independent-tests.log；统计：independent-tests.json；版本/命令：tester-environment.json；运行退出信息：tester-run-result.json；代码与历史证据前后manifest见对应tester-*-sha-*.json。
- 唯一被固定路径测试覆盖且字节变化的旧tracked文件：tests/evidence/step8a-20261130/unified-contact-auth-results.json；本轮SHA 2b28b9884dde057537aeeb23fdc564ed6956faed72a36b098aedc2acfeec46ec，之前SHA 1cf89b523974255011de8a95c767f5927b94ad91509eded55f4a303ce66a9447。已通知主控先保存本轮副本再恢复旧字节，测试者没有删除或恢复。其他tracked历史证据SHA不变。

## 失败、跳过与能力限界

失败0，无失败诊断或修复。本轮没有修改源码、新旧测试或跳过断言，没有commit/push/merge。

唯一跳过为原测试「independent symbolic-link business alias is refused when the test platform permits file symlinks」；Windows不允许新建临时文件symlink。其余hardlink/direct alias、foreign DB无写入等原检查均通过。此项不得算通过或删掉。

PGlite执行的是真实PostgreSQL/WASM SQL和事务；离线fixture不能证明目标SHARED CloudBase的网关行为、有效低权限JWT或live并发/清场。云阶段由主控另行执行。本报告未读.private，未接触真实SQLite或个人资料，未外发微信/群通知，未重启现服务，未进行云写、云托管、原生或真机操作。UI回归仍走现有SQLite正常入口；B4仅显式PG fixture完成15/66方法，其余51及正式PG factory受控拒启，不据此宣称生产完整PG就绪。
