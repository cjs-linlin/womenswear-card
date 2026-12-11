# 阶段 3 设计校准：独立测试记录

本轮覆盖《小程序.pen》对应画板的布局校准、上传失败提示、业务图标抽屉、空态、二级导航及表单对齐。仍处于阶段 3。测试只使用本地源码、合成资料及全新临时配置的无头浏览器；没有操作微信开发者工具、用户浏览器、生产环境或 Git 写操作。

## 最终结果

2026-12-11 23:09（北京时间）完成最终快照验证。官方离线编译、6 项新增行为回归和 200 张网页映射截图全部通过，源文件在视觉运行期间没有发生漂移。

| 验证 | 实测结果 | 证据 |
| --- | --- | --- |
| WCC | 33 个 WXML，退出码 0 | [compile/checks.json](../tests/evidence/v2-phase3-calibration/compile/checks.json) |
| WCSC | 35 个 WXSS，退出码 0 | 同上 |
| JavaScript | 57 个文件，语法全部通过 | 同上 |
| JSON / 页面 / 引用 | 31 个 JSON、13 个页面、304 项引用全部通过 | 同上 |
| 实际交互绑定 | 389 项，无缺失方法；旧访客模板不可达编辑分支另以 WCC 实树证明 | 同上 |
| 新增行为测试 | 6 / 6 通过，0 失败、跳过、待办 | [calibration-unit.tap](../tests/evidence/v2-phase3-calibration/compile/calibration-unit.tap) |
| 网页映射 | 46 个场景 × 320 / 390 / 420 / 430px；另 12 张首页滚动截图和 4 张图标抽屉底部截图，共 200 张 | [visual/results.json](../tests/evidence/v2-phase3-calibration/visual/results.json)、[索引](../tests/evidence/v2-phase3-calibration/visual/index.html) |
| 运行错误 / 几何异常 / 源漂移 | 0 / 0 / 0 | 同上 |

编译快照记录 156 个小程序 JS / JSON / WXML / WXSS 文件的 SHA-256。`sourceDigests` 整体摘要为 `958afdb5b363924a2d1921655d9c0dedc4dbfe8384884328d71f20f166987938`。最终编译时间 `2026-12-11T15:07:50.580Z`，视觉时间 `2026-12-11T15:09:03.494Z`。

## 设计基线与几何检查

读取 root 本轮通过 Pencil API 重新取得的 [12 个画板节点树](../tests/evidence/v2-phase3-calibration/pen-nodes.json)，提取 [pen-geometry.json](../tests/evidence/v2-phase3-calibration/pen-geometry.json)。以 420px 画板为基准，在其他宽度按比例测量，允许像素舍入误差 1.2px。

生产品类采用用户本轮指定的左右对称双列；09-B 采用用户指定的四列图标加中文名。这两项以本轮明确要求优先于旧节点的横滑品类、五列纯图标形态。工厂节点未指定 `textAlign`，依照本轮原始节点和导出画面采用默认左对齐。

| 部位 | 核对参数与结果 |
| --- | --- |
| 首页通用双语标题 | 外框 380 × 64、左右 20；中文 24px / 35px；英文距中文顶部 46px、10px / 15px、字距 1.5px；居中垂直排列 |
| 生产品类 | 双列等宽、左右 20px、列间 12px，两列同顶，无贴边或横溢 |
| 主打款式 | 主图左 54px，312 × 416；两侧邻图高 388px、间隙 12px，中央卡片对齐 |
| 工厂实力 | 420 × 315；遮罩 `#18181B99`；播放图标 36px、x192 / y119；标题 x26 / y225、简述 x26 / y269；白字、左对齐、无旧版字距污染 |
| 合作须知 | 标题 y42 / 20px，英文 y79；项名 x26 / 宽104，内容 x144 / 宽250、右对齐；标准单行条目步长约58px |
| 二级导航 | 08-A～F、04-A、05-A～C、06-A 及裁剪页；标题与返回图标按运行时胶囊中心对齐；额外检查状态栏20px、胶囊间距8px的组合 |
| 08-F 输入框 | 同顶、同高、上下内边距一致；长内容值保持完整，没有在存储值中截断 |
| 08-E 提示与计数 | 队列上传失败只显示一次；媒体计数、字符计数保留屏内边距；无横向溢出 |
| 09-B | 20 项 Lucide 图标与中文名、四列、选中框；空搜索使用 ui-empty；最后一排可以滚动进入可视区且不被底栏遮挡 |
| 空态 | 名片、商家展示、访客画册及图标搜索均使用 ui-empty，无棕黄色旧插画 |

本轮保留原生微信 v2 `button` 的 184px 宽度、自动居中与内边距作为对抗性样式注入；同时复核独立组件没有 `app.wxss` 时的样式、正文无衬线、显式品牌衬线、开关88 × 48rpx及唯一黑色主按钮，全部通过。

## 新增行为回归

测试执行真实 Page / Component 方法和官方 WCC 生成的节点树，没有以手写页面替代业务模板。

1. 使用三组状态栏、胶囊间距及屏宽验证导航中心计算。
2. 业务图标抽屉渲染 20 项图标和中文名；选择只改草稿，确认才发事件；取消后重新打开恢复原值；搜索按真实标签过滤，空搜索渲染 ui-empty。
3. 商家图标确认按稳定条目 ID 更新，重排后仍命中原条目；取消、页面卸载后的回调不修改内容。
4. 真实媒体队列收到 HTTP 415 时，工厂画板只显示一条上传失败；已有的资料版本冲突错误独立保留。
5. 真实队列在创建任务前遇到照片权限拒绝或裁剪页打开失败，页面各显示一次；主动取消保持静默；资料版本冲突优先显示。
6. 全部 WXML 不再挂载旧 3D 名片、公司空态插画，名片列表使用 ui-empty，登录品牌素材保留。

## 运行方式与验收候选

```powershell
node --import ./tests/support/offline-network.mjs --test tests/miniprogram/calibration-ui.test.mjs
node --import ./tests/support/offline-network.mjs tests/evidence/v2-phase3-calibration/visual-check.mjs
```

视觉脚本会先运行 `scripts/check-mini-calibration.mjs`，构建输出到 `.tmp/v2-phase3-calibration/build`，只将当前源码更新到原隔离候选 `.tmp/v2-phase3/acceptance`。候选 API 仍为 `http://127.0.0.1:18983`，保留根配置的 AppID，不修改正式源码中的 API 地址。旧阶段 3 和全局样式修复证据目录保持原样。

新增测试交付文件：

- `scripts/check-mini-calibration.mjs`
- `tests/miniprogram/calibration-ui.test.mjs`
- `tests/evidence/v2-phase3-calibration/visual-check.mjs`
- `tests/evidence/v2-phase3-calibration/pen-geometry.json`
- `tests/evidence/v2-phase3-calibration/compile/**`
- `tests/evidence/v2-phase3-calibration/visual/**`
- 本文。

## 验证边界与人工检查

截图来自官方 WCC 实树与源码 WXSS 的网页映射，使用合成图片、合成账号资料以及本地 Lucide / 字体。Swiper 邻卡采用实际 WCC 子树和 `previous-margin` / `next-margin` 参数建模。截图可核对布局、计算样式、滚动与边界，不代表微信原生截图、真实设备字体、原生 Swiper 动画、相册权限或系统 Canvas 编码已实测。PNG / JPG 字节、压缩与上传协议由本轮媒体专项回归另行记录。

人工继续使用原来导入的 `.tmp/v2-phase3/acceptance`，点击重新编译即可，无需另导数据。重点检查：

1. 01 与 06-P 的上下双语标题、双列品类、轮播左右露出、工厂封面文案和合作须知；滚动后底栏与内容不重叠。
2. 08-B 点击业务图标，查看四列图标和中文、选中框，搜索后取消与确认分别生效，并能滚到最后一排。
3. 08-E 分别从 PNG 和 JPG 开始裁剪上传；成功后检查缩略图。取消选择保持静默，拒绝权限及上传失败仅显示一条提示，右侧计数完整。
4. 08-F 的项名与内容输入文字垂直一致，长内容可编辑且再次读取不丢失。
5. 二级页和裁剪页返回图标可点击，与标题及右侧微信胶囊垂直对齐；一级页没有返回箭头。
6. 名片及其他空态使用灰色线框图标和浅灰文字，正文采用系统无衬线字体。

本报告不包含原生界面或真机验收通过的结论。
