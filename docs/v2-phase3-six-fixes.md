# 阶段3六项实测问题收口

2026-12-12。用户已确认上传和基础图标跑通，本轮仅修复其后提出的六项问题。按软件开发和UI设计的已有代码路径接续；用户明确禁止多代理、git commit和阶段4，已全部遵守。当前分支`chore/cloudbase-pg-foundation`、HEAD仍为`515cc3e`，历史未提交成果保留。

## 修改与根因

| 项目 | 本轮结果 |
| --- | --- |
| 名片预览“模板字段不正确” | `pages/card/index.js`此前把模板GET返回的完整读取DTO再次POST到预览接口，包含id、统计、封面等只读字段。现在经`cleanDraft`只提交`schemaVersion/name/sections/publicGroupSelections/displayLimit`；v2清理同时去掉模块/分组冗余字段，留空上限转null、数字转正整数。编辑页保存沿用同一规范化入口。服务端`storage/domain/cards.mjs`严格字段检查和PG注册契约不放宽，后端/SQL未改 |
| 工厂视频就地播放 | 首页封面触发专用`playfactory`事件，父页只准备当前授权视频资源并回填，组件原地挂载带autoplay/controls/全屏按钮的video。容器改为16:9，播放时移除封面遮罩，不进入独立视频页；其他图片媒体行为保留 |
| 主打轮播 | 移除轮播卡片的点击动作和大图预览绑定，保留滑动及下方“查看详情”按钮 |
| 图标选择 | 删除搜索输入、搜索逻辑、可见中文标签及相关样式，保留20个1.5px Lucide图标、四列网格、选择/取消/确认和屏幕阅读器标签 |
| 筛选新增标签 | 默认收起表单，标签胶囊末尾的“+ 添加”才展开输入/确认/取消；成功提交或取消收起，失败保留输入与错误，改名按需展开；状态区增加留白与分隔，已有标签/状态筛选及CRUD保留 |
| 最多展示条数 | 改为与名称相同class、固定标签列、等宽等高的圆角边框数字输入，独立焦点态，占位“请输入（留空为不限）”；去掉下划线、条字后缀及铅笔图标 |

## 实际验证

- 全量小程序回归：**319/319通过**，0失败/取消/跳过。命令：`node --import ./tests/support/offline-network.mjs --test --test-reporter=spec --test-concurrency=2 tests/miniprogram/*.test.mjs`。[最终日志](../tests/evidence/v2-phase3-six-fixes/mini-regression.log)
- 名片模板专项：**12/12通过**，含新建草稿预览、保存、读取已存模板后预览、更新后再预览；真实临时SQLite与PGlite HTTP两条链路分别覆盖0选款、未分组空选、实际选款、null/数字上限及访客三栏。测试还明确验证：原GET完整DTO继续返回400“模板字段不正确”，规范化后的POST成功，未以放宽服务端校验绕过问题。[专项日志](../tests/evidence/v2-phase3-six-fixes/template-preview.log)
- 官方离线校验：**WCC 33、WCSC 35、JS 57、JSON 31**，13页面、304引用、110本地字面资源、388动作分发绑定通过。[当前源码指纹与结果](../tests/evidence/v2-phase3-six-fixes/compile/checks.json)
- 官方WCC树行为断言验证就地video属性及工厂事件、主打无预览动作、纯图标/无搜索、标签表单展开/取消/成功收起和数字输入；均包含在319项中，数量不重复相加。
- 隔离无头映射：**7场景×320/390/430三宽，33张截图**，0布局问题、0脚本异常、0源码漂移；人工查看了空上限输入、图标抽屉、标签收起/展开等截图。两行输入框宽高/左缘/边框/背景相同。[结果](../tests/evidence/v2-phase3-six-fixes/visual/results.json)、[截图索引](../tests/evidence/v2-phase3-six-fixes/visual/index.html)
- 全量回归发现旧上传测试仍把所有带encoding的读取当作base64、或断言无encoding。已仅更新`media-upload.test.mjs`和`scene-harness.mjs`以区分hex/base64，相关21项及最终全量回归均通过；上传产品实现未改。没有删除测试或降低格式、大小、取消和鉴权断言。

## 候选、权限与接续

原`.tmp/v2-phase3/acceptance`已原路径同步，16个本轮源码文件逐字节与候选一致，编译报告中的全部源码SHA复核无漂移。保留隔离API/AppID和原SQLite，后端无需重启。用户在已导入工程直接“编译”后复测即可，无需重导或导数据。

单Agent完成代码自审与测试；没有独立Agent审查。未操作用户桌面、现有浏览器或微信开发者工具；只使用新临时配置无头浏览器访问本机合成映射。原生video播放/控件、相册、键盘与最终微信效果仍待用户实测，网页映射不冒充微信原生。无提交/推送/合并、生产访问/部署/真实通知，阶段4未启动。

六项自检：①范围与授权吻合；②预览/保存严格契约及旧模板回归通过；③工厂/轮播/图标/标签事件已核对；④三宽视觉与等规格输入通过；⑤WCC/WCSC/JS/JSON及319项通过；⑥原验收副本已核对，原生待用户。桌面/WPF/STA检查不适用。

源码范围：`pages/card/{index.js,index.wxml,v2.js}`、`pages/templates/{model-v2.js,v2-editor.js,editor.wxml,editor.wxss}`以及`components/{home-view,business-icon-picker,merchant-catalog}/index.{js,wxml,wxss}`。配套更新五份既有测试与本交付/索引/记忆/里程碑；临时编译与映射脚本位于`.tmp/v2-phase3-six-fixes`。回退应仅撤销本节六项改动，不用旧main覆盖阶段3及已跑通的hex上传补丁。
