# 第5B开发者交接

输入与范围见 task-brief.md；独立A/B与裁决见各报告和 decision.md。正式源码唯一写者为主控，基线 baseline.json，当前候选完整源码哈希 candidate.json。保留此前所有未提交成果。只改8份相关源码，Web、AppID、工作台账号政策及真实环境均未动。

- local-cards：完整公开 sceneType/uiConfig 进入原 publication JSON；读取直接使用存值。canonical对象键排序、数组顺序保留，新键 v2:SHA256，旧键保留并同模板回认，稳定优先原active链接。
- 启动兼容：原私有修订回填之后，一事务补齐旧快照配置；合法已有叶值优先、缺项取迁移时有效配置；不重建正文、不换ID/链接、不重算旧键；完整快照重复启动不写。无可靠历史时不声称还原原配置。
- merchant-store：配置回填失败时关闭数据库并拒绝返回半初始化store；测试注入第二行失败，整个cfg批次回滚，可移除故障后重试。
- leads/routes：GET contact/QR接受可选v并在读私有信息前验有效revision；POST先验提交revision。无v旧调用仍兼容，联系JSON保持原revision/questions/contact，grant仍按card+revision。
- mini card：联系GET和QR带版本；响应版次不同或409时，同卡公开projection换版后至多重读一次；清旧解锁/QR/待提交键，丢迟到响应。保留同题兼容草稿、过滤删题/选项/变类型，提示确认，无自动POST。连续sync显示可重试错误。
- 同版guest刷新保留配置与浏览状态；owner预览仍实时。新发布、refresh、sync三操作不合并。
- 产品/作品单项优先当前name，owner无可靠sceneType时空名用“内容详情”；guest有sceneType时空名可用“作品详情”。整卡仍模板名优先，仅缺省文案为“预览名片”。布局/CSS未改。

新回归共28个计数用例，覆盖A–P、legacy键序碰撞与事务回滚/损坏形状拒绝、连续换版和迟到POST/媒体。旧实时配置契约按本次用户明确授权替换为更严格的冻结+显式sync+旧grant失效断言；不删除原测试，其他身份/权限/幂等/媒体覆盖保留。开发者红灯、过程失败与修复日志均保留；最终全量见 full-developer-final.log：140项139通过0失败1可选PG跳过，旧full-developer.log只是过程候选。官方离线WCC 14 WXML、WCSC 15 WXSS、24 JS语法检查通过（compile-results.json）。

请独立复审者实查当前差异与测试，而非沿用本报告结论。真实微信登录/转发、原生/真机、真实通知及可选PG未在本轮验证。历史RL-02网络/正式运行入口、RL-05分享失败fallback未改。
