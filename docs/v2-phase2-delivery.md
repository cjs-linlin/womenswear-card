# 阶段2：服务端与数据兼容交付

状态：**P2.1–P2.6本地实现与隔离验证完成，待用户验收。** 未部署；验收通过后再由用户明确启动阶段3。

## 实现范围

| 任务 | 实际能力 |
| --- | --- |
| P2.1 | 六模块惰性适配、模块/布局版本检查和片段合并；hero必显；英文副标仅管理员配置；旧五模块完整兼容资料保留，读取不迁移写库。 |
| P2.2 | v2模板按分组/组内顺序过滤、ID去重、全局displayLimit截断；空组删除后决定showTabs；零启用组使用默认容器。预览、发布、详情、咨询与媒体范围一致。旧v1分类/每类上限保留。 |
| P2.3 | v2问卷固定contact可见必填；按发布冻结版本校验，隐藏题不可提交；v1历史规则继续解释。wechatId独立，未解锁不下发私密联系信息。咨询款式由服务端核验并冻结。 |
| P2.4 | 默认524288000字节；实际主文件/封面/源对象/待清理对象按唯一对象计量。原事务预留、提交转账、失败保留、GC确认删除后释放；未知commit先reconcile。视频全链16MiB，商家和平台新图片均实际尺寸/类型/≤300KiB校验，旧媒体仍可读。 |
| P2.5 | 货品和模板墓碑；旧分享保留。管理员代建保存不自动同步旧卡，批量逐项稳定回执及冲突检测；只读短期预览、撤销/过期和媒体白名单；解绑撤销旧owner会话；审计SQL分页，运营备注仅管理员可读。 |
| P2.6 | SQLite/PGlite领域及正式生产工厂、真实HTTP隔离回归；非空旧发布、身份/开通码/有效期/企微密钥绑定/旧outbox迁移对照；readiness反例及故障注入。最终结果见下方验证记录。 |

## 数据与迁移

仅新增以下迁移，顺序固定；没有执行真实迁移：

1. `20261211100000_card_ui2_content.sql`：首页、配置、问卷、联系及货品墓碑。
2. `20261211101000_card_ui2_cards.sql`：分组、五元新发布身份、冻结问卷、咨询及模板墓碑。
3. `20261211102000_card_ui2_media.sql`：唯一对象账本和原媒体事务配额。
4. `20261211103000_card_ui2_admin.sql`：代建回执、只读预览、解绑和审计。
5. `20261211104000_card_ui2_runtime.sql`：新RPC、生产readiness、旧配置保护与工作台墓碑过滤。

PG新增三张应用表 `ui2_media_objects/ui2_admin_requests/ui2_content_previews`，应用表共24张；公开只新增 `card_ui2_v1_read/command` 两个RPC，数据库公开RPC总数81。旧RPC与无版本DTO保留，新功能显式分支；生产入口直接检查新的完整迁移、签名、表及权限清单。旧数据库不会被新服务误判为就绪。

广回归另修复旧D3工具兼容：恢复候选与合成fixture固定使用v1纯DDL，不再跟随应用建表升级；旧源表/列、ACL、只读、provenance和恢复后哈希校验保持严格，带未知UI2表/列的源仍拒绝。这是旧工具的格式保护，不代表已执行真实迁移或回滚。

旧发布canonical四元身份不变；新UI2发布使用 `[snapshot,contact,questions,cardName,questionnaireSchemaVersion]`。内容版本号和发布协议前缀不是同一个版本号。已有快照、分享token、hash、指针不因启动或惰性读取发生变化。

回退边界：停用UI2新写入口，保留双版本读能力与新增列；不删除新增列/表、不重写旧快照，也不把新数据交给无法识别它的旧二进制。本轮只在临时库演练，没有线上回退操作。

## 新接口契约

所有商家接口仍要求该账号的有效owner会话；管理员接口要求原Cookie及写入Origin检查。预览凭据不授予owner/admin身份。

| 方法与路径 | 关键输入/行为 |
| --- | --- |
| `GET /api/merchants/:m/company/home` | 返回schemaVersion、dataVersion、home、assets；不会回写适配结果。 |
| `PUT .../company/home/modules/:key` | `{expectedDataVersion,module}`；只保存目标片段，过期版本409。 |
| `PATCH .../company/home/layout` | `{expectedDataVersion,moduleOrder,visibility}`；hero不可关闭。 |
| `GET .../company/contact?schemaVersion=2` | 独立wechatId；默认旧DTO保持。 |
| `PUT .../company/questionnaire` | v2明确传`schemaVersion:2`；contact必须可见且必填。 |
| `GET .../media/usage` | usedBytes/reservedBytes/limitBytes/availableBytes/reliable。 |
| `DELETE .../catalog/products/:id` | 软删除；不影响旧发布副本。 |
| `DELETE .../cards/templates/:id` | 模板墓碑；旧链接可读，禁止新发布。 |
| `GET /api/admin/merchants/:m/content` | 管理员代建资料、版本、用量与内部备注。 |
| `PUT .../content` 或 `.../content/save` | requestKey、expectedDataVersion、resource、payload；同键异内容409，保存不触发同步。 |
| `POST .../content/batch` | 最多50条items，每行独立clientItemId/requestKey/版本/资料，返回逐项成功或错误。 |
| `POST .../content/batch/status` | requestKeys查询已持久化回执，失败项无成功回执。 |
| `POST .../content/media` | 管理员媒体上传，使用相同门禁与账号额度。 |
| `POST .../content/previews` | expectedDataVersion、template、ttlSeconds（60–3600，默认900）；返回只读凭据和URL。 |
| `DELETE .../content/previews/:id` | 撤销预览。 |
| `GET/HEAD /api/content-previews/:token` | 固定草稿快照；无私密联系信息和内部备注；后续编辑不改该预览。 |
| `GET/HEAD .../:token/media/:id[/poster]` | 仅预览快照允许的媒体；撤销/到期一并失效。 |
| `POST /api/admin/merchants/:m/unbind` | 可指定appId；撤销会话、清除绑定，保留内容、群配置、旧分享和开通码历史。 |
| `GET /api/admin/audit` | merchantId、before、limit（1–100）；稳定ID倒序、total、nextCursor，真正SQL分页。 |

`resource`允许company/profile/contact/questionnaire/home.module/home.layout/product/uiConfig/internalNote/mediaLimit。对外分组归uiConfig.catalogPublicGroups；英文副标归uiConfig.homeModules。原配置接口修改旧字段不会擦掉UI2配置。新预览服务交付的是凭据与可读取URL，二维码展示和客户端承接页属于后续界面阶段。

## 验收时核对的业务点

以下接口行为已经由隔离自动化验证，用户主要核对是否符合业务预期：

1. 两处同时编辑同一版本：先保存成功，后保存返回409；重复请求返回原回执，不多录一款。代建保存后旧名片仍保持原内容。
2. 对外组顺序、组内顺序与全局N生效；同款可被多个组引用但总数只计一次。截断款不能通过详情/媒体URL访问。
3. 老名片/开通码/到期/企微绑定逐值保留；删除模板或当前货品不会撤销旧分享。解绑仅撤销owner身份，重绑仍须有效开通码。
4. v2缺少contact无法解锁；问卷随后修改不改变已发版本；合法持久化后通知失败仍保持解锁。空wechatId不被电话填充。
5. 达到额度后新上传在写对象前被拒绝；主图成功、封面失败且GC失败仍占空间；确认物理删除后才释放。额度不足不阻止旧资料阅读。
6. 预览无私密联系方式/备注，不能凭预览码修改/发布/留资，撤销或到期后媒体也失效。审计翻页无重复或漏项。

不要求导入新小程序工程来验收后端。阶段3/4尚未改造业务界面；本轮没有微信原生界面、真机扫码或线上迁移验收结论。

## 验证与改动清单

本轮共71个源码/迁移/测试/文档文件，逐项见[改动文件清单](v2-phase2-files.md)。没有修改小程序/Web业务页面、旧SQL迁移或生产配置。原有未提交改动按开工前SHA基线保留，分支与HEAD均未变。

| 检查 | 实际结果 |
| --- | --- |
| 独立双库/API及相关8文件复验 | 80/80通过，0失败/跳过；包含真实HTTP17项，两库同场景。 |
| 完整91文件首轮 | 643测试计数：608通过、33失败、2条件跳过，耗时560秒；发现旧契约断言、旧故障注入入口和D3初始化真实兼容问题。保留原始日志，不表述为首轮全绿。 |
| 首轮所有失败文件最终独立闭环 | 14文件93/93通过，0失败/跳过；所有首轮失败均已通过合法契约调整或实现修复关闭。 |
| 历史快照/卡片/迁移最终增量独立审查 | 27/27通过；D3独立增量23/23通过，未发现未关闭阻断。 |
| 最新迁移与readiness反例 | 2/2通过（含完整非空v1对照与7类破坏）；精确账本、函数签名、权限、config/volatility，旧/新超时预算漂移均拒绝。 |
| 原PostgreSQL bootstrap条件用例 | 指定现有本地PGlite模块后补跑1/1通过。 |
| 语法、文本及改动边界 | 本轮58个MJS语法检查通过；CRLF感知的diff空白检查通过；活跃src禁用业务词扫描无匹配；旧迁移与前端文件SHA不变。 |

不同测试组存在重复覆盖，不能把计数相加当成独立功能数。唯一仍条件跳过的是Windows不允许创建临时文件符号链接的用例；没有据此声称该平台能力已验。

独立测试过程与最终版本见[报告](v2-phase2-test-report.md)。开工前与最终代码哈希、完整首轮日志见[证据目录](../tests/evidence/v2-phase2/)。没有访问真实CloudBase、发送真实企微消息、修改生产变量、部署或执行git commit/push/merge。

## 六项交付自检

- 范围：仅P2.1–P2.6与保护既有恢复能力所必需的兼容修复，阶段3/4未开始。
- 数据：历史原文/hash/token、开通码、精确到期、群绑定与密文/旧outbox对照通过。
- 权限：owner/admin/public/只读预览分离，锁后会话过期重验，内部备注不进入公开响应。
- 事务：内容CAS、回执重放、lead+grant+outbox及媒体预留/核销/GC异常通过。
- 运行：临时SQLite/PGlite与真实HTTP验证；没有执行本阶段以外的原生/视觉操作，UI视觉项不适用。
- 接续：文件清单、哈希、独立记录齐全，等待用户验收，不自动启动阶段3。
