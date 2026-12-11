# 阶段3设计校准：本轮文件清单

按本轮开工前418份文件SHA-256基线比较，区分先前已有未提交内容；未暂存/提交/改写Git历史。详见[机器清单](../tests/evidence/v2-phase3-calibration/files.json)。

仅列本轮改变的源码、测试、脚本和文档，测试证据目录及候选副本另存；本清单自身不递归计入。新增JPEG为真实编码测试夹具；服务端仅multipart MIME透传，未改数据库/生产配置。

| 状态 | 文件 |
| --- | --- |
| 修改 | [`docs/里程碑.md`](../docs/里程碑.md) |
| 修改 | [`docs/项目记忆.md`](../docs/项目记忆.md) |
| 修改 | [`docs/项目索引.md`](../docs/项目索引.md) |
| 修改 | [`docs/development-plan.md`](../docs/development-plan.md) |
| 新增 | [`docs/v2-phase3-calibration-review.md`](../docs/v2-phase3-calibration-review.md) |
| 新增 | [`docs/v2-phase3-calibration-test.md`](../docs/v2-phase3-calibration-test.md) |
| 新增 | [`docs/v2-phase3-calibration.md`](../docs/v2-phase3-calibration.md) |
| 新增 | [`scripts/check-mini-calibration.mjs`](../scripts/check-mini-calibration.mjs) |
| 新增 | [`src/miniprogram/components/business-icon-picker/index.js`](../src/miniprogram/components/business-icon-picker/index.js) |
| 新增 | [`src/miniprogram/components/business-icon-picker/index.json`](../src/miniprogram/components/business-icon-picker/index.json) |
| 新增 | [`src/miniprogram/components/business-icon-picker/index.wxml`](../src/miniprogram/components/business-icon-picker/index.wxml) |
| 新增 | [`src/miniprogram/components/business-icon-picker/index.wxss`](../src/miniprogram/components/business-icon-picker/index.wxss) |
| 修改 | [`src/miniprogram/components/home-view/index.wxml`](../src/miniprogram/components/home-view/index.wxml) |
| 修改 | [`src/miniprogram/components/home-view/index.wxss`](../src/miniprogram/components/home-view/index.wxss) |
| 修改 | [`src/miniprogram/components/merchant-cards/index.json`](../src/miniprogram/components/merchant-cards/index.json) |
| 修改 | [`src/miniprogram/components/merchant-cards/index.wxml`](../src/miniprogram/components/merchant-cards/index.wxml) |
| 修改 | [`src/miniprogram/components/merchant-catalog/index.wxml`](../src/miniprogram/components/merchant-catalog/index.wxml) |
| 修改 | [`src/miniprogram/components/showcase-view/index.json`](../src/miniprogram/components/showcase-view/index.json) |
| 修改 | [`src/miniprogram/components/showcase-view/index.wxml`](../src/miniprogram/components/showcase-view/index.wxml) |
| 修改 | [`src/miniprogram/components/ui-empty/index.wxss`](../src/miniprogram/components/ui-empty/index.wxss) |
| 修改 | [`src/miniprogram/lib/image-compress.js`](../src/miniprogram/lib/image-compress.js) |
| 修改 | [`src/miniprogram/lib/media-upload.js`](../src/miniprogram/lib/media-upload.js) |
| 修改 | [`src/miniprogram/lib/ui-foundation.wxss`](../src/miniprogram/lib/ui-foundation.wxss) |
| 修改 | [`src/miniprogram/pages/card/index.json`](../src/miniprogram/pages/card/index.json) |
| 修改 | [`src/miniprogram/pages/card/index.wxml`](../src/miniprogram/pages/card/index.wxml) |
| 修改 | [`src/miniprogram/pages/card/v2-contact.wxml`](../src/miniprogram/pages/card/v2-contact.wxml) |
| 修改 | [`src/miniprogram/pages/catalog/product.wxml`](../src/miniprogram/pages/catalog/product.wxml) |
| 修改 | [`src/miniprogram/pages/home/business.json`](../src/miniprogram/pages/home/business.json) |
| 修改 | [`src/miniprogram/pages/home/categories.json`](../src/miniprogram/pages/home/categories.json) |
| 修改 | [`src/miniprogram/pages/home/cooperation.json`](../src/miniprogram/pages/home/cooperation.json) |
| 修改 | [`src/miniprogram/pages/home/editor.js`](../src/miniprogram/pages/home/editor.js) |
| 修改 | [`src/miniprogram/pages/home/editor.wxml`](../src/miniprogram/pages/home/editor.wxml) |
| 修改 | [`src/miniprogram/pages/home/editor.wxss`](../src/miniprogram/pages/home/editor.wxss) |
| 修改 | [`src/miniprogram/pages/home/factory.json`](../src/miniprogram/pages/home/factory.json) |
| 修改 | [`src/miniprogram/pages/home/featured.json`](../src/miniprogram/pages/home/featured.json) |
| 修改 | [`src/miniprogram/pages/home/hero.json`](../src/miniprogram/pages/home/hero.json) |
| 修改 | [`src/miniprogram/pages/home/item.json`](../src/miniprogram/pages/home/item.json) |
| 修改 | [`src/miniprogram/pages/index/index.json`](../src/miniprogram/pages/index/index.json) |
| 修改 | [`src/miniprogram/pages/index/index.wxml`](../src/miniprogram/pages/index/index.wxml) |
| 修改 | [`src/miniprogram/pages/media/crop.wxml`](../src/miniprogram/pages/media/crop.wxml) |
| 修改 | [`src/miniprogram/pages/media/crop.wxss`](../src/miniprogram/pages/media/crop.wxss) |
| 修改 | [`src/miniprogram/pages/templates/editor.json`](../src/miniprogram/pages/templates/editor.json) |
| 修改 | [`src/miniprogram/pages/templates/editor.wxml`](../src/miniprogram/pages/templates/editor.wxml) |
| 修改 | [`src/miniprogram/pages/templates/picker.json`](../src/miniprogram/pages/templates/picker.json) |
| 修改 | [`src/miniprogram/pages/templates/picker.wxml`](../src/miniprogram/pages/templates/picker.wxml) |
| 修改 | [`src/server/local-media-upload.mjs`](../src/server/local-media-upload.mjs) |
| 新增 | [`tests/fixtures/v2/jpeg-72x72.jpg`](../tests/fixtures/v2/jpeg-72x72.jpg) |
| 新增 | [`tests/miniprogram/calibration-ui.test.mjs`](../tests/miniprogram/calibration-ui.test.mjs) |
| 修改 | [`tests/miniprogram/image-compress.test.mjs`](../tests/miniprogram/image-compress.test.mjs) |
| 修改 | [`tests/miniprogram/media-upload.test.mjs`](../tests/miniprogram/media-upload.test.mjs) |
| 修改 | [`tests/miniprogram/scene-harness.mjs`](../tests/miniprogram/scene-harness.mjs) |
| 新增 | [`tests/miniprogram/upload-format.test.mjs`](../tests/miniprogram/upload-format.test.mjs) |
| 修改 | [`tests/miniprogram/v2-catalog.test.mjs`](../tests/miniprogram/v2-catalog.test.mjs) |
| 修改 | [`tests/miniprogram/v2-contact.test.mjs`](../tests/miniprogram/v2-contact.test.mjs) |
| 修改 | [`tests/miniprogram/v2-home.test.mjs`](../tests/miniprogram/v2-home.test.mjs) |

新增 11，修改 44。本轮范围空白检查：通过。
