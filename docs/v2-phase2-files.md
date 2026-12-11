# 阶段2改动文件清单

以本轮开工前528个文件的SHA256记录为比较基线，列出本轮新增或再次修改的文件；不把阶段1及更早已有的Git未提交改动算成本轮成果。源码、测试与文档共71个文件。临时测试日志另见证据目录。

本轮没有修改旧SQL迁移、小程序/Web业务页面、AppID、API域名或生产环境变量；当前分支与HEAD保持开工时不变。

## 迁移

| 类型 | 文件 |
| --- | --- |
| 新增 | [cloudbase/migrations/20261211100000_card_ui2_content.sql](../cloudbase/migrations/20261211100000_card_ui2_content.sql) |
| 新增 | [cloudbase/migrations/20261211101000_card_ui2_cards.sql](../cloudbase/migrations/20261211101000_card_ui2_cards.sql) |
| 新增 | [cloudbase/migrations/20261211102000_card_ui2_media.sql](../cloudbase/migrations/20261211102000_card_ui2_media.sql) |
| 新增 | [cloudbase/migrations/20261211103000_card_ui2_admin.sql](../cloudbase/migrations/20261211103000_card_ui2_admin.sql) |
| 新增 | [cloudbase/migrations/20261211104000_card_ui2_runtime.sql](../cloudbase/migrations/20261211104000_card_ui2_runtime.sql) |

## 服务端与领域

| 类型 | 文件 |
| --- | --- |
| 新增 | [src/server/admin-content-routes.mjs](../src/server/admin-content-routes.mjs) |
| 新增 | [src/server/content-preview-routes.mjs](../src/server/content-preview-routes.mjs) |
| 新增 | [src/server/local-admin-content.mjs](../src/server/local-admin-content.mjs) |
| 修改 | [src/server/local-card-routes.mjs](../src/server/local-card-routes.mjs) |
| 修改 | [src/server/local-cards.mjs](../src/server/local-cards.mjs) |
| 修改 | [src/server/local-content-routes.mjs](../src/server/local-content-routes.mjs) |
| 修改 | [src/server/local-leads.mjs](../src/server/local-leads.mjs) |
| 新增 | [src/server/local-media-quota.mjs](../src/server/local-media-quota.mjs) |
| 修改 | [src/server/local-merchant-content.mjs](../src/server/local-merchant-content.mjs) |
| 修改 | [src/server/local-merchant-store.mjs](../src/server/local-merchant-store.mjs) |
| 修改 | [src/server/local-ops.mjs](../src/server/local-ops.mjs) |
| 修改 | [src/server/local-platform-contact-routes.mjs](../src/server/local-platform-contact-routes.mjs) |
| 修改 | [src/server/local-platform-contact.mjs](../src/server/local-platform-contact.mjs) |
| 修改 | [src/server/local-server.mjs](../src/server/local-server.mjs) |
| 修改 | [src/server/local-ui-config.mjs](../src/server/local-ui-config.mjs) |
| 修改 | [src/server/startup-diagnostics.mjs](../src/server/startup-diagnostics.mjs) |
| 修改 | [src/server/storage/cloudbase-pg/business-runtime.mjs](../src/server/storage/cloudbase-pg/business-runtime.mjs) |
| 修改 | [src/server/storage/cloudbase-pg/engagement-registry.mjs](../src/server/storage/cloudbase-pg/engagement-registry.mjs) |
| 修改 | [src/server/storage/cloudbase-pg/production-media-adapter.mjs](../src/server/storage/cloudbase-pg/production-media-adapter.mjs) |
| 修改 | [src/server/storage/cloudbase-pg/production-runtime.mjs](../src/server/storage/cloudbase-pg/production-runtime.mjs) |
| 修改 | [src/server/storage/cloudbase-pg/runtime-errors.mjs](../src/server/storage/cloudbase-pg/runtime-errors.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-admin-adapter.mjs](../src/server/storage/cloudbase-pg/ui2-admin-adapter.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-cards-adapter.mjs](../src/server/storage/cloudbase-pg/ui2-cards-adapter.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-client.mjs](../src/server/storage/cloudbase-pg/ui2-client.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-content-adapter.mjs](../src/server/storage/cloudbase-pg/ui2-content-adapter.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-content-rules.mjs](../src/server/storage/cloudbase-pg/ui2-content-rules.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-media-adapter.mjs](../src/server/storage/cloudbase-pg/ui2-media-adapter.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-media-policy.mjs](../src/server/storage/cloudbase-pg/ui2-media-policy.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-registry.mjs](../src/server/storage/cloudbase-pg/ui2-registry.mjs) |
| 新增 | [src/server/storage/cloudbase-pg/ui2-schema-manifest.mjs](../src/server/storage/cloudbase-pg/ui2-schema-manifest.mjs) |
| 修改 | [src/server/storage/contracts.mjs](../src/server/storage/contracts.mjs) |
| 新增 | [src/server/storage/domain/admin-content.mjs](../src/server/storage/domain/admin-content.mjs) |
| 修改 | [src/server/storage/domain/cards.mjs](../src/server/storage/domain/cards.mjs) |
| 修改 | [src/server/storage/domain/content.mjs](../src/server/storage/domain/content.mjs) |
| 修改 | [src/server/storage/domain/leads.mjs](../src/server/storage/domain/leads.mjs) |
| 修改 | [src/server/storage/domain/notifications.mjs](../src/server/storage/domain/notifications.mjs) |

## 旧迁移工具兼容

| 类型 | 文件 |
| --- | --- |
| 修改 | [src/ops/d3/fixture.mjs](../src/ops/d3/fixture.mjs) |
| 修改 | [src/ops/d3/source.mjs](../src/ops/d3/source.mjs) |
| 新增 | [src/ops/d3/sqlite-v1-schema.mjs](../src/ops/d3/sqlite-v1-schema.mjs) |

## 测试

| 类型 | 文件 |
| --- | --- |
| 修改 | [tests/server/async-storage.test.mjs](../tests/server/async-storage.test.mjs) |
| 修改 | [tests/server/card-config-snapshots.test.mjs](../tests/server/card-config-snapshots.test.mjs) |
| 修改 | [tests/server/cloudbase-pg-content-support.mjs](../tests/server/cloudbase-pg-content-support.mjs) |
| 修改 | [tests/server/cloudbase-pg-production-factory.test.mjs](../tests/server/cloudbase-pg-production-factory.test.mjs) |
| 修改 | [tests/server/cloudbase-pg-runtime-gateway-budget.test.mjs](../tests/server/cloudbase-pg-runtime-gateway-budget.test.mjs) |
| 修改 | [tests/server/cloudbase-pg-runtime-lock-budget.test.mjs](../tests/server/cloudbase-pg-runtime-lock-budget.test.mjs) |
| 修改 | [tests/server/cloudbase-pg-runtime-sql.test.mjs](../tests/server/cloudbase-pg-runtime-sql.test.mjs) |
| 修改 | [tests/server/d3-legacy-source.test.mjs](../tests/server/d3-legacy-source.test.mjs) |
| 修改 | [tests/server/local-ops.test.mjs](../tests/server/local-ops.test.mjs) |
| 修改 | [tests/server/local-scene-config.test.mjs](../tests/server/local-scene-config.test.mjs) |
| 修改 | [tests/server/production-startup-diagnostics.test.mjs](../tests/server/production-startup-diagnostics.test.mjs) |
| 新增 | [tests/server/ui2-admin.test.mjs](../tests/server/ui2-admin.test.mjs) |
| 新增 | [tests/server/ui2-cards.test.mjs](../tests/server/ui2-cards.test.mjs) |
| 新增 | [tests/server/ui2-content.test.mjs](../tests/server/ui2-content.test.mjs) |
| 新增 | [tests/server/ui2-http.test.mjs](../tests/server/ui2-http.test.mjs) |
| 新增 | [tests/server/ui2-media-quota.test.mjs](../tests/server/ui2-media-quota.test.mjs) |
| 新增 | [tests/server/ui2-migration.test.mjs](../tests/server/ui2-migration.test.mjs) |
| 修改 | [tests/support/cloudbase-pg-production-harness.mjs](../tests/support/cloudbase-pg-production-harness.mjs) |
| 新增 | [tests/support/cloudbase-pg-ui2-harness.mjs](../tests/support/cloudbase-pg-ui2-harness.mjs) |

## 文档

| 类型 | 文件 |
| --- | --- |
| 修改 | [docs/development-plan.md](development-plan.md) |
| 修改 | [docs/v2-phase1-delivery.md](v2-phase1-delivery.md) |
| 新增 | [docs/v2-phase2-delivery.md](v2-phase2-delivery.md) |
| 新增 | [docs/v2-phase2-test-report.md](v2-phase2-test-report.md) |
| 新增 | [docs/v2-phase2-worklog.md](v2-phase2-worklog.md) |
| 修改 | [docs/项目索引.md](项目索引.md) |
| 修改 | [docs/项目记忆.md](项目记忆.md) |
| 新增 | [docs/v2-phase2-files.md](v2-phase2-files.md) |

