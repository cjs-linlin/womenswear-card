# 第7步B · 小程序UI精修与新增分类

日期：2026-11-30。基于 `feat/miniprogram-scenes` 当前工作区实施，保留第4步和第5B尚未提交的成果。

## 实际效果

| 项目 | 本轮结果 |
| --- | --- |
| 1. 字体与版式 | 指定无衬线字体栈，标题600字重，主/次/提示灰阶；首页模块标题左对齐，细线分区，英文副标保留字距 |
| 2. 登录与开通 | 调整图标、名称和操作间距；弹窗标题“绑定开通码”，短说明放标题下，移除重复的粗体字段标签 |
| 3. 图片比例 | 首页轮播/模块图库、编辑图片预览和裁切器统一4:3、aspectFill；编辑改两列，超出两行可滚动；整卡预览去掉旧的窄图高度覆盖 |
| 4. 重复标题 | 新增/编辑内容页保留导航标题，移除正文重复H1；介绍模块子页去掉重复的模块名称行 |
| 5. 新增分类 | 选择主分类面板提供“+ 新增分类”，40字上限、去空格、空值/重名校验；创建后更新本页分类列表并选中，通知上页刷新；保留内容草稿、SKU、图片和标签 |
| 6. 留言通知 | 浅灰背景、白卡分区、单句用途；获取地址与字段标题同排；移除卡内取消，保存绑定固定在底部安全区；原通知业务不变 |
| 7. 模板编辑 | 只展示已启用且已维护的模块；统一白卡行头、复选框和展开操作，去掉简介行大图；展开项双列缩略图，全选/取消全选和数量上限保留 |

分类创建只调用原 `POST /api/merchants/:id/catalog/categories`，请求 `{name}`，使用返回 `{id,name}` 即时更新选项。服务端409时读取原分类列表刷新，保留输入及错误；点已有分类恢复“确定”。重复点击防护、失败重试、401/403及卸载后迟到响应已覆盖。

模板过滤仅作用于显示行，不从 `draft.sections` 删除隐藏模块；恢复启用后原选择与限额仍在，显式自定义标题继续沿用原优先级。

## 源码文件清单

以下15份是**相对本轮开始时工作区**的变化，不能用从HEAD的整个差异代替本轮清单。

| 文件 | 改动 |
| --- | --- |
| `src/miniprogram/app.wxss` | 字体、字号、字重和中性色Token |
| `src/miniprogram/pages/enterprise/company-view.wxml` | 多图轮播比例标识 |
| `src/miniprogram/pages/enterprise/company-view.wxss` | 左对齐标题、4:3图库、无图内容 |
| `src/miniprogram/pages/index/index.wxml` | 登录开通弹窗、编辑媒体网格、去重复模块标题 |
| `src/miniprogram/pages/index/index.wxss` | 登录间距、弹层、图片网格、通知编辑灰底 |
| `src/miniprogram/pages/index/index.js` | 本文件仅将手动裁切比例调整为4:3 |
| `src/miniprogram/pages/card/index.wxss` | 去掉整卡预览旧窄图覆盖 |
| `src/miniprogram/pages/catalog/product.wxml` | 去重复H1、分类创建表单和状态 |
| `src/miniprogram/pages/catalog/product.wxss` | 分类弹窗标题、创建输入与错误布局 |
| `src/miniprogram/pages/catalog/product.js` | 既有分类API交互及校验/异步守卫 |
| `src/miniprogram/components/merchant-notification/index.wxml` | 用途、帮助对齐、底部保存 |
| `src/miniprogram/components/merchant-notification/index.wxss` | 灰底白卡与固定安全区操作栏 |
| `src/miniprogram/pages/templates/editor.wxml` | 行头、展开工具区与双列缩略图 |
| `src/miniprogram/pages/templates/editor.wxss` | 白卡、间距、统一行高和网格 |
| `src/miniprogram/pages/templates/editor.js` | 仅视图过滤未启用/空模块，调整缩略图载入 |

新增测试：`tests/miniprogram/ui-polish.test.mjs`，7项行为用例。未删除或放宽任何既有测试断言。

同步文档：`docs/UI设计.md`、`docs/quality-review.md`、`docs/项目记忆.md`、`docs/里程碑.md`。本目录保留基线、编译/截图脚本、结果、日志及独立复审。

## 验证

- [最终全量测试](full-tests-final.log)：147项，146通过、0失败、1项可选PostgreSQL/PGlite跳过。包含全部服务端、小程序和Web后台测试。
- [官方离线编译](compile-results.json)：14 WXML、15 WXSS通过，24 JS语法检查通过。不连接微信开发者工具。
- [布局结果](visual-results.json)：320/390宽度、22场景，共44张截图；无横向溢出、缺图或JS异常。量测首页/模块/上传框4:3、固定底栏、模板两列底部操作及三/四导航。另人工查看登录、开通、首页、编辑、分类、通知、模板和访客预览的代表截图。
- [新增行为测试](../../miniprogram/ui-polish.test.mjs)：分类正常创建/校验/并发冲突/失败/忙碌/权限/卸载，实际新增和编辑页面对接临时HTTP后端，账号隔离与草稿保留；模板过滤、隐藏选择保留及重新启用。
- [范围校验](candidate.json)：109份源码中15份小程序文件变化，94份不变；后端、Web后台、ui-config、快照/版本指纹、问卷与联系校验及API文件与本轮基线字节一致。候选指纹 `0a4c66bd6eed974140e3e8972cb769bc14b5be83dcf7276d2ff891ee18943eb6`。
- [独立复审](independent-review.md)：未发现本轮P1/P2；独立复跑5文件23项通过，另以纯mock核对5个竞态/裁切分支。上述23项属于全量用例的独立复跑，不叠加到147项总数。

复跑（项目根目录PowerShell）：

```powershell
$step7bTests = @(rg --files tests -g '*.test.mjs')
& 'D:\install\node.js\node.exe' --test @step7bTests
& 'D:\install\node.js\node.exe' tests/evidence/step7b-20261130/compile.mjs
& 'D:\install\node.js\node.exe' tests/evidence/step7b-20261130/visual-check.mjs
& 'D:\install\node.js\node.exe' tests/evidence/step7b-20261130/check-scope.mjs
```

测试临时库与随机端口运行后关闭并清理。未触碰真实数据库、现有服务、现有浏览器或微信实例，没有部署或自动发通知。

## 截图范围与下一次人工预览

这些是**当前官方WCC节点/WXSS的网页映射截图**，使用合成资料和全新临时无头浏览器配置，不能代替微信原生或真机截图。项目规则禁止操控已有浏览器/微信，因此未使用ego-browser现有实例，沿用项目隔离截图工具；映射单独处理组件CSS隔离、swiper next-margin及滚动条占宽，未据此改写业务逻辑。

- [登录](login-390-web-map.png)、[绑定开通码](activation-390-web-map.png)
- [商贸首页](merchant-intro-390-web-map.png)、[个人首页](personal-intro-390-web-map.png)、[模块编辑](services-editor-390-web-map.png)
- [新增分类](product-category-add-390-web-map.png)、[重名提示](product-category-error-390-web-map.png)
- [通知绑定](notification-bind-390-web-map.png)、[帮助展开](notification-help-390-web-map.png)
- [模板折叠](collapsed-template-390-web-map.png)、[模板展开](template-390-web-map.png)、[整卡预览](preview-390-web-map.png)

原生字体、软键盘弹出、底部安全区和真实媒体主体构图仍需微信内人工确认。已打开的第7A隔离副本是独立源码副本，本轮没有自动覆盖或重开它；现有18877/18878服务保持原状。下次预览应仅刷新/新建隔离前端副本并保留它的测试API/AppID，不要把正式API配置覆盖过去；步骤沿用[本地真实验收指南](../step5a-20261130/本地真实验收指南.md)。本轮到此停止，不启动下一阶段。

### 后续：用户看不到新增分类入口

用户提供的截图仍有正文重复“新增内容”标题，分类弹窗也没有新增按钮。核对商贸、个人两个第7A副本，各15份前端文件均为本轮开始前旧版；没有独立改动冲突。

已将通过验收的15份小程序前端文件分别同步到两个副本（合计30份），同步前备份至 `.tmp/step7b-preview-backup-20261130-8f4130a6/`。两副本API仍各指向18877/18878，项目配置/AppID、原源码、后台和服务端保持字节一致；不读取数据库、不重启服务、不连接或操控微信工具。

两个更新后的副本分别运行官方14 WXML/15 WXSS离线编译、24 JS语法检查。结果见[副本编译记录](preview-compile-results.json)，文件前后哈希与备份位置见[同步记录](preview-refresh-results.json)。此次只是把已验收前端更新到预览副本，没有新业务源码改动，无需重跑整轮业务测试。

在当前微信开发者工具手动点击“编译”（Ctrl+R），再进入“新增/编辑内容 → 主分类”，右上角应显示“+ 新增分类”。此处仍需用户实际界面确认，不以离线编译冒充原生画面验证。
