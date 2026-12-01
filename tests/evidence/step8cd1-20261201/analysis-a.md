# 第8C / 8D-1独立分析A
日期：2026-12-01；角色：L3分析A，只分析；基线：5f6c91a2cf4f6d3b9c1bf289ad0347f621b44af0。
根目录：D:\AI-Workspace\Projects\服装平台；分支沿用chore/cloudbase-pg-foundation。
已读工作区/项目AGENTS、软件开发Skill及analyst/multi-agent手册、项目记忆/索引、PG方案和业务验收、任务说明。
仅写本报告；未读另一分析、.private、任何真实SQLite；未调用云数据/管控接口或改正式源码/旧断言。
以下“已知”是源码和原记录事实，“推荐”是待裁决实施方案，不代表云端或镜像已经通过。
主控补充：用户已允许必要的新版本RPC增量；21业务表和历史7迁移保持，不再为DDL重复询问。

## 一、独立结论与最小实施边界
推荐沿用Node 24原生fetch、现有63方法与3项明确生产拒绝，在生产组合外增加私有BlobStore及受控传输层。
关键是“请求已提交但响应丢失”不能用后一次4xx、一次不存在查询或本机内存memo来判定回滚。
大内容应分片进入既有operation_requests的专用技术命名空间，最终仍以一次PG事务调用原业务RPC。
不应把快照/媒体改成数据库BLOB、降低20000选择等容量，或把1.56MB夹具当成最大组合验收。
保留原7迁移及原catalog/错误校验器；另加新迁移、独立增量catalog验证，再剥离精确增量复用旧验证器。
生产HTTP另建入口；可抽取公共handler，但startLocalMerchantServer原生产/loopback/Host保护继续有效。
首版本机限流按现状只承诺单进程；部署清单固定单副本，不能把现有Map描述成跨副本限流。
未安装docker/podman、WSL未安装是实际镜像运行验证缺口；原生Node模拟可先做，不能宣称等于镜像通过。

## 二、直接代码证据
src/server/storage/create-store.mjs:17的requireAvailableBackend使两个正式工厂一律拒绝PG。
tests/server/async-storage.test.mjs:306–347要求缺配置PG在读取options/configuration getter或导入SQLite/传输前503。
tests/server/cloudbase-pg-business-runtime.test.mjs:32–40同时冻结fixture productionEnabled=false及缺配置工厂503。
business-runtime.mjs:32组合63方法，:84–85建立请求/worker上下文，:86以后等待已接受请求和实际sender。
business-bus.mjs:72以后使用ALS和WeakMap memo；memo只在同一进程、同一envelope对象内保存材料，不能恢复重启。
business-bus.mjs的invoke把args完整放p_args，再把其规范文本放p_request，导致发布文本重复。
media-adapter.mjs:69以后仅检查put/get/remove；uploadObjects先put再完整get核验，finalize派发后有意不删除对象。
media-adapter.mjs:143的MemoryBlobStore是真Buffer夹具，既不是云provider，也没有持久孤儿清单。
card-adapter.mjs:13以原domain算法核对source/publication；publish仅确定的首次来源冲突可重取一次。
20261130122000_card_cards.sql:469、:533的publish/sync在business_v1_request查重前校验当前来源版本。
同文件:438的cards_v1_revision保留v2指纹与legacy等值复用，必须继续调用或严格保留其行为。
20261130120000_card_business_shared.sql:83的business_v1_complete限定结果64KiB并禁止contact/answers/canonicalText等字段。
foundation.sql:272的operation_requests表实际只约束result为object和hash格式，没有可直接用的大内容协议。
local-content-routes.mjs和local-card-routes.mjs媒体GET目前总是200/全Buffer；尚无Range响应。
local-server.mjs:166检查本机Host，:401拒绝production，:443仅监听loopback，:459关闭HTTP后等worker/store。
client.mjs默认总时限5000ms，写单次尝试；不得简单给发布加网络自动重试来掩盖未知结果。

## 三、私有桶与HTTP提供者
新增src/server/storage/cloudbase-pg/blob-store.mjs，导出createCloudbasePgBlobStore({environment,fetchImpl,timeoutMs})。
依赖锁在Node原生fetch，不新增SDK；官方PG Storage OpenAPI版本1.0.0，不能用storage.v1.openapi.yaml旧规范。
以既有parseCloudbasePgConfig固定目标envId、ap-shanghai、精确HTTPS gateway和service_role Key。
新增CARD_CLOUDBASE_STORAGE_BUCKET，建议固定card-business-private；prefix固定应用命名空间并可加隔离runId。
桶public=false、file_size_limit=16777216，MIME仅JPEG/PNG/WebP/GIF/MP4；不添加anon/authenticated放行policy。
严格私有采用ADMINONLY含义：RLS开启且无面向低角色的许可；service_role旁路RLS。
不能只检查public=false：要核对桶和storage.objects/buckets现有policy不会对该桶放行。
生产provider只查验现有桶，绝不在进程启动时自动创建/改ACL；建桶只由主控隔离准备执行。
对象键沿用merchant/<merchantId>/<stableId>/main|poster与platform/<stableId>/main，前置固定prefix。
每段编码；拒绝不符配置的bucket/prefix、空段、../、控制字符、重复斜杠及任意URL输入。
ref契约保持{bucket,objectKey,contentType,bytes,sha256}，不存签名URL、不把provider元UUID当业务媒体ID。
put(ref,Buffer)先验证实际长度/MIME/sha256；POST /v1/storages/object/{bucketId}/{objectName}。
头为Authorization: Bearer <Key>、实际Content-Type、Content-Length、x-upsert:false；body为真实字节。
官方成功字段是{Id,Key}，不是猜测的data/path；需校验Key准确等于bucket/key并拒绝重定向。
PG原生直传200即完成storage对象登记；没有另一个必须猜测的“上传确认”接口，之后的业务确认仍是PG finalize。
上传超时/409不覆盖：鉴权GET同一不可变key，只有内容/MIME/长度/sha256全同才接受为同次已上传。
get(ref)鉴权GET真实字节，限制最多ref.bytes，完整核对长度、MIME、sha256；上游错误统一受控503。
HEAD/info只能辅助确认，不用ETag冒充SHA256；GET不发签名URL给终端。
remove(ref)先核验归属和删除资格，DELETE同一对象路径；200或准确的对象不存在可视作完成，其他失败留待复核。
列表用POST /v1/storages/object/list/{bucket}，分页且限定应用prefix；禁止对全环境做宽泛批量删除。
官方YAML把GET/HEAD列在缺objectName路径，但技能摘要列出完整路径；完整路径必须由主控真实目标探针确认。
provider每次有总时限、字节限额、AbortSignal、redirect:error及脱敏错误；不记录Key、URL查询或原错误body。

## 四、媒体状态机、补偿与权威回收
生产媒体路径在首次put前必须持久登记上传manifest；不能只把uploaded数组放内存。
复用operation_requests专用scope/operation，不改表、不覆盖原操作记录；保存stableId、原请求hash、refs、阶段和期限。
建议状态receiving → ready → committed；receiving/ready可原子转aborted；GC过程另有claim/cleaned状态。
对象稳定ID由原envelope实体ID派生，multipart中的main/poster共用同一个操作，不得每次重试重建id。
manifest登记丢响应先status对账；确认已登记相同hash后继续，否则停止，不能上传一组无登记新对象。
保留先授权→规范化→对象上传/核验→PG finalize顺序；optional poster继续可缺省，sourceMediaId继续可缺省。
新生产finalize经受控commit RPC，在原全局事务锁内检查manifest未abort，再调用原v1媒体finalize。
manifest committed回执与merchant_media/platform_media写入同一事务，含相同原请求hash；不新增第22业务表。
此处确认既检查storage元信息，又要求Node已经读回字节；storage元信息里的自报hash不独自证明内容。
任何finalize派发后的异常，包括后续401/403/409，都先保留对象并查询权威状态；旧测试的保留行为继续成立。
未派发finalize的put/poster失败，也先关闭manifest再清理；先删除再允许迟到finalize会制造悬空媒体。
新增card_blob_v1_reconcile(p_context,p_args,p_request)，仅service actor调用，不挂公开业务HTTP。
请求{operationId,requestHash,refs}；在同一写锁下核对manifest、原operation回执、媒体元数据及相关引用。
至少返回{state:"committed"|"pending"|"retained"|"delete_claimed",operationId,refs,claimId}的严格白名单。
元数据存在就保留全部字节，不因当前草稿未引用就删除；平台旧二维码、原图、裁剪源和历史发布资产同样保护。
对无元数据对象再保守核对source_id、profile/contact/product和publication中该媒体ID，异常引用隔离而非删除。
如果未提交且满足期限，先在锁内把该操作转aborted并记录删除claim；所有生产迟到commit都必须拒绝。
“查无记录”不是删除许可：没有状态围栏时，排队/网络中的旧finalize仍可能随后提交。
对完全无manifest的prefix孤儿先隔离、等待宽限、权威核对并登记拒绝迟到操作的tombstone，再申请删除。
tombstone保留超过最大接收/重放窗口；新协议拒绝超龄issuedAtMs，不能删除tombstone后又接收旧请求。
只有delete_claimed且ref/hash精确匹配才调用Storage API删除；删除失败/响应未知可重新查对象后完成相同claim。
新增card_blob_v1_cleanup_finish记录精确结果；worker重启扫描未完成claim，崩溃在任一步均可继续。
不直接DELETE storage.objects，不删除媒体元数据后假装对象已清理；所有删除均经Storage API。
旧v1 RPC只保留兼容；正式Node所有媒体finalize必须经过新围栏，不能留直接v1生产旁路。

## 五、大内容传输的推荐协议
采用有限分片、一次业务提交；分片写只产生技术暂存，业务状态在最终commit前完全不可见。
新增transport-client.mjs包装原client；原63方法名、参数DTO、结果验证器和业务算法不变。
建议新迁移20261201090000_card_runtime_transfer.sql与20261201091000_card_blob_reconcile.sql，实际版本先核碰撞。
不编辑旧7文件/原validator；另建runtime-schema-contract.mjs及新增独立测试harness加载9迁移。
推荐公有RPC为card_transfer_v1_open/chunk_put/chunk_get/commit/status/abort/sweep，均只接受固定JSON shape。
open请求含{operationId,operation,packetHash,packetBytes,chunkCount,issuedAtMs,refs?}，返回{state,operationId,missingChunks}。
原业务包仅含{actor,p_args,p_request?}，不把不断变化的nowMs/clockSampleMs计入packetHash。
commit使用当前p_context刷新鉴权/墙钟，原p_args和p_request保留字节；actor必须与登记scope精确一致。
chunk_put请求{operationId,index,chunkHash,dataBase64}；建议原始分片1MiB，单次JSON和重复规范信封控制在8MiB以内。
chunk_get返回{operationId,index,chunkHash,dataBase64}；完整hash/字节数在open/commit回执固定。
相同index/hash允许显式重放，不同内容返回原idempotency_conflict/409；缺片、乱序、重复终片必须明确处理。
分片按bytea顺序拼接后一次UTF8解码，不能在多字节中文中间独立解码再拼接；Base64须规范化校验。
manifest和chunks放operation_requests隔离命名空间，chunk scope绑定actor/operationId/index，禁止任意列/表/函数名。
这扩展了该表“只放脱敏结果”的原用途：新技术记录短期存放业务包，可能含发布联系四元组。
因此必须在新协议/docs中显式定义此用途、最短实用TTL和清理规则；不能绕过旧business_v1_complete的64KiB保护而不说明。
不存密码、WeCom明文、原始会话token、inviteCode；发布分享card本身属于既有可分享凭据契约。
如果裁决不接受暂存用途扩展，应选择独立v2紧凑发布协议；不能暗中新增表或把分片放媒体BLOB。
commit固定CASE分派到明确的原RPC白名单；不接受自由SQL、schema、函数签名或任意动态调用。
在原事务锁内重新鉴权、验证完整packet与原业务hash，再调用原RPC；任何晚失败回滚业务写和committed标记。
原publish/sync内部照旧重算来源/四元组、核v2字节hash、使用cards_v1_revision，保证旧指纹和legacy复用。
大响应也要分片：owner_inputs有source/publication两份，public_view和selected_products可能超过网关，不能只拆请求。
commit/read执行的结果小则inline返回；大则同一事务冻结结果并拆成结果chunks，只回小manifest。
重组后继续运行原descriptor.validateResult；原maxResponseBytes作为原HTTP边界保留，不能拿它偷偷缩小合法逻辑容量。
read结果的分片读取需复核当前owner/admin会话；公开card按原active/revision语义复核，不能新增账号过期限制。
保存模板/刷新返回、列表/预览也必须检查大响应路径；只修publish POST仍会在发布输入GET处失败。
技术分片大小是传输参数，总允许量由现有产品字段/选择上界推导，不能以较小transfer上限替代原容量。
目标上实测完整合法20000有效商品、1000字说明、30×40字标签及资产聚合组合，记录真实bytes/片数/耗时/内存。
254.4MB只是旧双文本下界；必须实际计算全结构、转义和181520资产上界，不以高可压缩数据代替真实边界。
不依赖压缩一定小于100MB；也不只增加client timeout或maxResponseBytes宣称跨越网关限制。
原生Node/PG内存、JSONB字段和目标SHARED期限仍需实测；如目标拒绝，报告容量阻断，不降产品上限或宣布通过。

## 六、未知发布结果的受控恢复
commit先验证当前合法owner及原hash，再查transport committed回执；命中后直接返回冻结的首次结果。
不能再调用原v1 publish做恢复，因为它在查原去重记录前先比较来源，源码已证明会返回business_source_changed。
首次业务提交及完整{card,revision,path,title}回执必须原子落库；sync冻结{updated,revision}。
card_transfer_v1_status只返回状态与旧接口允许的结果，要求同owner、merchant、template、operation、requestHash。
未知结果后，生产包装器先status；已提交返回首次结果，pending保留冻结参数，拒绝重新生成第二次发布。
若只是明确的首次来源冲突且没有任何未知派发，仍允许原逻辑最多重新准备一次。
可以增加已鉴权GET /api/merchants/:m/cards/templates/:t/operations/:operationId作人工/重启恢复入口。
为跨HTTP重试可选接受严格UUID Idempotency-Key，作用域绑定已验owner和具体动作，不允许它决定actor。
operationId须在派发前持久化并可由受控错误给出；若要抵御响应完全丢失，调用方应在发送前持有同一操作ID。
重启恢复不能依赖WeakMap/envelope对象地址；同ID异参冲突，原share token/revisionId不重新生成。
查不到commit结果时，先status/abort形成有围栏的权威结论；不把缺一行直接翻译为“可再发布”。
来源后来变化、名片后来同步、账号后来停用等分开测试；当前权限失效不能靠恢复接口绕过授权。

## 七、正式工厂开放且保留旧assertions
新增production-runtime.mjs/createCloudbasePgRuntime，内部抽取并复用business-runtime共同组合，不把fixture标成生产。
生产client独立组合旧63描述符和新runtime描述符；原BUSINESS_RPC_DESCRIPTORS、旧7迁移fixture及63/82断言不改。
createStore/createAdminAuth仅在明确PG且完整、可信配置存在时动态导入新runtime；没有配置继续原storage_backend_unavailable/503。
入口先检查环境配置完整性，之后才读取SQLite options/admin getter；缺配置的原loader无副作用断言保留。
未知backend继续storage_configuration_error/503；SQLite默认且原SQLite参数、SQL、独立认证库完全不变。
建议新增createStorageServices返回{store,adminAuth,storageContext,close}，供生产HTTP一次创建共享client/epoch/ALS/生命周期。
两个原工厂仍各自可用PG环境变量创建门面；显式传同一runtime时复用，不用模块级单例、filename键缓存或隐式全局共享。
production runtime的httpActor只从已配置AppID、已验Bearer/Cookie摘要和管理员epoch产生；公开分享始终public。
保留listMerchants/redeemInvite/findMerchantForIdentity的development_auth_disabled/403及缺AppID的开发分支拒绝。
生产关闭等待整个上传/分片/确认/补偿、通知finish及实际sender，拒绝新任务，不能先关底层client。
不回退SQLite，不接受MemoryBlob充当生产provider；桶/新增RPC未通过部署准备检查应拒绝就绪。

## 八、生产HTTP、配置、worker与关闭
新增src/server/production-server.mjs和production-config.mjs；如抽公共request-handler.mjs，local入口使用固定原策略。
监听0.0.0.0，严格读取PORT为1–65535整数；测试通过显式参数可用port=0，环境变量不接收空字符串/NaN。
同源提供/admin/既有静态白名单和/api；新增GET /healthz、/readyz，仅返回通用状态，不回凭据/表数量/私有配置。
healthz为存活；readyz只有配置、依赖准备完成且未draining时200；停止过程readyz立刻503。
PG强校验固定env/region/baseURL/service_role、bucket、AppID与根project.config一致、生产wechat模式。
ADMIN_PUBLIC_ORIGIN必需HTTPS精确origin，和服务PUBLIC_ORIGIN一致；Cookie保持Secure/HttpOnly/SameSite。
保持旧路径校验、body前后鉴权、CSP/no-store/nosniff及Origin校验；拒绝Host混淆，不盲信X-Forwarded-*。
反代内部Host与公开Host的允许列表须明确配置；Origin/Cookie由固定公开origin决定，不能跟随客户端Host拼接。
微信secret、API Key、管理员hash及可选WeCom解密key只由秘密注入，不从仓库.private或本机SQLite目录自动读。
建议CARD_NOTIFICATION_WORKER_ENABLED=false、CARD_WECOM_SEND_ENABLED=false默认；样例及本轮测试一律不真实发送。
worker启用后经runWorker/PG claim围栏；本轮用显式模拟sender验证领取/finish，不把模拟发送称为真实WeCom。
SIGTERM/SIGINT共用幂等close：置draining→停timer/拒新worker→停止接新HTTP→等已接请求/真实sender→关runtime。
配置headers/request/keepalive/外部fetch总超时及有界shutdown；超时强制断连接须记录未完成操作待status恢复。
新入口只注册自身监听器，程序化close移除监听；启动失败清理已建client/admin/worker，不影响已有服务。

## 九、Docker与可执行验证
新增根Dockerfile/.dockerignore及deploy/production.env.example、docs/cloudbase-pg-deployment.md，不开通CloudRun。
镜像使用固定Node 24 patch或digest的Linux官方镜像、非root、exec形式CMD、只复制src/server、src/admin-web及必要根AppID配置。
没有package.json/运行依赖时不编造npm ci；若选固定24.19.0需实际验证该官方tag存在后再锁定。
.dockerignore排除.git/.private/.tmp/tests/design/本地SQLite/备份/密钥/截图；正向COPY白名单再避免意外带入。
镜像HEALTHCHECK请求本地PORT对应health端点；不把端口写死，不在镜像ARG/ENV烘焙任何秘密。
本机Node production模拟必须是新进程/临时端口/隔离PG夹具或临时SQLite，独立无头浏览器检查/admin登录及API。
原364测试全量和旧断言保持；新增测试单独加载新迁移，校验完整增量catalog/ACL/角色/搜索路径/锁/账本/旧字节。
新增Blob HTTP mock测试覆盖真实Buffer、200字段、错误MIME/长度/SHA、409同/异内容、重定向、超时、畸形body、删除未知。
新增媒体真云验收覆盖5媒体方法/7字节链、原图/裁剪/可选封面、私有QR解锁、平台当前指针、跨户拒绝、旧URL权限。
Range推荐统一media-response.mjs：当前上限16MiB先完整鉴权/核hash再切片，保留Buffer DTO，避免部分流冒充完整hash验证。
支持单段bytes=start-end/start-/-suffix、206/Content-Range/Accept-Ranges，越界416并带bytes */size；多段按明确策略处理。
对owner和公开视频路径测Range，Range不能绕过名片版本/撤销/私有QR；200原路径及无poster原404不变。
新增故障测试：put成功丢响应、poster失败、finalize成功丢响应后401、GC与排队finalize竞态、abort迟到提交、进程重启回收。
新增大内容测试：缺/错/重复片、同ID异hash、UTF8边界、并发commit同结果、业务晚失败全回滚、提交成功后源变恢复首次结果。
最大容量云验收必须经真实新client和真桶；内存SQL/MemoryBlob、一个有效商品加失效选择均只能算局部验证。
本机生产模拟覆盖缺错配置、Host/Origin/Cookie、admin同源静态、PORT、health/ready、worker开关、SIGTERM/SIGINT与在途关闭。
实际镜像构建、无秘密layer检查、容器启动/HTTP/health/信号停止必须在具备引擎环境执行；当前本机缺引擎如实列未验。
镜像检查不应引入CloudRun部署或付费变更；若执行环境仍不可得，交付范围必须明确区分Docker文件完成和镜像未验。

## 十、执行顺序与交接/回滚
先冻结新RPC/manifest/JSON/生产runtime接口，再分配文件唯一所有者；新迁移与新catalog由同一开发责任域维护。
顺序为协议/新迁移离线验证→Blob/媒体围栏→大内容/恢复→工厂→生产server/容器→独立审查/独立全量。
主控独占Key和云执行；按精确runId/媒体ID/operation scope保留清理manifest，所有异步请求settled后才清场。
清场经Storage API删合成对象，再按精确依赖顺序清合成业务/技术行；21表逐表0、目标桶对象0、目录/双迁移账准确一致。
保留新桶和已授权新迁移；不能把原“7条/63RPC”硬套新目录，也不能为通过旧测试抹掉新对象。
更新项目记忆/里程碑/本轮delivery，记录测试命令、云脱敏证据、最大实际数据规模、失败/未验和恢复方法。
回滚运行代码切回SQLite默认/旧入口不触及真实库；新迁移不删除、不重写，必要时以新版本修复并先核授权。
最终仅当前分支一次干净本地commit；提交前status逐项核范围，不push/merge，不操作旧服务、桌面、微信或真实通知。

## 参考与未决实测
官方PG Storage API v1.0.0：https://docs.cloudbase.net/openapi/storage.v1.postgres.openapi.yaml
官方服务端鉴权：https://docs.cloudbase.net/http-api/storage-pg/pg-storage-api
官方严格私有/RLS：https://docs.cloudbase.net/storage/pg/rls-patterns
官方PG存储一致性/删除保护：https://docs.cloudbase.net/storage/pg/introduce
官方上传细节：https://docs.cloudbase.net/storage/pg/upload
以上依据官方公开文档及主控只读保存的storage-pg-skill.md/openapi.yaml；上传/下载路由和目标容量仍需主控实测。
必要新RPC权限已解决；主要裁决点是operation_requests技术暂存用途和最小RPC集合，不能用未经说明的临时全量数据缓存蒙混。
