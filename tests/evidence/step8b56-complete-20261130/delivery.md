# 8B-5/B-6 交付

已按用户补充确认完成本轮：**63 个业务方法与隔离验收，3 个开发身份方法明确生产策略拒绝；PG 正式入口继续关闭，SQLite 默认**。真实私有存储与入口开放留 8C；未推送、合并、打开真实 SQLite、重启现有服务、开通 CloudRun 或真实发送。

分支 `chore/cloudbase-pg-foundation`，前置基线 `6a15b75e4b1addef2068937f64b812496d99fc04`。本文件随本轮唯一交付 commit 存档，具体 hash 由 Git 历史及交付回复提供。

## 变更

- 五条已应用迁移：`20261130120000_card_business_shared.sql`、`20261130121000_card_content.sql`、`20261130122000_card_cards.sql`、`20261130123000_card_engagement.sql`、`20261130124000_card_media_interfaces.sql`。完整目录21应用表、63公共RPC、82私有函数、双账7条；历史两版及原校验器不改。
- 新增业务 bus/有限错误扩展/组合registry与fixture/严格目录契约，Content、Card、Engagement、Media适配器与各域registry/目录契约，四份纯domain规则；SQLite原SQL与事务保留。local-server只增显式隔离上下文桥，默认保护不变。
- 新增7份自动测试、2份支持文件及3份手动云验脚本；现共53测试文件。完整路径与SHA见[变更清单](changed-files.json)；本轮没有新增废弃脚本，旧`001-card-stage.sql`仍为此前已标记的废弃原型，未改写或部署。
- [实施与后续准备](../../../docs/cloudbase-pg-business-verification.md)、V1方案、项目记忆/里程碑/索引及存储说明已同步。

## 验证

[最终独立全量](independent-tests.md)：364项，363通过、0失败、1项原Windows符号链接权限跳过，205017.7976ms。原301项与新增63项全部符合预期；171冻结文件无运行期漂移，58旧测试/契约原字节，111条SQLite SQL字面量保持原顺序和内容。原测试生成的PNG/JSON已保留本轮副本并恢复旧原字节。三轮记录保留：第一轮只有新harness重复close的after-hook失败，修幂等close后通过；随后补R7并重跑最终完整候选，未放宽任何原断言。

[独立审查](independent-review.md)：R1～R7全部关闭，覆盖媒体未知结果补偿、等锁快照、通知同E密文/rateKey、关闭错误与排空、合法容量、发布未知结果后的原参数保持。手动云验脚本另有独立正常/失败finally/见证精确清场审查。

[真实云验收](cloud-verification.json)：8组261次主业务RPC全部通过，p50 92.02ms/p95 313.05ms/最大2594.29ms。8并发发布复用同版本同链接，8并发留言只有1 lead/1 outbox，两个worker模拟单次投递；三档问卷、版本、归属、快照真实性和重放/冲突符合原契约。两个绑定的同接收群20次通过、第21次429，显式冻结合成逻辑时钟。

真实SQL在观察lead/grant/visitor续期/outbox/去重记录已写后抛PT409，完整回滚；legacy旧revision/指纹/分享复用在证明后全部回滚。两连接见证8样本均当前库持锁1/等待1，独立HTTP最后调用等8092.94ms后拒绝，恢复合成账号后允许。低权限为SQL claim拒绝证据，未冒称有效低权限JWT HTTP联调。

五条迁移均Task Succeed；远端七份SQL与本地逐字节一致或仅省末尾单个LF，不能把平台空checksum称为checksum匹配。清场按已登记实体归属与operation/requestId/requestHash三元组精准删除，无TRUNCATE/CASCADE。**最终21表逐表0，PG桶0，完整catalog与测试前逐值相等，双账7条保留**。

打包检查：`.private/`、`.tmp/`及真实数据库均未暂存，实际Key及签名未出现在公开候选/索引。`git diff --check`只有已部署迁移中的行尾空白和原函数机械提取保留的末尾空行提示；为保持已验原文/迁移摘要不重写这些字节，没有将该格式检查记成通过。

## 开放门槛与下一步

媒体七路径已在明确注入的MemoryBlob中验证真Buffer/摘要/授权；真实私有桶、provider与孤儿reconcile/回收仍待8C。finalize派发后任何4xx都不直接删除对象，避免删掉此前已提交但丢响应的对象。

20,000选择实测报文1,561,581字节，只有1个有效商品与19,999个保留的失效选择。不能据此声称满20,000商品发布已验。[容量下界](capacity-analysis.json)显示合法满说明/标签组合的两份规范文本至少254,400,000字节；开放前还需补大内容原子协议与目标容量验收，不擅自减少产品上限。

8C准备私有桶/ACL、服务端BlobStore、不可变对象键与校验、上传清单/权威reconcile/引用保护回收、七条真实字节链和恢复演练。8D-1准备生产HTTP入口、容器/健康检查/优雅停止、秘密注入、Origin/Cookie/日志和worker拓扑；配置工作不等于开通云托管。实际迁移真实数据、正式开放和部署仍另行启动。
