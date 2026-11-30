# Step 4 小程序多场景适配独立代码审查

- 审查角色：独立审查 Agent，未参与本轮正式源码实现；审查期间仅写本目录审查证据。
- 审查日期：北京时间 2026-11-29 至 2026-11-30；含末次 revision 409 定向复审。
- 基准：`5377924f9763c24d02db00a92715a71c493a90c1`；分支：`feat/miniprogram-scenes`，审查工作区当前差异。
- 版本证据：`independent-review-sourcehashes.json` 记录当前 88 份小程序文件 SHA-256。核心 `pages/index/index.js` 为 `083f17acfebb02c99d789423d2ff5f7bb57628272314984dec747b2278400914`；末次 `pages/card/contact.js` 为 `d6dcea036bff15f89dd398a2942a67d40ac52591cd3ade0ffd476e6b754daffc`。
- 适用规则：工作空间与项目 `AGENTS.md`、软件开发 `roles/reviewer.md`、`quality/review-rules.md`；依据主控提供的 Step 4 原始要求及 A–K 验收范围审查。

## 结论

**通过本轮独立代码审查，含末次 revision 409 修正。当前未发现需要阻断交付的未修复问题。** 首轮确认的 1 项 P2 异步隔离问题已由主控修复，独立复审通过。该结论限于源码、隔离测试与已有网页映射证据，不代表微信原生、真机、提审或上线验收通过。

## 审查范围

实际读取小程序差异及调用方，并对照服务端 Schema 和发布契约：逐字段默认/异常兜底，owner 四栏与 guest/预览三栏，标题优先级及空标题保存，列表/详情/编辑/picker 的编号开关，required/optional/off 联系规则，预览权限，实时配置与内容快照边界，refresh/publish/sync 区别，以及跨账号、跨卡片的异步和二维码隔离。上述链路符合要求；未发现配置缓存串用、隐藏编号删除 SKU、guest 读取 owner 实时资料或 preview 创建 lead。

没有服务端、Web 后台、SQL、真实库、AppID、路由或框架变更；未迁移首页原六结构及资料，保留原媒体空态。

## 问题与复审

| 问题 | 影响和优先级 | 文件／复现证据 | 复审条件 | 当前状态 |
| --- | --- | --- | --- | --- |
| 旧媒体下载迟到的权限错误清理新账号工作台 | P2；旧账号请求在切换后返回 401/403，会调用 `handleAccessError` 并退出新账号，违反跨账号隔离要求。该遗漏存在于旧媒体流程，本轮隔离要求下必须处理。 | 首轮 `pages/index/index.js:629`、`:653`、`:696`。独立复现：旧个人账号启动 `loadLegacyVideoCover(0)`，切到新商户成功后，释放旧 download 的 `statusCode:403`；修复前得到 `workspace:false`、`activeMerchantId:""`。 | 三个媒体入口的成功、错误和 finally 均核对 workspaceEpoch+merchantId+token；旧回调不能清新账号状态或写媒体、错误/busy。 | **已修复并独立复审通过**。当前约 `:617`、`:643`、`:665` 的三个入口满足守卫；`previewImage.fail` 亦检查作用域，进入/退出工作台重置 openingMedia。重放原复现得到 `workspace:true`、`activeMerchantId:"new"`。新增矩阵覆盖三个入口 × 200/401/403，且旧 finally 不清新 busy。 |

末次定向复审仅有 `pages/card/contact.js:252–267` 改动：409 重读投影后，以新 contactEpoch 对应的 refreshedScope 判断核对答案提示，避免 revision 更新导致旧 scope 抑制提示；读取投影失败即返回，避免旧卡错误触发新卡 refresh。新增测试证明新问题与原答案保留、核对提示出现。另独立构造“投影等待期间切换卡片，旧请求失败”，确认新卡 refresh 次数为 0、错误状态不被改写。结论：通过。

## 实际执行与证据

1. 首轮独立执行 `node --test tests/miniprogram/ui-config.test.mjs tests/miniprogram/scene-flows.test.mjs`：**16 通过、0 失败、0 跳过**，见 `independent-review-tests.txt`。使用随机端口临时服务、真实临时 SQLite 与真实 Page/Component 定义的 wx 桥接。末次修正后定向重跑 `ui-config.test.mjs`，**11 通过、0 失败**，见 `independent-review-revision409-tests.txt`。
2. 额外隔离实测通过：后台 required→off、客户端旧模式提交收到 409 后重读配置并关闭问卷，lead=0；认证 preview 编辑与 publish 分享正常；guest 直接调用编辑仍不导航。原 P2 的独立重放及新增三入口×200/401/403矩阵均通过。
3. CRLF 适用的 `git diff --check` 通过；server/admin-web 无差异。`compile-results.json` 中官方 WCC 14 WXML、WCSC 15 WXSS、24 JS 语法检查成功，88 份 sourceHashes 均与当前源码一致。未重复全量测试，`full-tests.txt` 是开发者此前记录。
4. 读取网页映射脚本/结果，抽看 320 宽长文案列表与个人编辑截图，无明显基础布局问题；30 张图报告 0 横向溢出、0 runtime exceptions。证据准确标注为网页映射。

首次在沙箱内重跑 scene-flows 时，系统拒绝连接临时 localhost 随机端口，6 项报 `EACCES`；使用获准的隔离本机连接后同一命令及最终 16 项均通过。这是执行环境限制，未归为产品失败。

## 验证边界

- 没有操作现有浏览器、微信工具、桌面窗口、真实服务或真实数据库；所有额外写入仅位于临时库和本审查证据。
- 没有原生小程序或真机截图，未验证原生组件渲染、触摸手势、真实微信分享/授权表现。网页映射的合成状态与 wx 桥接能够检查配置及业务链路，不能证明微信原生行为。
- 当前结论适用于哈希记录版本。此后若更改配置解析、联系权限、异步作用域或快照同步逻辑，需要针对相应变化复审。
