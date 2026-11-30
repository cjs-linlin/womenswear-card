# 第5B独立操作测试

**结论：当前候选 A–P 独立实测通过，未发现本轮业务阻断问题。** 范围限于已授权的三个修复及直接回归，不代表正式迁移、原生微信、真机或上线验收通过。

- 测试者未参与本任务实现、分析或复审；本轮只写独立证据目录，另获准重跑同 step5b 的编译与映射产物，没有改业务源码或测试断言。
- 受测版本：`feat/miniprogram-scenes`，HEAD `5377924f9763c24d02db00a92715a71c493a90c1` 加现有差异。候选 SHA-256 `b5544849178c8e9ba3bd7ab886b6a58c47eef4d8ffcf6c8dbd519c4914762620`。执行前后109份源码均与 candidate 完全相符，见 [候选核验](candidate-verification.json)、[最终汇总](results.json)。
- Windows、Node `v24.19.0`。先自行读取6个测试、fixture/harness、服务启动入口、编译器和无头浏览器 helper，见 [逐目标隔离核查](isolation-audit.md)。

## 实际执行

| 执行入口 | 本角色实测结果 | 证据 |
| --- | --- | --- |
| `node --import ./tests/evidence/step5b-20261130/independent-test/isolation-preload.mjs --test --test-concurrency=1`，显式6文件列表见 results.json | **39项、39通过、0失败、0跳过**。含13项真实隔离 HTTP/小程序 Page 读写检查，其余为 store、配置和纯Page检查。 | [完整独立日志](targeted-independent.log) |
| `node tests/evidence/step5b-20261130/compile.mjs` | 官方离线WCC 14 WXML、WCSC 15 WXSS、Node 24 JS语法全部成功；53份编译源哈希与候选一致。 | [编译日志](compile-independent.log)、[编译结果](compile-results.json) |
| `node --import ./tests/evidence/step5b-20261130/independent-test/visual-runtime-audit.mjs tests/evidence/step5b-20261130/visual-check.mjs` | **8张截图**：320/390宽×普通、长名、缺名详情及整卡预览；0运行异常、0横向溢出。已逐张查看，名称正确、长名省略、返回按钮/标题/底部操作无明显遮挡，均保留非原生水印。 | [映射日志](visual-independent.log)、[结果及截图列表](visual-results.json) |

首次同一子集在沙箱内为26通过、13项 `connect EACCES` 环境阻断，见 [原始日志](targeted-sandbox.log)。随后对已自行核实且加运行守卫的窄范围子集申请一次运行权限并获准，成功结果如上；没有重复复审者被拒的未证明全量请求。原始环境失败保留，不计为业务回归失败或成功。

## A–P验收矩阵

| 条件 | 实际步骤与结果 | 主要独立证据 |
| --- | --- | --- |
| A 场景冻结 | merchant发布后改personal，旧revision及完整投影不变；owner继续读当前配置。 | snapshots `A–E/scene`；scene-flows `H` |
| B tabs冻结 | 仅改导航文字，旧发布投影完全相等。 | snapshots `A–E/tabs` |
| C 模块默认冻结 | 仅改默认模块名，旧投影及显式模块title不变。 | snapshots `A–E/modules` |
| D 编号冻结 | 仅改showCode/codeLabel，旧投影不变，SKU仍保留可查。 | snapshots `A–E/code`；scene-flows `E` |
| E mode冻结 | 账号改off而旧卡仍required且锁定，未sync不改变旧卡校验。 | snapshots `A–E/mode`；scene-flows三mode链 |
| F cfg-only新版本 | 正文不变仅改配置，publish产生新revision/新链接，原链接不变。 | snapshots `F–J` |
| G 无变化复用 | 重复publish复用；JSON对象键序变化但语义相同仍复用；legacy等价回认不换链接。 | snapshots `F–J`、`K/G` |
| H refresh语义 | 记录DB原selection，refresh后逐字不变、旧链接/投影不变；实际Page重载确认旧版。 | snapshots `F–J`；local-cards；scene-flows `H` |
| I sync范围/计数 | cfg-only sync正确updated=1，重复同版为0；实际HTTP同步保留token，只刷新active目标卡。 | snapshots `F–J`；local-cards |
| J 多主体隔离 | 不同商户/模板卡投影保持；跨账号操作拒绝，inactive卡不被sync。 | snapshots `F–J`；local-cards；scene-flows隔离链 |
| K legacy迁移 | 自建库删cfg后关闭重开，固化当时有效配置，保留正文/媒体/私有revision/ID/旧指纹；重启/GET不增publication。partial已知字段优先，写失败与5类损坏事务回滚。 | snapshots四组K测试（含5子用例） |
| L 前台sync | 停留前台off→required可打开问卷；旧POST只发一次并刷新/保留兼容草稿，第二次显式提交才写1条线索。required→off不自动重提；迟到POST/gallery无污染；连续QR冲突有限停止。 | card-version-consistency共9项L相关检查 |
| M 三mode一致 | required校验后持久化解锁；optional公开且可提交；off无问卷且拒提；Page与HTTP/DB结果一致。 | snapshots `M–O`；scene-flows三mode链；local-leads |
| N grant/QR版本 | 旧v的contact/QR返回409，当前required无新grant时QR403；旧grant不跨revision，迟到成功POST不解锁新版。 | card-version-consistency `N`及`L/N`；local-leads |
| O 停用/到期 | owner工作台清理/拒绝；旧公开卡按历史契约仍可读；inactive卡公开/媒体拒绝。 | snapshots `M–O`；local-cards；scene-flows生命周期链 |
| P 详情标题 | 实际owner Page从API取作品名，编辑/草稿预览使用当前名；缺名回退“内容详情”。整卡保留“预览名片”；8张运行映射截图全部实际查看通过。 | card-version-consistency `P`；[普通详情](detail-320-web-map.png)、[长标题](long-detail-320-web-map.png)、[缺名详情](empty-detail-390-web-map.png)、[整卡预览](whole-card-390-web-map.png) |

## 副作用、清理与缺口

成功回归动态守卫记录：28个新SQLite目录均已删除，15次 `port:0` 回环服务均已关闭，440次HTTP只向同进程自建服务；0违规目的地、0遗留端口/目录。首次环境阻断所建资源同样清理完毕。原始逐进程记录在 `isolation-runtime-*.json`，汇总见 [results.json](results.json)。只写合成身份、资料、问卷、媒体、模板、名片和线索；没有通知绑定或真实收件地址，无真实外发。

映射仅启动1个全新无头Chrome，静态服务port0、调试端口从新profile的DevToolsActivePort取得。进程退出码0、退出时不存活，自建profile删除，见 [浏览器运行审计](visual-runtime.json)。未接管任何现有桌面、浏览器、IDE或微信窗口，未请求8787/9420。

本角色未独立重跑全部26文件/140项。主控提供的139通过、1可选PG跳过属于主控结果，不能代称由本角色执行。未验证真实数据库迁移、真实微信登录/绑定/转发/通知、CloudBase/PG、原生/真机及生产部署。旧cfg缺失时仅验证迁移时固化，不能还原未知的发布当时配置。官方离线编译及网页映射均不等同微信原生运行。
