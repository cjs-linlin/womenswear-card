# 公共整卡读取20开发交接

范围：依据 `large-read-decision20.md` 实施公共整卡读取一侧，未执行云端、`.private`、真实SQLite、既有服务、桌面或浏览器操作；未做Git写入、推送或合并。

## 交付

- `20261201153000_card_public_read.sql` 只增加 `card_cards_v4_public_read(p_context jsonb,p_args jsonb)`，覆写原v1 query的readiness段；所有v1业务arm、v2整函数及1–19 SQL保持。完整公开DTO从active分享及publication复合归属读出，只覆盖冻结contact/card/revision。局部SQL12秒；新wire cap419430400，完整SQL result text bound419364864，防御超限用原503 tuple。
- `public-read-registry.mjs` 导出 `PUBLIC_READ_RPC_DESCRIPTORS`（v1/v2 query同名替换项及新whole项）、`isPublicReadCompatibleLinearPage`、`isPublicReadCompatibleRuntimePage`、`isPublicReadResult`、`PUBLIC_READ_MIGRATION_VERSIONS`。20 readiness先exact20/79校验，再clone映射v2的19/78或v1真正支持的10/76；其他页委托原validator。whole复用原完整public DTO validator且只接受card，不再附加一遍独立通用JSON树遍历。
- `public-read-schema-contract.mjs` 导出 `PUBLIC_READ_MIGRATION_CONTRACT`、别名 `RUNTIME_PUBLIC_READ_MIGRATION_CONTRACT`、`validatePublicReadCatalog` 及目录SQL别名。先核新层定义/安全/账本，再clone恢复19交冻结完整validator；重复与深冻结输入验证无污染。
- `createPublicReadQuery({bus,linearQuery})` 只接整卡，经preview开发提供的 `withReadScope` 使用同一signal/check/schedule及50秒；返回前完整DTO、card和显式revision匹配。产品/模块详情委托原linear。
- `business-bus.mjs` 仅新增compact runtime name；新独立DB wrapper `createPublicReadDatabase({includePublicRead=true,...options})` 为true时以19为底apply20，为false时原样旧构造。

生产runtime、production harness与factory由主控单独接线；本侧未改这三文件。共享scope、preview及identity proxy由另一开发负责。

## 验证

1. `node --test tests/server/cloudbase-pg-runtime-public-read.test.mjs`：12/12，最终日志 `public-read20-developer.tap`。真实小型隔离PG迁移/SQL、20/79/111目录重复及frozen纯度、未知/overload/ledger/ACL/GUC/定义/两CHECK漂移拒绝；6种scene/mode加空卡，旧SQL及独立Node完整投影一致；legacy token/fingerprint、停用过期旧链接、错revision/active/composite归属/sync指针、原产品/模块详情；实际PG文本的边界恰等/少一字节及503；readiness新函数STABLE/ACL/GUC反例；DTO数量边界20k/181520；小cap模拟流与专有400MiB头部、坏UTF8/截断/超界、预取消/慢body/重试剩余预算/终验/迟到取消。
2. `node --test --test-concurrency=1 tests/server/cloudbase-pg-production-factory.test.mjs tests/server/cloudbase-pg-production-bus.test.mjs tests/server/cloudbase-pg-runtime-template-visibility.test.mjs`：21/21（factory13、bus2、原19专项6）。没有改原19断言。
3. 冻结脚本 `freeze-public-read20.mjs` 核对原60、19七冻结文件和1–19 SQL全字节一致。

这是开发者自检，不替代fresh独立审查/测试。没有以小DB或数量边界测试冒充最大约213MB Native完整wire、正式factory/HTTP50/55秒或RSS通过；这些仍由主控执行。

## 冻结

`public-read20-developer-freeze.json`：7个本侧正式新增/改动文件，文件清单SHA256 `f02fa5a2957d5329b03c45e88f6a99a837feedf33ecc925e48dfa85fdd212362`。

- 迁移：29,374字节，SHA256 `a89f83c2a27eeafc233bd079d8cb01b303638d4ae3034f36ecf97e179fb2a183`。
- v1 query规范定义：`2e517b0da24481e0bd8f1cef83f858958e7a52d54499583f1e0bf95ab1d7a3c2`。
- whole规范定义：`19156d1f274a345de72122500a484c477303d59678adf9785ef0d6d84f3f1db2`。

临时构建脚本及小DB前后目录快照只作开发追溯；正式新合同的定义hash已硬编码，不在运行时从SQL或实际目录自推。
