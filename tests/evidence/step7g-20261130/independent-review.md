# 第 7 步 G 独立复审

结论：本轮范围内复审通过，未发现新增 P1/P2。日期：2026-11-30。

- 最终候选：`6ba897897a97b263cd85d947e6c7ebaf0ca27d8ad10e6b14dd99668edfc40ef0`。
- 基线为本轮开始时的工作树 `baseline.json`，不是 Git HEAD；独立重跑 `check-scope.mjs`，确认仅 10 个小程序 WXML/WXSS 改变，101 份其他源码不变，没有新增或删除源码。JS、后端、Web 后台、配置快照、版本指纹与问卷校验未改。
- 简介改为与画册卡片一致的白卡与轻阴影，无引用饰条。同步面板只保留抓手、两张独立选项卡及分隔后的取消；原目标 ID、data-kind、禁用状态与点击事件保留。
- 心形采用小型深色半透明圆底；局部图标选择器覆盖原封面图样式，避免图标被撑满。未选白色线框、已选珊瑚色实心均可辨认。
- 编号及复制胶囊紧凑，与分类和标签等高。已去除使用者与访客单品详情底部重复竖图；轮播、缩略图、放大入口与复制事件仍在。
- 访客问卷及工作台问卷预览抬头均为“联系信息”，标题/副标间距 8rpx、底部留白 24rpx、分割线与首题间距约 24rpx；实际“留言内容”题目、必填/选填绑定及提交事件保留。

## 验证证据

- 独立运行 `template-sync-menu.test.mjs` 和 `lookbook-presentation.test.mjs`：10 项通过、0 失败。首次默认沙箱有 1 项受 loopback EACCES 限制；经审批仅连接测试新建的随机端口服务和临时 SQLite 后，完整重跑通过。没有连接已有服务或真实微信。
- 核对 `full-tests.log`：全量 157 项，156 通过、0 失败、1 项可选 PostgreSQL 测试跳过。
- 核对官方离线编译记录与当前候选哈希：15 WXML、16 WXSS、24 JS 全部通过。
- 核对 `visual-results.json`：93 个场景、135 张网页映射截图，覆盖 320/390/430 宽度，无水平溢出或运行异常；新建无头浏览器配置及临时服务已关闭。
- 独立实际查看：`cards-menu-320-web-map.png`、`merchant-guest-catalog-320-web-map.png`、`merchant-guest-product-detail-320-web-map.png`、`merchant-guest-questionnaire-390-web-map.png`、`personal-questionnaire-preview-390-web-map.png`、`short-home-390-web-map.png`。未见本轮要求涉及的明显错位、遮挡或重复图片。

这些图片是官方 WCC 节点与 WXSS 的合成数据网页映射，均带“非微信原生”标识，不能替代微信开发者工具或真机验收。毛玻璃与滤色在实际设备上的观感仍待人工查看。复审未操作真实数据库、已有服务、现有浏览器或微信工具，未部署。
