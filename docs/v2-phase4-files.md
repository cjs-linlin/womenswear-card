# 阶段4改动文件清单

相对本轮基线 `2993a70` 及开工前文件 SHA：**47 份源码、资源、脚本、测试与文档**改变，另有独立阶段4证据。未删除文件，既有其他任务文件字节保持；未暂存、提交、合并或推送。

详细哈希及候选无漂移检查见 [机器清单](../tests/evidence/v2-phase4/files.json)。本清单自身与机器清单不递归计算自身哈希。

| 文件 | 变化 |
| --- | --- |
| `.dockerignore` | 修改 |
| `Dockerfile` | 修改 |
| `cloudbase/migrations/20261212010000_card_ui4_admin_catalog.sql` | 新增 |
| `docs/development-plan.md` | 修改 |
| `docs/v2-phase4-delivery.md` | 新增 |
| `docs/里程碑.md` | 修改 |
| `docs/项目索引.md` | 修改 |
| `docs/项目记忆.md` | 修改 |
| `scripts/start-v2-phase4-acceptance.mjs` | 新增 |
| `src/admin-web/account-config.js` | 新增 |
| `src/admin-web/admin-api.js` | 新增 |
| `src/admin-web/app.js` | 修改 |
| `src/admin-web/catalog-batch.js` | 新增 |
| `src/admin-web/content-builder.css` | 新增 |
| `src/admin-web/content-builder.js` | 新增 |
| `src/admin-web/home-preview.js` | 新增 |
| `src/admin-web/index.html` | 修改 |
| `src/admin-web/media-upload.js` | 修改 |
| `src/admin-web/preview.html` | 新增 |
| `src/admin-web/qr-code.js` | 新增 |
| `src/admin-web/readonly-preview.js` | 新增 |
| `src/admin-web/styles.css` | 修改 |
| `src/admin-web/ui-dialog.js` | 修改 |
| `src/admin-web/ui-kit/assets/fonts/Inter-latin-1.woff2` | 新增 |
| `src/admin-web/ui-kit/assets/fonts/OFL.txt` | 新增 |
| `src/admin-web/ui-kit/components.css` | 新增 |
| `src/admin-web/ui-kit/loaders.css` | 新增 |
| `src/admin-web/ui-kit/tokens.css` | 新增 |
| `src/admin-web/ui-kit/ui-kit.css` | 新增 |
| `src/server/admin-content-routes.mjs` | 修改 |
| `src/server/local-admin-content.mjs` | 修改 |
| `src/server/local-merchant-content.mjs` | 修改 |
| `src/server/local-merchant-store.mjs` | 修改 |
| `src/server/local-server.mjs` | 修改 |
| `src/server/storage/cloudbase-pg/business-runtime.mjs` | 修改 |
| `src/server/storage/cloudbase-pg/production-runtime.mjs` | 修改 |
| `src/server/storage/cloudbase-pg/ui2-admin-adapter.mjs` | 修改 |
| `src/server/storage/cloudbase-pg/ui4-admin-bridge.mjs` | 新增 |
| `src/server/storage/contracts.mjs` | 修改 |
| `src/server/storage/domain/admin-content.mjs` | 修改 |
| `tests/admin-web/phase4-browser.test.mjs` | 新增 |
| `tests/admin-web/phase4-http.test.mjs` | 新增 |
| `tests/admin-web/scene-config-browser.test.mjs` | 修改 |
| `tests/server/ui4-admin-bridge.test.mjs` | 新增 |
| `tests/support/admin-ui-module-fixture.mjs` | 修改 |
| `tests/support/cloudbase-pg-production-harness.mjs` | 修改 |
| `tests/support/cloudbase-pg-ui3-harness.mjs` | 修改 |

独立验收证据 49 份；源码语法与差异空白检查见 [离线检查](../tests/evidence/v2-phase4/offline-checks.json)。
