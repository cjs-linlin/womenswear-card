# 8B-5 / B-6 业务接口与隔离验收

范围：`ethnic-takin-d0ggi8k3n6caca438`，SHARED PostgreSQL，仅 HTTP Data API / RPC。承接本地基线 `6a15b75e4b1addef2068937f64b812496d99fc04`，当前分支 `chore/cloudbase-pg-foundation`。

用户补充确认优先于原“本轮开放入口”的要求：本轮补齐接口和隔离测试，**8C 接好私有存储后才开放 PG 入口**；开发身份按 V1 生产禁用。实际能力为 **63 个业务方法 + 3 个明确策略拒绝**，不把拒绝算作 SQLite 开发模式等价实现。`createStore` / `createAdminAuth` 的 PG 分支仍在导入、文件和网络操作前拒启，默认 SQLite。

## 实现与接口

- 资料/目录 19 方法：原校验与默认值提取为纯函数；PG 保留 ASCII NOCASE、字面搜索、分类/标签/媒体归属、归档、选择顺序、稀疏 UI 和模块自定义标题。发布来源写入递增 `data_version`。
- 模板/名片 15 方法：单条数据库视图读取一致来源；Node 产生原递归 canonical JSON；发布/同步事务锁内独立重建完整 `[snapshot,contact,questions,cardName]`、验证来源/模板版本及 UTF-8 SHA-256。保留 `v2:`、legacy revision/指纹/旧链接和同内容复用；零 active 的同步直接返回 0/null，不读取无关损坏来源或产生 revision。
- 留言 4 与通知 5 方法：三档问卷、版本先验、动态错误原文、冻结题目和答案；lead/grant/visitor 续期/outbox/幂等记录同事务。通知使用原加密与 HMAC 限流算法，claim/发送/finish 分离，围栏防迟到结果，明确 retry 最多 4 次尝试；未知结果不自动重发。
- 媒体/平台二维码 5 方法：PG 仅存元数据和对象清单，显式注入 BlobStore。七条媒体字节路径在 MemoryBlobStore 中保存、读取真实 Buffer 并核长度/类型/SHA-256。公开媒体排除私有 QR，发布资产剥离 sourceMediaId，不因原图关联额外授予访问；仍保留独立选择普通图片的原契约。平台公开二维码只允许当前指针。
- 3 个开发身份命令 `listMerchants` / `redeemInvite` / `findMerchantForIdentity` 返回 `development_auth_disabled` 403；不新增开发身份表。缺少微信 AppID 的开发分支同样明确拒绝。

`createCloudbasePgBusinessFixture` 是显式测试组合入口，包含共享客户端、两层请求上下文、管理员 epoch、字节提供者和生命周期。HTTP 隔离桥只从已配置 AppID、Bearer / Cookie 摘要产生 actor；公开分享始终按 public 访问。会话签发只有真实登录交换成功后的服务端流程或显式合成夹具进入 service，上下文不能由业务 JSON 自报。关闭追踪所有已接受的嵌套请求、worker、finish 和实际底层 sender Promise；不启动新的 drain。

## 版本化迁移

历史基础和身份迁移、原错误 201 tuple 及其严格目录校验器保持原字节；旧 TCP stage 脚本继续废弃。

| 版本 | 内容 |
| --- | --- |
| `20261130120000_card_business_shared.sql` | 有界大请求、固定业务错误、只缓存引用的去重协议；配置变更版本触发器 |
| `20261130121000_card_content.sql` | 19 个资料/目录 RPC、23 个私有 helper |
| `20261130122000_card_cards.sql` | 8 个模板/发布/公开读取 RPC、11 个私有 helper |
| `20261130123000_card_engagement.sql` | 11 个留言/通知 RPC、16 个私有 helper |
| `20261130124000_card_media_interfaces.sql` | 6 个媒体元数据/授权 RPC、3 个私有 helper |

组合目录预期为 21 张应用表、63 个公共 RPC、82 个私有函数、7 条应用迁移记录。新增目录先精确核验函数定义摘要/签名/角色检查/ACL/搜索路径/波动性及唯一配置触发器，再仅移除这些明确增量交给原基础与身份校验器；未知函数、重载、触发器、约束或权限漂移仍失败。

配置触发器补齐 B4 旧 configure RPC 的来源版本递增，不重写已应用 RPC：仅 `scene_type` / `expire_at` / `ui_config` 实际变化时取 `GREATEST(NEW.data_version, OLD.data_version+1)`，已有显式递增不会双增。

## 实测记录

最终独立离线全量 **364 项：363 通过、0 失败、1 项原 Windows 符号链接权限跳过**。原 301 项与新增 63 项均符合预期；171 个冻结文件运行前后无变化，58 个旧测试/迁移/契约文件原字节不变，5 个 SQLite 模块的 111 个 SQL 字面量按顺序与基线一致。见[独立测试](../tests/evidence/step8b56-complete-20261130/independent-tests.md)及[独立审查](../tests/evidence/step8b56-complete-20261130/independent-review.md)。

目标真实 HTTP 主流程 8 组、261 次 RPC 通过，p50 92.02ms、p95 313.05ms、最大 2594.29ms；这些是本次合成样本，不是容量或服务等级保证。

- 8 并发发布只有同一 revision/分享；8 并发留言对应 1 lead/1 outbox；两独立 worker 仅模拟发送一次。同步与提交竞态保持完整旧事务或版本 409，历史题目快照保留。
- 真实 20,000 个选择 ID 请求共 1,561,581 字节通过；该场景为 1 个有效商品加 19,999 个保留的失效选择，不能声称已验证 20,000 个满内容商品发布。
- required/optional/off、预期版本、私有 QR 授权、跨户引用、平台二维码、未知响应同 E 重放及异参冲突均通过。两个绑定共享同一 HMAC 接收群，20 次通过、第 21 次 429；本阶段显式冻结合成逻辑时钟，真实 sender 始终为 0。
- 真实 SQL 子事务观察到 lead、grant、visitor 续期、outbox、去重记录后再抛 PT409，整组全部回滚；legacy 指纹/revision/旧链接复用的合成克隆也在证明后全部回滚。两种低角色 claim 在 SQL 中明确拒绝；不冒称持有有效低权限 JWT 的 HTTP 联调。
- 两连接见证：事务内 8 个样本均为当前库 `selfHeld=true/granted=1/waiting=1`；独立 HTTP 最后一次调用等锁 8092.94ms 后 `allowed=false`，恢复合成账号后 `allowed=true`。管理通道先前两次采样未捕获窗口的记录保留，没有将它们算作通过。
- 五条迁移均 Task Succeed；七份远端 SQL 与本地只相差已知末尾单个 LF，平台账/应用账各 7 条。精确 manifest 清场后 **21 张应用表逐表 0、PG 桶 0、完整 catalog 与实测前逐值相同**。

完整脱敏结论见[云验收](../tests/evidence/step8b56-complete-20261130/cloud-verification.json)。管理通道操作只涉及合成夹具；没有打开真实 SQLite、重启现有服务、创建私有桶或开通 CloudRun。

## 已落实的约束与后续边界

1. 网关无 DETAIL/HINT：新增业务错误只允许固定 `CARD_ERROR_V1` tuple，继续保留原错误码/状态/中文消息；原始 SQL/鉴权诊断不透出。写操作不自动网络重试；同 E 显式重放冻结原参数，异参冲突。发布未知结果后若来源又改变，保持原参数并返回来源冲突，不自动生成另一次发布；开放入口前补受控的发布结果对账/恢复途径，本轮不宣称可自动恢复首次丢失的链接响应。
2. PostgreSQL 等锁后的读取：需要等待锁后重新读取绑定/停用状态的公开通知/留言 RPC 使用 VOLATILE。STABLE 使用语句起始快照，刷新逻辑时间不能刷新它的 MVCC 视图。Node 描述符仍为 read、无自动重试。[PG 官方说明](https://www.postgresql.org/docs/17/xfunc-volatility.html)
3. 发布真实性边界：SQL 验完整四元组与原文字节哈希，可信 Node 保证 JS 的递归规范顺序；JSONB 等值不能证明字节排序，PG `jsonb::text` 不替代 `v2:` 算法。
4. 报文上限：保留 20,000 选择、160 字 slogan、20 张简介/作品媒体及合法的 181,520 资产聚合上界。[解析容量下界](../tests/evidence/step8b56-complete-20261130/capacity-analysis.json)显示：20,000 个商品的 1,000 字中文说明和 30 个 40 字标签，仅字段内容已达 127,200,000 字节；当前信封两份规范文本至少 254,400,000 字节，还未计 ID、结构和资产。官方通用错误说明将其他请求上限列为 100MB，因此存在明确的大内容协议风险；本轮较小选择报文成功不能证明该最大组合可承载。**开放入口前需补大内容原子传输设计及目标验证**，不擅自降低产品上限或拆成部分提交。[官方报文限制](https://docs.cloudbase.net/error-code/EXCEED_MAX_PAYLOAD_SIZE)
5. 媒体补偿：finalize 派发后，任何一次 4xx 都不能证明此前同 E 没有提交。不得据此删除字节；保留至权威元数据/引用核对后回收。当前仅测试内存对象，真实提供者、孤儿清单与受控回收在 8C 完成。
6. 真实私有桶、对象传输、正式 PG 工厂、生产 HTTP 服务、真实 SQLite 导入、CloudRun、真实微信登录和 WeCom 发送均未启动。

## 8C 与 8D-1 准备清单

8C：明确私有 pgstore 桶/地域/ACL 与服务端权限；实现 BlobStore put/get/remove 的受控提供者、对象不可变键与校验、上传清单/未知结果 reconcile/引用保护回收；验证原图/裁剪/可选封面/平台与联系 QR 七条真字节路径、旧 URL 和撤销授权。先合成对象完整验收和恢复演练，再单独开放 PG 工厂；不导入真实 SQLite。

8D-1：准备容器构建、生产 HTTP 入口与健康探针、端口/优雅停止/资源超时、服务端 Key 与 WeCom 解密密钥的秘密注入、AppID/Origin/Cookie/跨域配置、日志脱敏及 worker 拓扑。现有本机服务的回环/Host/生产拒启保护保留；不直接删除保护用作生产部署。首版限流/worker 多副本行为需先明确，容器配置不等于开通 CloudRun。
