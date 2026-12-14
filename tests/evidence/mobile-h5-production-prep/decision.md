# PG 手机工作台独立裁决

日期：2026-12-14。角色：L3 arbiter；指定基线 `feat/mobile-merchant-h5 / 836611c`。输入：任务说明、A/B完整报告及本文列出的源码。仅写本文，无正式代码变更、数据库/云/桌面操作；没有执行测试。个人偏好指定文件实际不存在，已读软件开发技能、长期开发偏好、arbiter角色、工作区/项目AGENTS及项目索引/记忆。本文是可立即实施的技术裁决，不重复请求本轮已授权的确认。

## 裁决

采用A的 **三个窄RPC（auth/read/command）**，结合B的全局事务锁、严格旧入口封闭和兼容新schema的回滚方案。两个RPC亦可正确实现，但会将登录KDF桥接、真实admin凭据操作和手机内容写入混为command；三个固定入口更易审查，代价只有一个RPC及其严格描述符。复用原业务表和snapshot语义，不复制业务库，不把手机升级为service/admin/微信owner。

三项均属于本轮完成范围：访客预览、hero常开、完整PG手机适配。前两项由主控已安排独立实施；不因此跳过后端hero兼容回归。禁区：任何旧迁移字节、旧发布快照、`src/miniprogram`和`mini-formal`、生产/线上库/真实发送、merge/push。已授权隔离迁移、测试和本地commit。

## 独立核验与取舍依据

- `storage/contracts.mjs:53`：完整21方法MOBILE组已经存在；`business-runtime.mjs`只组合MERCHANT/UI2/UI3，specialized不能补未声明方法。必须扩展组合和完整性断言。
- `identity-adapter.mjs:actorCopy`、`business-bus.mjs:actorValue`及identity迁移的`identity_v1_context`均精确拒绝mobile。必须三处一致升级；仅HTTP查session无效。
- `20261211100000_card_ui2_content.sql`的内容写入同时含授权、行锁、CAS和DML；`20261211104000_card_ui2_runtime.sql`分派含问卷/config/admin/cards。广泛放宽ui2_authorize/content_v1_owner会扩大手机权限，否决。
- UI2 command现有全局锁→fresh_context→鉴权→journal replay顺序可复用。继续采用现有`pg_advisory_xact_lock(8042026113001)`，避免新手机命令与旧商家状态/业务路径使用不同串行化边界。
- `20261201091000_card_media_runtime.sql:media_v2_principal`在media_v1_owner后仍直接读取微信owner。必须实现独立mobile principal，不能只放行第一层。
- `production-runtime.mjs`readiness精确81RPC/24表/UI4迁移向量；新schema必须升级两端完整契约，不能放宽为“大于等于”。
- Dockerfile未COPY mobile-web；dockerignore还缺merchant-login.js。源码能开/m不等于镜像可用。
- 本次读取`src/server/local-mobile-merchant.mjs:14`仍见allowHeroHidden:true；实施汇总时必须核对最新工作区，不把前端锁定等同服务端兼容已经完成。

## 冻结接口

公共RPC仅三个，均SECURITY INVOKER、固定search_path=pg_catalog,pg_temp、assert_service_role、仅service_role EXECUTE；该角色仅服务器传输权限，应用actor独立。

| RPC | p_args与操作 | actor |
| --- | --- | --- |
| card_mobile_v1_auth(p_context jsonb,p_args jsonb,p_request jsonb) | 严格{operation,input}；credentials.summary、credentials.set | 真实admin |
| 同上 | login.prepare、login.commit | public，仅后端调用 |
| 同上 | session.get、session.logout | mobile |
| card_mobile_v1_read(p_context jsonb,p_args jsonb) | 严格{operation,input}；products.list/get、categories.list、home.get、contact.get、media.usage/ref | mobile |
| card_mobile_v1_command(p_context jsonb,p_args jsonb,p_request jsonb) | 严格{operation,input}；products.save/archive/delete、categories.save/delete、home.module.save、home.layout.save、contact.save | mobile |

响应统一严格`{schemaVersion:1,operation,value}`，value按各操作独立验证并映射现有MOBILE DTO；未知/额外键拒绝。auth只读操作p_request必须JSON null；写操作必须现有请求envelope。不能将三个RPC作为浏览器任意透传API。HTTP现有路由、Cookie与DTO保持。

mobile actor只能为`{kind:'mobile',tokenDigest:<64小写hex>}`。所有普通手机操作input禁止merchantId/appId/epoch/role；租户由摘要派生。admin凭据操作独立严格input允许merchantId。identity_v1_owner/content_v1_owner保持微信语义；旧UI2和其他通用公开业务入口显式拒绝mobile，包括journal replay之前；不靠深层偶然报错维持封闭。

login.prepare仅向Node返回verifier、epoch、merchantId；不得进入HTTP响应/日志。Node在事务外复用同一scrypt参数、dummy KDF、4并发限制及手机校验。login.commit input仅包括phone、expectedEpoch、expectedVerifierDigest、新tokenDigest以及确有需要的previousTokenDigest；SQL重新读取verifier并比较其摘要。明文密码、原Token、verifier不得进入SQL参数/operation_requests。KDF成功才commit；commit事务内重查epoch/verifier/商家状态后签发固定30天会话。未知手机号/错密码同401及同成本。prepare/commit是持有后端PG密钥的内部协议，前端不能提供验证结果。

## 三份标准增量迁移及唯一所有者

旧迁移一字不改，固定新增以下文件并各自BEGIN/COMMIT、最后登记迁移：

1. `20261214010000_card_mobile_identity.sql`：credentials/sessions/featured_links三表及约束、索引、RLS/ACL；严格mobile context；session/authorize/错误helper；商家状态撤销触发器；auth RPC。credentials保存scrypt verifier+随机epoch；session仅摘要、epoch、created/expires/revoked，expires固定created+30天；links复合商家/产品FK及merchant/item唯一。
2. `20261214011000_card_mobile_content_media.sql`：私有已授权DML helper、旧UI2授权包装保留、新窄read/command、主打共享helper及产品/主页关联触发器、媒体mobile principal和现有媒体owner资源分支。只有本任务允许的共享内容操作提取；原问卷/config/profile等继续原权限与逻辑，helper不接收伪造actor。既有函数替换写在新迁移。
3. `20261214012000_card_mobile_runtime.sql`：完整mobile manifest、readiness最终函数/签名/触发器与索引合同、完整版本向量。预期84RPC/27应用表，但须迁移后实际catalog枚举核实；不得用预期数字代替检查。包含所有新helper和替换签名的精确ACL/proconfig检查。

这三份SQL由同一开发者拥有，防止并行修改同一授权/helper/manifest。JS运行时开发者只消费以上固定接口；第三人可独立做容器清单、测试及证据。若名字变更须主控先同步双方，不能各自实现别名。

## SQL不变量

所有写操作：全局事务锁→fresh_context→从token派生merchant→merchant行锁→credentials/session锁→最终鉴权→journal replay→业务DML→complete；旧状态修改路径亦须遵守相同顺序。KDF/对象网络I/O在锁外。只读跨对象异步返回前再次鉴权，防止blob读取期间reset仍发私有字节。任何HTTP预鉴权都不能替代最终SQL复核。

reset在同一事务更换epoch并撤销本商家全部session；手机号冲突整体回滚。merchants限定状态触发器同时观察OLD和NEW：OLD已停用/已过期或NEW停用/已过期就撤销，包括过期期间从未访问接口后续期的Token；启用/续期不恢复revoked。不要update revoke后RAISE并声称已落库；session.get用null/有限denied结果提交后由Node转401，或依状态触发器保证永不复活。TTL绝不滑动。

共享业务helper保持旧字段、CAS、媒体/分类/标签验证及dataVersion语义。手机产品省略sku/tagIds保留旧值，featured省略保持，创建默认false；分类固定category而非用户可选type。跨租户资源统一404/现有安全错误。

主打采用link驱动的共享SQL同步helper，产品限定UPDATE/DELETE触发器覆盖手机、旧微信、admin单条/批量/下架/软删；手机显式featured建立/移除link。主页featured编辑清理移除item的link，避免触发递归。先merchant锁，再product/link/home；一事务更新，30项满额整体409回滚。保留人工条目/顺序/enabled，不在重新上架时自动恢复。标题/首图/简介同步，简介按20 UTF-16单位且不留孤立代理项；SQL须实现等价规则，不能用字符数当UTF-16。禁止写publication/shared_cards或自动publish/sync。

hero在手机read、module/layout写及主打同步后始终true，兼容raw旧false；无需批量回填历史。其他五模块与旧数据保留。不可通过修改小程序解决。

## 媒体与JS交接

扩展media_v1_owner仅允许mobile在owner-kind资源分支以mobile_v1_authorize派生租户并核对manifest；media_v2_principal独立哈希域`['mobile',merchantId,credentialEpoch,tokenDigest]`。stage/commit/reconcile和重放均重新鉴权且比较principal。继续stage→私有PUT→完整SHA读取→commit/reservation/GC fencing；reset后commit拒绝，残留stage只由原真实维护worker处理。手机不驱动service维护，不开放platform上传或视频创建。image 300KiB、配额、sourceMediaId、qr/media归属维持SQL验证；已有factory视频可读。

JS开发范围：新增mobile-registry/errors/adapter及中立手机KDF/校验复用模块；identity/bus actor；runtime完整MOBILE组/方法覆盖断言；production client/BUS描述符与错误decoder；最终readiness版本；生产factory安装extension；production media controls新增mobileGetMedia并让mobile路由传controls。rawToken只在Node转摘要；ALS若已mobile必须与方法参数摘要一致，不从admin/service隐式切租户。精确/api/mobile路径读取唯一Cookie，login预认证public，总控凭据仍admin，微信/公开卡片路径不受手机Cookie影响。

media.ref只内部返回私有ref并校验本租户；GET/HEAD/Range/416均授权优先，网络/Range信号沿用现有预算。返回字节前再验session。浏览器不见objectKey/bucket/verifier/token JSON。生产媒体resolver真正支持mobileGetMedia，不能只加store方法导致controls失败。

## 可并行职责清单

- SQL负责人：三迁移、固定RPC全部SQL行为、旧入口拒绝mobile、主打/状态触发器及manifest；交付SQL操作/错误tuple与DTO样例供JS对齐。
- JS负责人：固定21方法、KDF复用/登录、actor/ALS/factory/readiness、媒体controls与HTTP接线；不编辑三SQL。
- 主控或独立包负责人：Dockerfile/mobile-web COPY、精确dockerignore白名单（含merchant-login.js与三个预览新增资源）、静态闭包/本地服务；保护其他脏运维文档。
- 独立审查/独立测试在集成后进行，开发者自测不能替代。隔离PGlite使用production harness全UI4链+新迁移，保留旧fixture模式。

## 精确验收与回滚边界

1. 新库全迁移、UI4非空合成库增量；新旧迁移哈希、旧snapshots/分享/contact revision指纹；catalog真实84/27、RLS/ACL/签名/search_path/索引/触发器。缺迁移、错ACL、缺索引拒启，anon/authenticated直表/RPC拒绝。
2. 实际production factory+本地RPC/PGlite+内存私有桶贯通21方法及真实HTTP，不用仅mock成功结果。凭据仅admin、手机号唯一/trim/密码原样、未知/错密码同成本、KDF并发限流、Cookie重复/同源/Secure、重启/绝对30天/logout。
3. A/B租户每个products/categories/home/contact/media读写、media source/二维码/HEAD/Range/416交叉越权；actor额外键/merchantId/epoch注入拒绝；手机调用旧问卷/config/cards/publish/通知/platform RPC的SQL级负例。
4. KDF完成前后、请求body读后、业务取锁前、stage→blob PUT→commit间注入reset/停用/到期；journal响应丢失重放仍重新授权。停用→启用、未访问过期→续期不复活；产品/home/link/version/配额无部分写。
5. 主打30项/人工项/顺序/emoji边界，手机与旧owner/admin编辑、批量、下架/删除、首页手改关联清理、故障注入回滚；hero旧false读取/重启/非hero保存/主打同步恒true；旧publication不变。
6. 媒体SHA/配额/300KiB、失败stage/reconcile/GC fencing、reset后reconcile无成功回放、旧factory视频Range/HEAD与授权；浏览器无私有引用泄漏。
7. 保留既有JS+模块/截图证据，并由独立测试核实320/390/430三预览、完整分页/多图/六模块/关闭保留草稿/401清空/单滚动无横溢。小程序及mini-formal全量字节不变。
8. 容器allowlist/COPY/依赖闭包、私密文件排除、本地/m壳与静态资源。Docker不可用则准确写“静态准备通过，容器构建/运行未执行”。PGlite单连接只证明注入时序和事务回滚，真实多连接锁等待未跑需明列，禁止连接线上补测。

回滚：保留新表/历史数据/旧迁移，准备兼容新schema且禁用手机入口/能力的rollback构建；旧UI4镜像readiness会拒绝新迁移，不能直接承诺回滚旧镜像。新应用遇旧schema必须fail-closed，不回落SQLite。隔离库可丢弃重建，实际数据绝不执行down/drop或覆写。正式迁移/部署/切流/真实回滚仍需后续明确授权，本轮不执行。

没有新增产品待确认项；按本裁决立即开发、集成和独立验证，三项完成后统一汇报。本裁决没有宣称PG、容器、生产或真机已通过。
