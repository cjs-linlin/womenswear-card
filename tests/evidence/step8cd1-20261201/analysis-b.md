# 8C / 8D-1 独立分析 B
日期：2026-12-01；角色：独立分析，不实施；项目根 R = D:\AI-Workspace\Projects\服装平台。
基线：5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0；分支 chore/cloudbase-pg-foundation。
输入：同一 task-brief.md、工作空间/项目 AGENTS、软件开发 Skill、项目索引/记忆、PG 方案及业务验收记录。
范围：只读正式源码/旧测试/官方文档；仅写本报告；没有读另一分析、.private 或真实 SQLite，没有云数据操作。
主控后续中性更新：用户已允许必要的新版本 RPC 增量；21 业务表及历史 7 迁移仍冻结，不再就该授权重复询问。
开工观测：HEAD 符合基线；唯一可见未跟踪项为本轮 tests/evidence/step8cd1-20261201/。
本报告中的新增接口和文件均为建议，由裁决冻结后实施，不表示已经建桶、落迁移或开放生产。

## 一、结论与最小实施边界
推荐：原生 fetch 私有 BlobStore + 新版媒体登记/封存回收 RPC + 有界来源分页/小型原子发布 RPC + 独立生产入口。
保留 66 个业务方法表面：63 个实现、3 个开发身份 403；新增控制面放 runtime.controls，不伪装第 64 个业务实现。
保持旧 fixture、旧 63 RPC/82 helper/7 迁移契约及原断言；正式工厂仅在新的完整显式配置下开启。
不降低 20,000 个内容选择、181,520 资产、字段长度、5 MB 图片或16 MB视频上限。
大内容不能只把客户端 256 MB 上限调大、启用压缩或把 1.56 MB 样本改称最大组合。
不采用跨 HTTP 的伪事务，不把媒体字节塞进 PG，不把签名 URL 作为稳定 ID 或持久化对象引用。
建议两个新迁移：20261201090000_card_private_media_runtime.sql 与20261201091000_card_atomic_publication_v2.sql。
新迁移只加明确函数、私有桶必要策略及迁移账；不改旧 7 文件，不新增/改造业务表列，不使用临时业务表规避21表边界。

## 二、直接源码证据与原错误
src/server/storage/create-store.mjs:20 的 requireAvailableBackend 在读取 options、导入 provider、建目录或联网前拒绝 cloudbase-pg。
tests/server/async-storage.test.mjs:312 后用禁止 sqlite/net/http 导入的 loader 验证上述拒启，而且要求原 storage_backend_unavailable/503。
tests/server/cloudbase-pg-business-runtime.test.mjs:32 要求 fixture productionEnabled=false，缺配置的两正式工厂仍503。
business-runtime.mjs 组合请求 ALS、管理员 epoch、worker、关闭跟踪已存在；不应重新写一套身份/授权机制。
media-adapter.mjs:93 的对象键由同 envelope 派生ID；上传、全量取回校验先于PG finalize，当前生产 provider 缺失。
media-adapter.mjs:122 明确 finalize 派发后保留对象；任何后续4xx均不能证明先前同E未提交。
business-bus.mjs:168 的 readBlob 严查完整 Buffer、长度、MIME、SHA-256；七条字节路径不可改成仅 metadata。
local-card-routes.mjs 及 local-content-routes.mjs 当前仅 GET/200 完整媒体，无 Range/HEAD。
card-adapter.mjs:29 的准备材料只有 WeakMap 生命周期；未知结果后来源变更会按旧断言保持原参数并报409。
card_cards_v1_publish/sync 在来源重建/版本检查之后才读 operation_requests，故旧操作已提交仍可能先遇来源冲突。
business-bus.mjs 写信封把全 args 再嵌入 canonicalText，发布 canonicalText 因此发送两次。
card-registry.mjs owner_inputs/public_view 本地响应预算256 MB，不代表目标网关接受该体积。
20261130122000_card_cards.sql:174、202、218 的循环JSONB追加、线性媒体查找在最大组合有明显复杂度风险。
本轮必须保留旧 tuple：business_source_changed/409/“资料已更新，请重试当前操作。”；business_rpc_invalid/400。
保留 development_auth_disabled/403、blob_store_unavailable/503、idempotency_conflict/409、storage_closed/503及原201错误。
新错误只在新版独立有限tuple中扩展；HTTP/DB原始诊断、Key、签名URL不进入这些文案。

## 三、官方 PG 存储协议与严格私有
官方参考：PG Storage OpenAPI 1.0.0，主控保存 .tmp/step8cd1-20261201/storage-pg-openapi.yaml。
[PG HTTP说明](https://docs.cloudbase.net/http-api/storage-pg/pg-storage-api)：同环境网关，Authorization: Bearer 服务端 service_role API Key。
[权限说明](https://docs.cloudbase.net/storage/pg/data-permission)：service_role 旁路RLS；storage.objects/buckets 对低角色的实际闸门是RLS。
建议专用固定桶ID card-business-private；public=false；file_size_limit=16777216；MIME仅JPEG/PNG/WebP/GIF/MP4。
POST /v1/storages/bucket/ 创建，GET /v1/storages/bucket/{id} 回读配置；409须精确核现有桶，不能覆盖其他桶。
不得给 anon/authenticated 增加放行policy；检查现有宽泛policy是否可能覆盖本桶，不能仅凭public=false声称严格私有。
若存在宽泛放行，新增只针对本桶的 AS RESTRICTIVE 低角色拒绝规则；不修改其他桶策略或全局ACL。
最小验收需无凭据 GET/HEAD/列表/上传/删除全部拒绝；有效低角色若未取得，明确其HTTP验收缺口，不用错Key替代。
POST /v1/storages/object/{bucket}/{key} 上传，x-upsert:false；二进制Body的Content-Type为实际MIME。
上传成功JSON为 {Id,Key}，Key应等于 bucket/objectKey；不能把它误解为可公开URL。
确认：GET /v1/storages/object/info/{bucket}/{key} 核bucket/name/size/content_type，再完整GET核SHA。
删除：DELETE /v1/storages/object/{bucket}/{key}，成功后确认不存在；不直接DELETE storage.objects。
列表：POST /v1/storages/object/list/{bucket}，prefix/limit/cursor/with_delimiter:false，消费hasNext/nextCursor直到结束。
YAML下载GET/HEAD误挂在 /object/{bucketId} 却要求objectName；skill摘要写 /object/{bucket}/{name}，须真实合成对象定路由。
[对象元信息](https://docs.cloudbase.net/http-api/storage-pg/获取对象元信息)确认为 /object/info/{bucketId}/{objectName}。
Range已列在下载Header，但YAML未列206/416完整契约；真实测试应记录状态/Content-Range/Content-Length/返回字节，不能猜测。
本轮采用HTTP原生协议，无新增CloudBase SDK依赖，避免把旧COS uploadFile/临时URL接口误接PG。

## 四、BlobStore 实现与七字节链
新增 src/server/storage/cloudbase-pg/blob-store.mjs，导出 createCloudbasePgBlobStore({environment,fetchImpl,timeoutMs})。
保留接口 put(ref,Buffer)、get(ref)->{bytes:Buffer,contentType}、remove(ref)，增加info/list/close供受控维护使用。
ref冻结为 {bucket,objectKey,contentType,bytes,sha256}；bucket固定匹配配置，key只允许本应用版本命名空间。
生产键建议 business/v1/merchant/{merchantId}/{mediaId}/{main|poster} 与 business/v1/platform/{mediaId}/main。
按路径段encodeURIComponent；拒绝绝对URL、空段、点段、反斜杠、控制符及非本应用前缀，不从ref构造任意主机。
环境、地域、基础URL继续精确锁定 ethnic-takin-d0ggi8k3n6caca438/ap-shanghai；禁止重定向携带Key。
put前核Buffer、MIME、长度、SHA；409仅在info及完整GET与全部ref一致时视作同对象成功，否则冲突。
上传响应丢失后先读对象判定；不得用PUT/upsert覆盖“修复”，也不得只凭ETag把MD5当SHA-256。
get严格读有界流，验证声明长度、实际长度、MIME及完整SHA；错误JSON和成功字节分别设预算。
超时包含fetch、body、解析；读可有限重试，写不盲重试；取消/迟到Promise被观察并清理reader。
remove只接回收器已封存的精确ref；404视为已不存在，401/403/500/网络中断不得伪报删除成功。
5媒体方法继续原返回对象；七链为上传后读取、owner主图、owner封面、平台admin、公示平台QR、发布媒体、联系解锁QR。
原图/裁剪图独立ID；sourceMediaId不是授权凭据；发布快照仍剥离sourceMediaId，私有联系QR仍排除在公开资产外。
所有面向用户的URL继续现有 /api/... 路由；保存的objects中禁止signedURL/publicURL/token等字段。

## 五、上传补偿、权威 reconcile 与回收竞态
仅“列桶对象后查PG没有引用就删”存在check/delete/finalize竞态，宽限期不能单独证明不会迟到提交。
新增 card_media_v2_stage / finalize / platform_finalize / reconcile / gc_claim / gc_finish，参数仍p_context/p_args及写信封。
stage先鉴owner/admin，再在原全局事务锁下登记不可变manifest；元数据使用现有operation_requests的专用operation命名空间。
manifest只含ID、ref、状态、租约/围栏、请求摘要，不含媒体字节、会话token、二维码内容或签名URL。
示例stage结果：{state:"uploading",mediaId,requestId,leaseUntilMs,objects:{main:ref,poster?:ref}}。
同ID/同请求不同manifest报原idempotency_conflict；同E重放稳定派生ID及对象键，阶段不凭WeakMap恢复。
v2 finalize在同一锁下查租约/封存、重新鉴权、核manifest及Storage可信元信息；业务metadata与committed标记同事务提交。
Node完整GET校验字节；PG仅核对象已由Storage登记及size/MIME，不能声称数据库独立验证了对象字节SHA。
明确未发finalize时的上传失败也先封存再删；部分成功或删除失败保留清单，不吞失败后宣称清场。
finalize派发后的超时/5xx/4xx全部进入reconcile；已提交返回同media结果，已引用一律keep。
reconcile检查merchant_media/platform_media完整objects及原request记录；不得只检查当前平台QR指针或当前草稿。
gc_claim在同锁内再核无引用并把stage标成sealed/deleting；以后v2 finalize必须拒绝，才可在锁外调用Storage DELETE。
如果finalize先持锁提交，gc_claim看到引用不删；若gc_claim先封存，迟到finalize不能把已删对象写成ready。
gc_finish仅在精确对象全部确认404后标deleted；未知删除结果重查，不删除journal来掩盖未知状态。
扫描只限固定桶/应用前缀，使用完整分页；无stage对象也须按mediaId建封存记录再删，不能按前缀批量递归删除。
租约过期、新请求期限及tombstone保留期必须联合约束；过期墓碑清理后也不能允许旧信封重新finalize。
该协调只对新的生产v2链成立；旧v1 RPC保留用于兼容测试，不能让生产上传仍走不认识封存的v1 finalize。

## 六、大内容最小协议：分页读取 + 小报文原子提交
推荐避免持久化大分片：在新版SQL中精确重建同一canonical文本，提交只传Node原算法算出的fingerprint及来源版本。
该方案没有跨HTTP暂存半个publication，不扩大operation_requests为隐含BLOB表，不要求PG访问对象字节。
Node继续使用domain/cards.mjs的snapshotFromSource、publicationIdentity、publicationFingerprint，v2:算法与返回DTO不变。
新增 card_cards_v2_source_manifest / source_page / template_page / public_manifest / public_page；每包目标≤1 MiB且按字节有界。
source_manifest返回template、sentCount、dataVersion/templateVersion和有界profile/contact/questions；产品/分类/标签按序分页。
所有页都绑定同一dataVersion/templateVersion，单条一致SQL检查版本后读取；任一页不符整次丢弃，不混拼。
只取模板相关分类和所选商品所需tag，保持原ASCII排序、商品顺序、选择/limit；不用未相关全商户标签放大报文。
产品页按字节预算或经上界证明的条数截取；最后页返回精确total/next，禁止网关默认分页或无声截断。
listTemplates/getTemplate/preview也走该生产读取层；旧fixture owner_inputs及其测试保持原样。
public_manifest/public_page逐页绑定card与明确revision；每页重新验证当前分享active且revision匹配，变化即原404/409。
完整DTO在Node组装后再按现有HTTP返回；不能只修publish请求而继续让public_view单包越过网关。
新增 card_cards_v2_publish/sync 的args：
    {merchantId,templateId,expectedDataVersion,expectedTemplateVersion,fingerprint,revisionId,card?}
p_request仍是原业务信封格式，但canonicalText仅覆盖上述小参数，不含巨大四元组，解决重复发送。
SQL在原全局锁内刷新时钟、鉴权、核来源/模板版本；独立重建完整四元组并精确序列化，与fingerprint逐字节SHA比较。
私有 cards_v2_canonical 仅作用于已校验发布DTO；对象键固定ASCII、数值是有限安全整数、数组保序，字符串逐JSON规则转义。
严禁直接用jsonb::text；它会改空白/键顺序。也不能把通用 COLLATE C 排序声称等于JavaScript UTF-16排序。
本分析实际用临时内存PGlite验证：当前ASCII字段/整数/中英文/emoji/U+2028/控制字符样本145字节与JS相等。
同探针含emoji与U+E000对象键时不等，故必须域内固定字段证明；若要通用函数，另实现精确UTF-16及数字键枚举规则。
该探针仅证明序列化原理，未验证20k容量、性能或云端执行；不得据此开放生产。
新 cards_v2_snapshot 用集合查询、WITH ORDINALITY及聚合替代v1的大数组反复追加/逐资产扫描；原实现不重写。
revision写入、旧内容/legacy复用、share创建或全部同步、operation结果在同事务；任何晚错误整组回滚。
复用原cards_v1_revision可保留legacy选择规则；传入的是新版精确canonical文本，仍满足原publication表约束。
0 active同步保留updated:0/revision:null，不读无关损坏来源，不创建revision。
备选：有界分片暂存于operation_requests再最终组装；代价是保存私有内容、状态/TTL/清理及表语义扩张，不是首选。
压缩可作为后续优化，不能作为容量正确性基础；若精确canonical或真实最大事务过不了，保持PG工厂禁启并报告阻断。

## 七、未知发布结果恢复契约
新增 card_cards_v2_recover，与旧publish重放分离；旧“未知后来源变更仍409且不重建”断言继续成立。
生产请求应在调用前持有稳定UUID operationId，可由受控prepare接口返回，或严格校验Idempotency-Key；不从任意JSON接受actor。
仅在错误响应里才生成ID不足以恢复“整份HTTP响应丢失”；调用端/测试需预存ID，再提交和查询。
建议控制路由 POST /api/merchants/:m/cards/operations -> {operationId,expiresAt}，再以该ID执行publish/sync。
prepare在operation_requests专用行保存小型冻结intent及E必要材料；share card可保存引用，绝不存原会话token/invite/password。
recover参数 {merchantId,templateId,operation:"publish"|"sync",operationId}；先按当前会话核该账号权限，再读取精确operation记录。
已提交返回 {state:"committed",result:{card,revision,path,title}} 或sync原{updated,revision}，不读当前来源、不重新发布。
result应指首次结果与首次revision；不能JOIN今天的shared_cards.revision_id替换成同步后的版本。
未查到返回 {state:"unresolved"}，不能把一次缺失读当未提交；正在排队的原写可能尚未到达。
显式abort/reconcile在同锁内创建terminal tombstone；若已提交则返回committed，否则sealed后才允许用户用新ID重试。
新增publish在来源检查前核已提交/封存intent，但始终先鉴当前权限；不同模板/操作复用ID报原409。
prepare/commit/recover支持进程重启，不依赖WeakMap或内存Map；恢复期限与基线24小时去重窗口明确写进模板/说明。

## 八、正式工厂与旧63契约兼容
新增 production-runtime.mjs、production-registry.mjs及production-schema-contract.mjs；不要把BUSINESS_RPC_DESCRIPTORS直接扩容改掉旧63测试。
create-store.mjs保留SQLite默认；PG新增明确开关 CARD_CLOUDBASE_PG_ENABLED=1，缺开关仍原unavailable/503且不读getter/导入/联网。
开关开启后先完整验证配置再创建client/blob/runtime，禁止任何请求回退SQLite；错误都经原受控边界。
新增生产bundle构造器让两个正式工厂投影同一runtime.store/adminAuth；生产server只建一bundle，不重复配置管理员epoch。
两工厂单独调用亦可构造完整生产bundle；明确其生命周期，不能用按字符串Key的进程全局隐式缓存共享不同环境/凭据。
复用business-runtime的ALS/httpActor、await、关闭跟踪；fixture默认仍productionEnabled=false、privateCloudStorageVerified=false。
生产runtime的63方法改接v2必要路径，3开发身份及缺AppID分支仍403；能力标记只有完成真实私有桶检查才可信。
新catalog validator先精确校验新增函数签名/定义SHA/ACL/角色首检/search_path/volatile及ledger，再剥离明确新增项交原validator。
原business/foundation/identity validator、7迁移及旧201错误原字节保留；新增未知函数/重载/trigger仍失败，不放宽目录断言。

## 九、生产server、worker、健康与关闭
新增 src/server/server.mjs；可抽http-app.mjs共用路由，local-server仍保留NODE_ENV生产拒启、loopback及Host默认保护。
生产入口监听0.0.0.0/PORT，PORT只接受十进制1..65535；测试函数可显式port:0，不通过环境偷开生产例外。
同一HTTP server供应/api和既有/admin白名单静态资源；路径校验/Origin/Cookie/二次鉴权保持，不创建第二套管理站。
生产Host校验来自明确PUBLIC_ORIGIN/ADMIN_PUBLIC_ORIGIN，二者同源HTTPS；不信任客户端X-Forwarded-*来改变授权或Secure。
启动前校验PG环境/桶/Key、authMode=wechat、根AppID与CARD_WECHAT_APP_ID一致、AppSecret格式、管理员凭据恰一项及TTL。
生产不读取开发wechat-login.json、默认真实SQLite路径、.private验证文件或备用账号；SQLite默认选择与生产显式可写路径要求分开。
WeCom复用createWeComCredentials/createWeComWebhookSender，密钥仅秘密注入；真实发送必须另有显式启用开关，本轮默认off。
off时不能把缺sender自动降为“模拟已发送”；禁止claim真实任务或从HTTP测试按钮绕过禁发开关。
worker拓扑首版文档固定单应用副本+至多一个inline worker；数据库claim/fence继续保证竞态，非共享登录限流不作多副本承诺。
新增/health/live->{status:"ok"}，/health/ready仅在配置、schema版本及私有桶检查完成且未stopping时200，其他503。
健康body不含环境Key、SQL、真实账号；检查限时且不写业务数据，避免每次探针触发管理员初始化或重型catalog扫描。
SIGTERM/SIGINT只注册在CLI入口：先readiness=false并停timer/新claim，再server.close，等待已接受请求/上传/finish/sender，最后runtime.close。
设置请求/headers/keepAlive/RPC/blob/shutdown上限；超时强退前保留未知操作/上传清单，不能为退出把sending直接改成功。
close幂等；启动中途失败回收已创建client/blob/auth；保留原“接受的嵌套请求可完成、无关新请求拒绝”的测试语义。
媒体可用新http-media.mjs统一200/206/416/HEAD；先完成原授权及完整云字节SHA验证，再按单Range切Buffer。
这是最小正确方案，16 MB视频仍全量回源；不冒称节省回源流量。后续原生Range优化需另定义部分字节完整性契约。
测试bytes=0-、a-b、-N、越界/空/多段/畸形，正确Content-Range/Length/Accept-Ranges及no-store；未授权Range仍原401/403/404。

## 十、容器、验证和交付门槛
Dockerfile仅COPY src/server、src/admin-web及必要root project.config.json；Node24对应已验证版本，基础镜像tag/digest需真实可拉取后锁定。
使用非root用户、exec形式CMD、PORT健康检查，无运行依赖安装/密钥ARG；.dockerignore按白名单阻断.git/.private/.tmp/SQLite/测试证据。
本机无Docker/Podman、WSL未安装是已知事实；可做Dockerfile静态检查与真实Node生产进程模拟，但必须把镜像build/run标未验证。
新增 .env.production.example 和docs/cloudbase-deployment.md：必需/可选/秘密字段、私有桶/RPC版本、worker默认off、关闭/回滚/部署后检查。
新增独立测试文件，不改旧test/skip/断言：provider协议/错误流/拒重定向/超时/污染ref；v2 SQL/catalog；工厂开关与无副作用。
媒体云验收须用真实PG私有桶，原图/裁剪/视频+封面/平台与联系QR完整Buffer往返、跨户拒绝、旧链接/撤销、应用及原生Range。
补偿验收：首/次对象上传失败、finalize前后断网、提交后丢响应再撤权、删除丢响应、重启、gc与finalize两种持锁顺序。
大内容验收：真实20,000有效满字段商品、30×40字标签、每商品9独立资产、完整181,520资产及非压缩友好内容；比较Node/SQL原v2指纹。
记录每次内部报文最大字节、总页数/实际商品资产数、最终canonical字节、响应/耗时；禁止用19999失效选择冒充。
原子性验收：晚失败0新增revision/share/op；并发发布同revision/link；全部同步无部分版本；来源中途变化完整拒绝。
恢复验收：提交丢响应→改来源→重启→拿回首次结果；另测真未提交/迟到提交/封存/跨户/撤销/换模板ID。
生产进程模拟：同源admin加载截图、登录Cookie/Origin、健康启停、无效配置零副作用、PORT/Host、worker off、SIGTERM/SIGINT及慢请求。
独立全量维持原364基线363pass/0fail/1原Windows权限skip，再加新项；冻结旧测试/7迁移/SQLite SQL/历史证据hash。
云合成fixture按manifest精确清理；所有对象确认0，21应用表逐表0；必要新RPC/迁移/私有空桶保留且目录精确对账。
只有云最大组合、补偿和正式两工厂生产链验证通过才开启PG；镜像缺实测如实单列，不能写“容器已验证/已上线”。
最终更新项目记忆/里程碑/本轮证据，核密钥和Git范围后按授权一个本地commit；不push/merge/删分支，不触现有服务/真实库/微信/CloudRun。
