# 前端实施与自检

范围：仅 `src/mobile-web/**` 与本目录 `frontend-*`；未改小程序、正式副本、服务端、数据库、生产服务，未提交。

- 三主Tab新增Eye预览胶囊，和更多按钮同为36px。独立全屏只读层固定提示/关闭；一个纵向滚动区，横滑仅图片/品类/主打内容。款式上架数据100项/页完整拉取，分类筛选，双列卡片，多图详情及返回恢复。首页按最新读取的已保存moduleOrder/显隐呈现六模块；联系呈现品牌及联系数据，拨号/复制仅预览样式和轻提示。
- 私有媒体仅同源 `/api/mobile/media/:id` Cookie URL。独立MobileApi实例关闭时abort/reset，序列与账号对象双重检查，不发布/同步/写入/存储Token。品牌门面编辑去掉开关并锁定常显，读取、编辑、保存与冲突核对兼容历史false，其他五模块保留开关。服务端canonical由主Agent集成。
- 新增静态文件：`/m/visitor-preview.js`、`/m/visitor-preview.css`、`/m/assets/lock.svg`。锁图复用项目既有正版Lucide资产；copy/chevron-left复用既有admin资产。公共SHELL版本v4，新增文件和依赖显式入白名单，API与私有图片不入缓存。

验证：JS语法检查通过。`frontend-preview.test.mjs` 4/4：205项分页、缺页/重复保护、顺序与hero兼容、A/B与跨账号迟到隔离。`frontend-browser.mjs` 使用独立fixture回环HTTP与全新隐藏Chromium配置，320/390/430三预览、105项跨页/52项分类、双图轮播/返回/关闭、最新保存顺序和显隐、锁状态、关闭后迟到、PWA缓存检查通过；零写请求，零JS异常，16截图。见 `frontend-visual/results.json`。测试服务首次缺少既有media-policy映射导致页面模块未加载，补齐fixture映射后复验通过。浏览器首次sandbox无法启动，提权仍由offline-network预加载禁止非回环网络。未连接现有用户浏览器，未做真机/生产验收。

截图已实际查看三种主要预览、详情、横滑模块及锁状态。修正了预览操作轻提示关闭后残留的问题。六项自检：

1. 主题：沿小程序现有冷灰白/深灰卡，系统字体和Lucide一致。
2. 文案：顶部仅访客视角预览与关闭，无发布/同步/冗余说明。
3. 对齐：胶囊36px等高；320/390/430宽无横溢出。
4. 滚动：每个全屏预览一个纵滚容器；品类/轮播局部横滑。
5. 层级：主区inert、Esc/焦点约束/关闭恢复，前景70层不串编辑。
6. 交互：分类/详情/轮播/返回/重试/关闭有真实浏览器覆盖，拨号复制保留只读预览。

集成提示：现有 `tests/evidence/mobile-merchant-h5/frontend-navigation.test.mjs` 采用VM剥离import执行app.js，需为新导入的VisitorPreview补无行为stub；主Agent已收到。真实API/SQLite/PG整体验证由集成任务继续。
