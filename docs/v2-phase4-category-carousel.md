# 生产品类横向滑动微调

2026-12-12，阶段4上线前增量修正。仅修改前端，不修改数据库、接口或原生 select。

- 小程序共用 home-view（访客态与预览态）改用 scroll-view scroll-x，隐藏滚动条；每屏约2.2张，保留3:4图片和左下角品类名称、简述。1–2张保持自然居左，不补占位。
- Web代建手机预览采用同样2.2张、3:4横向滑动与底部文字渐变。未改其他模块布局。
- 官方离线 WCC 33/WCSC 35、JS 57、JSON 31、304引用、108素材和386动作绑定检查通过；Web JS语法通过。
- 全新临时配置的无头浏览器检查30场景：小程序WCC网页映射320/375/390/430宽、Web1280/1440宽，各含0/1/2/3/6张。比例、单行、露边、末张可达、少量不溢出与根无横向滚动均通过；截图已查看。这不等同于微信原生或真机验收。

源码变更：src/miniprogram/components/home-view/index.wxml、index.wxss；src/admin-web/home-preview.js、content-builder.css。[编译证据](../tests/evidence/v2-phase4-carousel/compile/checks.json)、[尺寸及滑动证据](../tests/evidence/v2-phase4-carousel/results.json)。

复核命令：node tests/evidence/v2-phase4-carousel/compile.mjs；node tests/evidence/v2-phase4-carousel/check.mjs。后者需安装Chrome或Edge，仅启动全新无头实例。原生轻扫手感与字体最终观感待开发者工具/真机人工复核。

六项自检：范围仅4份前端源码；卡片比例保留；单屏露边明确；少量自然排布；后台预览同步；未触碰已有数据和接口。此次指定本地提交备注为 fix: category horizontal carousel，未push。
