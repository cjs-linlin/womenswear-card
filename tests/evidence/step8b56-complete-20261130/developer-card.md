# Card 开发交付

- 根目录：D:/AI-Workspace/Projects/服装平台。
- 分支：chore/cloudbase-pg-foundation；HEAD基线：6a15b75e4b1addef2068937f64b812496d99fc04；本Agent没有branch/commit/push/merge。
- 依据：本轮task-brief、D1最终接口与主控追加裁决；Card15方法已实现，交回主控做独立审查、全量及目标云实测。本报告属于开发者自检，不替代独立验收。
- Node v24.19.0；实际SQL为本机PGlite PostgreSQL/WASM执行，SQLite对照仅`:memory:`和原测试独立临时库。

## 改动

1. `storage/domain/cards.mjs`机械提取原选择校验、canonicalJson/identity/v2 SHA、resolver、summary/detail/publicProjection；local-cards仅导入与薄包装，旧初始化/启动历史冻结/SQL及版本算法保留。
2. `createCardExtension(bus)`冻结返回原15方法，8个固定Card RPC；三个picker复用Content RPC，未从Node调用其他store方法拼事务。显式同E的已准备canonical参数用memo保持；只有确定source_changed允许重建1次，未知传输不自动重试/换ID。
3. 新不可变迁移`20261130122000_card_cards.sql`：一次原子DO、Content前置账/对象及本域碰撞检查、本域meta账、8 public RPC和11 private helper。所有函数首service guard，固定search_path/INVOKER/精确ACL；写复用8042026113001旧锁，公开写锁后fresh_context。
4. `cards_v1_snapshot(text,jsonb)`及`cards_v1_current(text,text,text)`遵循D1固定DTO；后者含maskedPhone，没有当前owner enabled/expire gate。普通version错404、lead-context联系错409、submission缺/错版本问卷409。完整冻结scene/UI/title/cardName/contact/questions。
5. owner_inputs使用一条SELECT/CTE，从所选引用取有界source，detail源把每组cap临时设null取得全部当前有效选择；SQL/Node resolver用实际cap保持先limit后剔私有QR。源与publication为一致视图；非整个环境下载。
6. publish/sync锁后复核模板归属/版本、merchant dataVersion，重新从Content重建完整期望四元组，比canonicalText解出的JSONB全值及原UTF8字节SHA；不以jsonb::text生成v2指纹。v2先命中再比完整内容；旧非v2等价版按最早active链接回认，不改旧fingerprint/revision/card，canonical索引仍非唯一。
7. refresh仅改updated_at/version，不改暂不可用selection；sync仅切active卡指针，token不变。主控追加裁决已实施：owner_inputs支持mode=sync；零active时source/publication=null，Node直接0/null；SQL另保留零active早返，不读取损坏live源、不造revision。
8. media_ref只校验当前版本、冻结白名单和私有QR排除；readBlob真实Buffer+摘要由bus校验，Card转回旧`{contentType,bytes:number,content:Buffer}`，没有把metadata当字节。
9. 独立schema-contract导出CARD_VERSION/NAME、8 RPC/11 helper签名、19份规范pg_get_functiondef SHA256及本域catalog校验。旧foundation/identity/201 tuple和既有断言未编辑。

## 分域与既有回归检查

最终命令：

`node --test tests/server/cloudbase-pg-card-domain.test.mjs tests/server/cloudbase-pg-card-sql.test.mjs tests/server/card-config-snapshots.test.mjs`

R7复修后38项通过、0失败、0跳过，22420.4225ms。其中新domain6+真实PGlite15=21项，旧card-config-snapshots17项。完整输出在忽略目录`.tmp/step8b56-complete-20261130/card-r7-test.log`；此前R6的36项及原33项记录分别保留于card-r6-test.log/card-final-test.log。

- canonical覆盖四元组全部元素、对象键序不变/数组顺序改变、UTF16键序与UTF8 SHA原文；模块title缺省/空串/emoji、scene与稀疏UI冻结。
- 旧SQLite同源resolver与PG完整DTO对照；live summary/detail/preview无持久化；contact/questions/templateName/UI各变更产生独立revision，旧链接不变。
- 20000选择、>128KiB真实本机RPC请求、Number.MAX_SAFE_INTEGER cap保存/发布链无截断；旧选择校验文案和容量保留。
- 锁后伪造canonical及哈希自洽仍被拒；过时source被拒；v2同fingerprint异内容500不改旧版；双legacy等价revision仍两行、回认最早active旧card。
- archive/恢复及refresh保持原selection；QR过滤在cap之后；只更新active指针，inactive卡及token保持；no-active且源损坏时Node/SQL均0/null且0新revision。
- 同E重放稳定、撤销后重新鉴权；停用/到期的既有公开分享/lead-context仍可读；媒体返回确实Buffer，私有QR拒绝，普通错v404和联系错v409。
- 迁移末尾注入失败全部DDL/账本回滚；所有19个实际函数先拒缺/错误service role，anon/authenticated无EXECUTE；规范catalog/ACL/配置/hash过。

此前另单跑原`tests/server/local-cards.test.mjs`两次，均因系统对127.0.0.1随机端口的connect EACCES失败（13893、40838），没有改测试断言或用跳过掩盖；该文件需主控独立全量环境再次验。38项最终命令不包含此未通过文件。`git diff --check -- src/server/local-cards.mjs`通过；语法检查通过。

## R6 容量复审修复

独立审查指出Card结果validator收窄了原Content合法容量。仅修改新Card registry及本域新测试，SQL resolver、迁移及其19份定义hash保持不变。

- 公司slogan恢复160 UTF16字符；简介媒体恢复20。
- 嵌套模块按共享CONTENT_MODULES精确校验services9/series20/cases20/qualifications1，每模块最多30条；公开单独section结果的冻结DTO没有section字段，其有限union使用最大20。
- 发布assets上限按原容量推导：20+30×(9+20+20+1)+20000×9=181520，181521拒绝。
- BlobRef.objectKey与Media/Engagement统一为2048，2049拒绝。
- 新真实PG链使用全部1520个profile独立媒体、商品9个独立媒体，以及满上限name/englishName/slogan/description/item title/item description/module title，saveProfile→saveProduct→saveTemplate→preview→publish→public read→四种section详情全过。该链共1529个公开资产。
- 另以20000个实际product结果对象、全部181520个被引用资产构造完整内存snapshot，验证合法最大聚合容量通过，各媒体上限+1、条目31和资产181521均拒绝。此项是结果validator容量验证；**未执行20000商品×9独立资产的完整PG/目标云构建，也不声称该最大组合的云端通道或性能已验。**

## R7 未知结果后重放复审修复

独立审查复现：publish已commit但响应丢失503后，另一E改source，同E重放遇source_changed时旧adapter误清canonical参数、重建并发第三RPC，导致同requestId变hash。主控在独立run2完成并核SHA后授权以下最小修复；只改新Card adapter、新Card SQL测试及本报告，SQL没有改动。

- material增加持久uncertain标志。仅受控MerchantStoreError且整数4xx业务拒绝视作确定结果；500/503及其他未知异常均将标志置true。
- 曾经未知的同E后续遇source_changed直接原样抛出，保留原args/canonicalText，不重建、不补第三RPC。未经历未知时，首次明确source_changed仍允许至多一次重建。
- 新真实PGlite/假HTTP链覆盖：publish commit后注入丢响应503→另一E调用saveCompany改源→原E重放409source_changed。断言publish实际只有2 RPC、两次requestHash/canonicalText/args完全一致、owner_inputs仅1次、publication/share各1。
- 另一真实PG场景连续在两次publish前用不同E改源，证明无未知情况下会重建1次且第二个明确source_changed停止：2 RPC、2 input reads、不同hash、0 publication。
- 原独立复现脚本review-card-unknown-source.mjs实际复验输出：第一次storage_backend_unavailable，第二次business_source_changed；publishRpcCalls=2、distinctHashes=1、storedPublications=1。

## 跨域依赖与验收边界

- 依赖主控shared request/complete、bus/decoder和Content source实现。已使用实际新shared/content迁移编译测试。主控已裁决B4配置源版本缺口：在新shared迁移加只对scene_type/expire_at/ui_config实变递增data_version的精确触发器，旧身份迁移/RPC不改；该触发器及组合catalog由主控负责，Card未编辑root文件。
- PGlite单连接不是目标云并发证明；真实云同模板并发、源竞态/同步对submit、管理通道晚失败回滚、双账/21表精确清场和完整catalog由主控继续。
- Card readPublishedMedia只完成隔离字节BlobStore契约与PG授权/元数据。真实私有桶/对象传输和正式PG运行入口留8C；正式factory继续关闭，不声称已经上线或真实云字节验收。
- 没有读取.private、真实SQLite；没有Cloud写、桶、CloudRun、现有服务、桌面/浏览器/微信、真实通知操作；没有修改已应用迁移、错误tuple、共享基座或其他Agent域文件。
- 回滚开发改动仅恢复本报告列出的8个Card文件；未来若新迁移已被主控应用，修复须追加版本，不回写或删除已部署SQL。

## 最终文件 SHA256

| 文件 | SHA256 |
| --- | --- |
| `src/server/storage/domain/cards.mjs` | `c330aaa425db76f83474361a92a30479678e2fa22fcf43aa95cb6956819acd92` |
| `src/server/storage/cloudbase-pg/card-adapter.mjs` | `5f4f433d5d93fbaaf86d8185d448712046a1af2abc6670a9fb2984b3c667c0a0` |
| `src/server/storage/cloudbase-pg/card-registry.mjs` | `019f8693705dbf68f289dd1d9f50be3a07629e364b0016921334d3cd947fee70` |
| `src/server/storage/cloudbase-pg/card-schema-contract.mjs` | `81c039781ed72b274503f71a1eec298e7a933bb61bf25527d54bb383b3316830` |
| `cloudbase/migrations/20261130122000_card_cards.sql` | `4ebcd440915f40cb6cd0921ea0e8d7951abd3b8f86e3bcb9d5f77104ee136934` |
| `src/server/local-cards.mjs` | `94e5361bbc049f44daffd00629ca3ba98102e959cbdb241fbe8c8d5aaedf61bc` |
| `tests/server/cloudbase-pg-card-domain.test.mjs` | `341c22f267a197956fa59954f7fc853a658240a69bfedc0c421d458f59249d0c` |
| `tests/server/cloudbase-pg-card-sql.test.mjs` | `441144efe7a4ec2e8b2cfdd18d909b05954a265bf07506ed454b1bd87daa7293` |
