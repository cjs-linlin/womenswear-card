# 第7C、7D UI细节精修

2026-11-30。用户追加第7D时第7C尚在执行，因此两步连续实施、统一验证。按既有UI设计/软件开发L2流程执行；未修改API、快照、指纹、问卷或真实数据。

## C：画册排版与裁剪

- 首页简介、主营业务、系列/项目/资料图库、上传预览与手动裁切统一3:2。默认裁切和正常入口共用 `INTRO_MEDIA_RATIO`；裁切页按收到比例创建框，输出1536×1024。共享首页模块标题保持左对齐，整卡预览/访客复用同一图库样式。
- 主分类弹窗头部显式满宽，标题和新增动作与列表外缘对齐。
- 工作台编辑动作移至封面右上角，`catchtap`阻止跳进详情。访客不渲染编辑浮标，原感兴趣操作保留在封面上。
- 工作台与访客列表共用信息模板：29rpx/500名称、22rpx编号或分类，最多2个暖灰标签；数据中的全部标签及SKU仍保留，搜索/筛选不变。
- owner内容详情、当前草稿和访客/模板预览的单品详情共用Lookbook信息区：40rpx/600名称、编号/分类/标签胶囊，说明细线/弱标题与28rpx/1.75正文。空编号/未分类不在属性行占位，复制编号及原返回/分享操作保留。

原文件未批量重写；历史已裁剪图像的内容不能靠改容器恢复，可沿原铅笔入口使用保留原图重新选择区域。未重建媒体或迁移数据。

## D：两处“全部”的真实作用

| 位置 | 源码真实含义 | 实际处理 |
| --- | --- | --- |
| 选择分类内容右上角 | `picker.openLimit()` → `limitForm`/`submitLimit`，控制分类最多展示N项；null表示全部，不是“全部/已选”筛选 | 保留原处理器及limit值，改无边框暖灰胶囊与轻箭头。全部X/已选X仍是原筛选，全选动作和计数同排居中，分割线贯穿 |
| 介绍模块展开区 | `editor.openLimit()`，控制该模块已选子项的展示上限，同样是null/N，不是all/custom数据模式 | 移除每卡“全部 v”下拉外观，改无下划线的“展示数量”文字入口；已存上限用弱说明可见。勾选决定itemIds，数量上限仍独立保留，避免把limit从选择数强行重算 |

介绍子项改紧凑文字勾选胶囊，并停止读取不再显示的封面。展示分栏的分类选择页仍保留图片。模板数据仍为原sections/itemIds/limit/categories，保存、预览及两种同步规则未改变。

## 修改文件

相对本轮开始的工作区，共19份既有小程序文件修改、2份新增；此前未提交成果保留。`baseline.json`与`.tmp/step7c-20261130/baseline/`保存开始时哈希及小程序原字节，未用HEAD差异冒充本轮差异。

| 文件 | 内容 |
| --- | --- |
| `src/miniprogram/lib/showcase-view.wxml`（新增） | 列表/详情共享信息结构 |
| `src/miniprogram/lib/showcase-view.wxss`（新增） | 画册文字、属性和标签样式 |
| `src/miniprogram/lib/image-crop.js` | 3:2裁切默认值与统一常量 |
| `src/miniprogram/pages/index/index.js` | 正常裁切入口使用统一比例 |
| `src/miniprogram/pages/index/index.wxss` | 编辑媒体3:2网格 |
| `src/miniprogram/pages/enterprise/company-view.wxss` | 首页各共享画框3:2 |
| `src/miniprogram/pages/media/crop.js` | 精确3:2导出像素尺寸 |
| `src/miniprogram/pages/media/crop.wxss` | 离屏canvas尺寸配合 |
| `src/miniprogram/components/merchant-catalog/index.js` | 分类与标签分别映射到展示字段 |
| `src/miniprogram/components/merchant-catalog/index.wxml` | 编辑浮标、简洁卡片信息 |
| `src/miniprogram/components/merchant-catalog/index.wxss` | 封面浮标与列表样式 |
| `src/miniprogram/pages/catalog/product.js` | 预览标签名称派生，不改草稿保存字段 |
| `src/miniprogram/pages/catalog/product.wxml` | Lookbook预览及分类头部 |
| `src/miniprogram/pages/catalog/product.wxss` | 信息区留白与分类两端对齐 |
| `src/miniprogram/pages/card/index.wxml` | 访客列表/详情共享信息区，无编辑浮标 |
| `src/miniprogram/pages/card/index.wxss` | 访客图文留白及感兴趣位置 |
| `src/miniprogram/pages/templates/editor.js` | 介绍文字项停止读取封面，保留选择和limit |
| `src/miniprogram/pages/templates/editor.wxml` | 介绍文字勾选与数量文字入口 |
| `src/miniprogram/pages/templates/editor.wxss` | 紧凑胶囊，无下划线 |
| `src/miniprogram/pages/templates/picker.wxml` | 原数量上限入口及同排计数/全选 |
| `src/miniprogram/pages/templates/picker.wxss` | 数量暖灰胶囊、同行对齐与完整分割线 |

新增回归：`tests/miniprogram/lookbook-presentation.test.mjs`，4项。既有测试断言未删除或放宽。

## 验证

- [最终全量测试](full-tests-final.log)：151项，150通过、0失败、1项可选PostgreSQL/PGlite跳过；包含所有服务端、小程序与后台用例。
- [官方离线编译](compile-results.json)：15 WXML、16 WXSS、24 JS通过。新增共享模板/样式使各数量比上一轮增加1。
- [布局检查](visual-results.json)：320/390宽、28场景共56张网页映射截图，0横向溢出、缺图和JS异常；量测3:2、分类头部边缘、计数/全选中心线、数量胶囊边框、两标签上限、纯文字模块及访客无编辑浮标。
- 新增4项运行验证：默认裁切框和输出3:2、原图标识保留；分类/标签分开而不截断原数据；预览保留最新草稿；模块limit在全选/取消/预览/保存中透传、分类picker的选择数与展示数仍独立。
- [范围校验](scope-results.json)：后端、后台与原快照/指纹/问卷/接口文件不变；`card/index.js`、`card/contact.js`、`ui-config.js`、`api.js`、`templates/model.js`及`picker.js`保持本轮基线。
- [独立复审](independent-review.md)：通过，无P1/P2阻断；独立8组检查及6项回归通过，含内存库模板预览/保存/发布/同步、三档数量上限、事件通道及裁切入口/导出参数。上述6项是全量用例的独立复跑，不追加到151总数。

代表画面：[商贸列表](merchant-catalog-390-web-map.png)、[访客作品列表](guest-catalog-390-web-map.png)、[owner详情](merchant-product-detail-390-web-map.png)、[访客详情](merchant-guest-product-detail-390-web-map.png)、[介绍文字勾选](template-390-web-map.png)、[分类内容选择](picker-all-390-web-map.png)、[数量上限](picker-limited-390-web-map.png)、[裁切框](crop-portrait-390-web-map.png)。均为官方WCC节点/WXSS网页映射，使用合成资料和全新临时无头浏览器；不冒充微信原生或真机。

## 隔离副本与边界

两个既有第7A前端副本已经同步本轮21份文件，各自测试地址18877/18878与AppID保持，原前端备份在`.tmp/step7cd-preview-backup-20261130-aab9e37f/`。同步前确认无冲突，后台、服务端和私有目录未改；没有打开数据库、重启服务或操作微信实例。

同步哈希见[记录](preview-refresh-results.json)。两个更新后的副本分别通过15 WXML/16 WXSS/24 JS离线编译，见[副本编译](preview-compile-results.json)。在现有微信工具手动点击“编译”（Ctrl+R）可查看；不需重启后台。

微信原生字体、软键盘和设备安全区仍待用户实看；本轮无真实扫码/转发/通知验收，不部署或进入下一阶段。开发采用UI设计L2/软件开发L2；ego-browser现有实例受项目“勿操控现有浏览器”边界约束，视觉验证沿用项目全新临时无头配置。
