# 第4步小程序场景化独立测试

**结论：当前授权的隔离测试范围通过，无剩余代码阻断。** 全量 **112项：111通过、0失败、1跳过**；独立补测 **4项全部通过**。微信原生、真机和真实微信转发未执行，本报告不构成上线结论。

- 角色：`mini_scene_test`，未参与此前分析、实现或代码审查；读取适用 AGENTS 与独立测试角色规则后执行。
- 日期：2026-11-30，北京时间；项目根 `D:\AI-Workspace\Projects\服装平台`；分支 `feat/miniprogram-scenes`，Git基线 `5377924f9763c24d02db00a92715a71c493a90c1`，受测对象为当前未提交源码。
- 环境：Windows / PowerShell 7.6.9 / Node v24.19.0；真实HTTP仅临时SQLite、随机本地端口和合成身份；Page/Component桥接调用实际源码。布局使用当前官方WCC节点、WXSS及全新临时profile无头Chromium。
- 最终88份小程序文件SHA-256与重新编译记录、独立复审清单逐项一致；`src/server` / `src/admin-web` 相对基线无差异。见 [最终版本与清理核验](independent-test-verification.json)。

## 实跑与证据

在项目根执行（`node`均为 `D:\install\node.js\node.exe`）：

```powershell
$sceneTests = @(rg --files tests -g '*.test.mjs')
& 'D:\install\node.js\node.exe' --test @sceneTests
& 'D:\install\node.js\node.exe' tests/evidence/miniprogram-scenes-20261129/compile.mjs
& 'D:\install\node.js\node.exe' tests/evidence/miniprogram-scenes-20261129/visual-check.mjs
& 'D:\install\node.js\node.exe' --test tests/evidence/miniprogram-scenes-20261129/independent-test-extra.mjs tests/evidence/miniprogram-scenes-20261129/independent-test-409-repro.mjs
```

| 检查 | 最终实测 | 证据 |
| --- | --- | --- |
| 全量回归 | 112项，111通过、0失败、1可选PostgreSQL/PGlite跳过；含后台真实DOM 69项检查 | [独立完整日志](independent-test-full.txt)，以末尾 `Final full-suite rerun` 的112项为准 |
| 官方离线编译 | 14 WXML、15 WXSS编译通过；24 JS语法通过 | [编译日志](independent-test-compile-final.txt)、[含88文件hash的编译记录](compile-results.json) |
| 网页映射布局 | 320/390宽、30张截图；0横向溢出、0缺图、0运行异常 | [布局日志](independent-test-visual-final.txt)、[详细观测](visual-results.json) |
| 独立补证 | off使用者管理、required预览、五类展示字段、409恢复共4项通过 | [补测脚本](independent-test-extra.mjs)、[409脚本](independent-test-409-repro.mjs)、完整日志末尾4项 |

已实际打开并目视检查最终截图：个人编辑320、个人联系320、商贸列表390、长文案列表320、模板320、使用者预览390、访客联系320。未见按钮越界、遮挡主要操作或错误入口；长导航省略、长标题换行符合当前布局。截图仅为**网页映射，非微信原生**。

## A–K覆盖

| 验收 | 步骤与预期 | 实测 |
| --- | --- | --- |
| A 旧无配置 | 将临时旧账号ui_config置NULL，打开工作台 | merchant默认、四tab；缺失/无效字段与后端Schema逐字段一致 |
| B 新merchant | 新建合成商贸账号并进入 | 商贸标题、编号和required默认生效 |
| C personal | 新建合成个人账号，打开工作台及公开卡 | 首页/作品集、隐藏编号、personal联系卡和off默认生效；owner四tab，guest/preview三tab |
| D 自定义文案 | 改导航/默认模块标题，编辑并保存带显式标题和空串title的资料 | 后端有效配置优先；非空section.title优先；空串回退默认且保存仍保留空串；模板/预览一致 |
| E 编号 | 隐藏后实际编辑保存、按SKU搜索，再启用；渲染列表、详情、编辑、picker、guest | SKU持久化且可搜；编号/标签/placeholder逐处生效；分类、标签和既有筛选回归通过 |
| F 三模式 | required空答/有效提交；optional直接联系及自愿提交；off触发旧入口；使用者编辑旧题并管理预览 | required服务端锁；optional保留草稿；off无访客/预览问卷节点或POST；使用者旧题可存、管理预览和通知入口保留；预览无lead/通知 |
| G 恢复默认 | PATCH uiConfig:null，刷新工作台/预览 | 对应场景默认恢复；显式模块标题保留 |
| H 发布与同步 | 同revision改实时uiConfig，同时修改资料/标题/SKU/联系人，分别refresh、publish、sync | UI配置即时变化且不进fingerprint；旧内容仍是发布快照；refresh不动旧链接，publish生成新版，sync才更新对应active旧链接 |
| I 隔离 | 双账号/双卡；迟到profile、contact、QR、visitor及三媒体入口×200/401/403 | 无配置、token或媒体串入新账号/新卡；迟到错误不登出新账号、不清新busy；无全局/存储配置缓存 |
| J 异常 | 无效配置、网络失败再恢复、账号停用/到期 | 字段兜底、可恢复错误；owner403清理状态；既有public卡继续可读，符合已确认契约 |
| K 权限 | 记录guest请求、渲染入口；仅URL打开preview；有效owner上下文编辑及转发回调 | guest仅调用本卡公开路径、无后台控件；无eventChannel预览失败；ownerpreview编辑和显式publish分享契约保留 |

上述核心链路由 `scene-flows.test.mjs` 的6项临时HTTP集成和 `ui-config.test.mjs` 当前11项共同覆盖；独立补测另外验证实际数据库lead/outbox计数及当前WCC渲染结果。

## 缺陷闭环与边界

独立定点复现：访客打开required问卷并填写后，使用者同步新revision；旧提交收到409。修复前问卷打开、草稿保留、提示为空；无自动重发、lead为0。主控修复并独立复审后，相同HTTP复现显示“名片信息已更新，请确认答案后重新提交。”，仍只有1次contact POST、lead为0。见 [修复前失败](independent-test-409-before.txt) / [修复后通过](independent-test-409-after.txt)。最终再跑全量112项和独立4项均通过。

没有读取或写入真实数据库，没有连接8787、已有浏览器或微信IDE，没有原生自动化或真实通知外发。所有本轮隔离服务已关闭；`mini-scenes-*`临时库目录与 `codex-plain-card-visual-*`临时profile均零残留；仅保留构建与必要证据。未部署、重启真实服务、合并或推送。

可选PostgreSQL因未安装PGlite而未跑；本轮未证明微信原生工具可完全独立隔离，故未连接IDE。原生控件观感、实体手机、键盘/安全区、真实微信转发与正式通知仍待相应环境验收，不将网页映射计作这些项目通过。
