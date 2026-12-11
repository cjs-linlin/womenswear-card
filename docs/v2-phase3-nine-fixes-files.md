# 阶段3九项整改：本轮文件清单

按开工前429份SHA基线区分此前已有未提交改动。未暂存/提交/合并/推送。详见[机器清单](../tests/evidence/v2-phase3-nine-fixes/files.json)。新SQL仅新增MOV兼容纯校验与版本向量，未改历史迁移或生产配置；新媒体文件均为真实编码测试夹具。

| 状态 | 文件 |
| --- | --- |
| 新增 | [`cloudbase/migrations/20261211112000_card_ui3_media_formats.sql`](../cloudbase/migrations/20261211112000_card_ui3_media_formats.sql) |
| 修改 | [`docs/里程碑.md`](../docs/里程碑.md) |
| 修改 | [`docs/项目记忆.md`](../docs/项目记忆.md) |
| 修改 | [`docs/项目索引.md`](../docs/项目索引.md) |
| 修改 | [`docs/development-plan.md`](../docs/development-plan.md) |
| 新增 | [`docs/v2-phase3-nine-fixes-review.md`](../docs/v2-phase3-nine-fixes-review.md) |
| 新增 | [`docs/v2-phase3-nine-fixes-test.md`](../docs/v2-phase3-nine-fixes-test.md) |
| 新增 | [`docs/v2-phase3-nine-fixes.md`](../docs/v2-phase3-nine-fixes.md) |
| 新增 | [`scripts/check-mini-nine-fixes.mjs`](../scripts/check-mini-nine-fixes.mjs) |
| 修改 | [`src/miniprogram/app.wxss`](../src/miniprogram/app.wxss) |
| 修改 | [`src/miniprogram/components/home-manager/index.wxml`](../src/miniprogram/components/home-manager/index.wxml) |
| 修改 | [`src/miniprogram/components/home-manager/index.wxss`](../src/miniprogram/components/home-manager/index.wxss) |
| 修改 | [`src/miniprogram/components/home-view/index.wxml`](../src/miniprogram/components/home-view/index.wxml) |
| 修改 | [`src/miniprogram/components/home-view/index.wxss`](../src/miniprogram/components/home-view/index.wxss) |
| 修改 | [`src/miniprogram/components/merchant-catalog/index.js`](../src/miniprogram/components/merchant-catalog/index.js) |
| 修改 | [`src/miniprogram/components/merchant-catalog/index.wxml`](../src/miniprogram/components/merchant-catalog/index.wxml) |
| 修改 | [`src/miniprogram/components/merchant-catalog/index.wxss`](../src/miniprogram/components/merchant-catalog/index.wxss) |
| 修改 | [`src/miniprogram/components/merchant-contact/index.js`](../src/miniprogram/components/merchant-contact/index.js) |
| 修改 | [`src/miniprogram/components/merchant-contact/index.wxml`](../src/miniprogram/components/merchant-contact/index.wxml) |
| 修改 | [`src/miniprogram/components/merchant-contact/index.wxss`](../src/miniprogram/components/merchant-contact/index.wxss) |
| 修改 | [`src/miniprogram/components/merchant-notification/index.wxml`](../src/miniprogram/components/merchant-notification/index.wxml) |
| 修改 | [`src/miniprogram/components/merchant-notification/index.wxss`](../src/miniprogram/components/merchant-notification/index.wxss) |
| 修改 | [`src/miniprogram/components/ui-sheet/index.wxml`](../src/miniprogram/components/ui-sheet/index.wxml) |
| 修改 | [`src/miniprogram/components/ui-sheet/index.wxss`](../src/miniprogram/components/ui-sheet/index.wxss) |
| 修改 | [`src/miniprogram/lib/image-compress.js`](../src/miniprogram/lib/image-compress.js) |
| 修改 | [`src/miniprogram/lib/media-upload.js`](../src/miniprogram/lib/media-upload.js) |
| 修改 | [`src/miniprogram/lib/questionnaire.js`](../src/miniprogram/lib/questionnaire.js) |
| 修改 | [`src/miniprogram/pages/home/editor.js`](../src/miniprogram/pages/home/editor.js) |
| 修改 | [`src/miniprogram/pages/home/editor.wxml`](../src/miniprogram/pages/home/editor.wxml) |
| 修改 | [`src/miniprogram/pages/home/editor.wxss`](../src/miniprogram/pages/home/editor.wxss) |
| 修改 | [`src/miniprogram/pages/templates/editor.wxml`](../src/miniprogram/pages/templates/editor.wxml) |
| 修改 | [`src/miniprogram/pages/templates/editor.wxss`](../src/miniprogram/pages/templates/editor.wxss) |
| 修改 | [`src/server/local-merchant-content.mjs`](../src/server/local-merchant-content.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/blob-store.mjs`](../src/server/storage/cloudbase-pg/blob-store.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/content-registry.mjs`](../src/server/storage/cloudbase-pg/content-registry.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/media-registry.mjs`](../src/server/storage/cloudbase-pg/media-registry.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/media-runtime-registry.mjs`](../src/server/storage/cloudbase-pg/media-runtime-registry.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/ui2-media-policy.mjs`](../src/server/storage/cloudbase-pg/ui2-media-policy.mjs) |
| 修改 | [`src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs`](../src/server/storage/cloudbase-pg/ui3-owner-bridge.mjs) |
| 新增 | [`tests/fixtures/v2/png-72x72.png`](../tests/fixtures/v2/png-72x72.png) |
| 新增 | [`tests/fixtures/v2/video-72x72.mov`](../tests/fixtures/v2/video-72x72.mov) |
| 新增 | [`tests/fixtures/v2/video-72x72.mp4`](../tests/fixtures/v2/video-72x72.mp4) |
| 新增 | [`tests/fixtures/v2/webp-72x72.webp`](../tests/fixtures/v2/webp-72x72.webp) |
| 修改 | [`tests/miniprogram/calibration-ui.test.mjs`](../tests/miniprogram/calibration-ui.test.mjs) |
| 修改 | [`tests/miniprogram/image-compress.test.mjs`](../tests/miniprogram/image-compress.test.mjs) |
| 修改 | [`tests/miniprogram/media-upload.test.mjs`](../tests/miniprogram/media-upload.test.mjs) |
| 新增 | [`tests/miniprogram/nine-fixes-ui.test.mjs`](../tests/miniprogram/nine-fixes-ui.test.mjs) |
| 修改 | [`tests/miniprogram/upload-format.test.mjs`](../tests/miniprogram/upload-format.test.mjs) |
| 新增 | [`tests/server/ui3-media-formats.test.mjs`](../tests/server/ui3-media-formats.test.mjs) |
| 修改 | [`tests/support/cloudbase-pg-ui3-harness.mjs`](../tests/support/cloudbase-pg-ui3-harness.mjs) |
| 修改 | [`tests/support/ui3-http-fixture.mjs`](../tests/support/ui3-http-fixture.mjs) |

新增11、修改40。本清单自身、候选副本与证据目录不递归计入。空白检查：通过；最终源码/编译/映射/候选指纹及AppID、正式API一致性检查通过。
