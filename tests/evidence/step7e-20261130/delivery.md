# 第7E：首页介绍页画册精修

日期：2026-11-30。本轮按已明确方向进行L1局部精修，只改变共享视图结构和样式，不修改业务逻辑。

## 修改文件与效果

| 文件 | 修改 |
| --- | --- |
| `src/miniprogram/pages/enterprise/company-view.wxml` | 居中章节结构统一两侧短线；子项图片和标题/说明合在同一卡片内；无标题和说明时不生成底栏 |
| `src/miniprogram/pages/enterprise/company-view.wxss` | 32rpx/600/4rpx字距标题、28×1rpx暖灰短线、52rpx顶部留白；暖灰引语卡和4rpx竖饰条；16rpx圆角图文卡，底栏20×24rpx留白，标题500、说明26rpx/1.65；去掉文字遮罩，3:2画框保持 |
| `src/miniprogram/pages/card/index.wxss` | 仅删除预览页两条旧章节间距覆盖，使工作台、访客及整卡预览沿用共享排版 |

此前C的章节左对齐要求由用户本轮明确的居中画册要求取代，其他版式不扩大调整。所有数据字段、模块筛选、ID、事件绑定、轮播参数和访问控制保持；本轮没有JS变更。

## 验证

- [全量测试](full-tests.log)：151项，150通过、0失败、1项可选PostgreSQL/PGlite跳过；未改变任何既有测试断言。
- [官方离线编译](compile-results.json)：15 WXML、16 WXSS通过，24 JS语法检查通过。
- [范围校验](candidate.json)：111份源码仅上述3份变化，108份与本轮开始时工作区字节一致；JS、后端、后台、快照、问卷、接口和数据结构不变。原字节备份位于`.tmp/step7e-20261130/baseline/`，不使用HEAD差异混入以前的修改。
- [视觉检查](visual-results.json)：320/390/430宽度，14种状态×3宽度=42组场景，每组首页及模块区各一张，共84张网页映射截图。0横向溢出、缺图或JS异常；量测标题字号/居中/字距/两侧短线/52rpx留白、引语样式、底栏在图片下方、空底栏省略和3:2保持。
- 覆盖商贸/个人、工作台/访客/预览、短句/长段/空简介、无图、仅标题/仅说明/仅图片、长标题、横向多卡和多图轮播。图片-only边界直接构造共享模板状态，不改变现有业务对条目名称的过滤规则。
- 本轮为明确、可回退的WXML/WXSS局部改动，按L1由同一Agent实施与自检，不声称进行了新的独立全面审查。代表画面已人工查看。

截图示例：[商贸首页](merchant-home-390-web-map.png)、[商贸模块](merchant-home-390-modules-web-map.png)、[访客模块](guest-home-390-modules-web-map.png)、[无图](no-media-320-modules-web-map.png)、[多卡](multi-cards-390-modules-web-map.png)、[长标题](long-captions-320-modules-web-map.png)。这些是官方WCC节点/WXSS的网页映射、合成资料及新临时无头浏览器截图，**不是微信原生或真机截图**。原生字体、设备安全区和触摸仍待用户实看。

## 预览副本

两个既有第7A隔离副本分别只同步这3份文件，合计6份。同步前确认匹配本轮基线、无额外修改冲突，并备份至`.tmp/step7e-preview-backup-20261130-2c3ad6ab/`。API仍为各自18877/18878，AppID、全部JS、私有目录和服务保持。

[同步哈希](preview-refresh-results.json)与[副本离线编译](preview-compile-results.json)已保存；两副本均15 WXML/16 WXSS/24 JS通过。用户在微信工具点击“编译”（Ctrl+R）后查看新版，不需重启后台。

测试仅新临时数据库、随机端口或合成状态；未操作真实库、已有浏览器或微信实例，未重启服务、推送或部署。本轮完成后停止。
