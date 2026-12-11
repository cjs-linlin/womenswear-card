# 阶段3全站样式修复：独立测试

2026-12-11。本轮独立测试按用户最新四项要求执行：普通交互使用 view、原生 button 仅保留分享；常规 UI 使用系统无衬线字体；二级返回和输入居中可用；首页上传网格左对齐。最新用户指令优先于旧阶段1正文衬线约定。

测试角色未修改业务实现、既有测试或生产配置。只新增专项测试、编译/网页映射检查器和本记录；没有操作桌面、微信工具、已有浏览器、生产、真实微信/企微或 Git。

## 最终结果

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| 官方 WCC / WCSC | 32 WXML、34 WXSS，全部退出码0 | [checks.json](../tests/evidence/v2-phase3-style-fix/compile/checks.json) |
| JS / JSON / 引用 | 56 JS语法、30 JSON、13页面、247引用通过 | 同上 |
| 交互绑定 | 387处模板操作绑定；0缺失的可达处理方法 | 同上 `bindings` / `missingBindings` |
| 独立专项单测 | **6/6**，真实WCC树、真实Page/Component方法与禁用状态验证 | [native-contract.log](../tests/evidence/v2-phase3-style-fix/compile/native-contract.log) |
| 小程序完整回归 | **199/199**，0失败/取消/跳过；主控执行，独立审查另复跑 | [mini-regression.log](../tests/evidence/v2-phase3-style-fix/mini-regression.log) |
| 默认样式注入映射 | 36状态×320/390/430三宽，108基础图+9长首页滚动图，共**117张**；0检查问题、0异常、源码漂移0 | [results.json](../tests/evidence/v2-phase3-style-fix/visual/results.json)、[图片索引](../tests/evidence/v2-phase3-style-fix/visual/index.html) |

最终编译北京时间22:30:18，最终映射22:30:57，源码指纹在映射运行中未变化。检查脚本：[check-mini-style-fix.mjs](../scripts/check-mini-style-fix.mjs)；专项：[native-style-contract.test.mjs](../tests/miniprogram/native-style-contract.test.mjs)。

## 相比上轮补齐的验证条件

1. 显式在作者CSS之前注入微信 v2 的不利原生默认值：`button{width:184px;min-width:184px;margin:0 auto;padding:8px 24px;font-weight:700}`，以及背景、边框、行高和 `::after` 边框。本次不由映射器预先清空按钮默认样式。
2. 所有32份WXML扫描后，仅有3个 `open-type="share"` 原生button；普通交互全部为view。全部13个组件本地导入公共基础样式；13个注册页面及13个组件均拥有显式 dispatcher，包含首页七页共用的工厂函数。
3. 实际WCC渲染后模拟点击modal、首页开关和品牌编辑返回/上传入口：确认/取消正常；busy时不发动作；动态开关只改一次目标可见性且品牌门面保持；返回及上传保留正确handler/dataset。所有转换动作使用catchtap，禁用内嵌动作不会继续冒泡至外层卡片。
4. 增加6个完全不加载app.wxss的独立组件场景：普通/忙碌modal、sheet、黑卡、首页管理、名片卡。基础字体、原生分享重置和控件尺寸从组件自己的导入获得。
5. 普通可见UI出现Cormorant/Songti/Noto Serif即失败；只有显式 `.brand-serif` 范围允许衬线。每个可见input的实际高度与line-height相同，垂直padding为0；新增v1模板表单和商家问卷预览，覆盖更具体局部CSS覆盖公共规则的风险。
6. 动态测量Switch的88×48rpx、同行文字宽度、整行/单选卡宽度、商品名/省略号空间、返回图尺寸/不透明度及首屏上传网格左缘。不是仅检索源码里是否写了88rpx。

36状态包含原22主画板、访客已解锁、4个设计说明状态，另加v1模板表单、商家问卷预览、首页长名称及上述6独立组件。首页另实滚主营、主打、工厂/合作区段。合成素材与电话均为测试内容。

## 实测尺寸示例（390px视口）

| 元素 | 实测 |
| --- | --- |
| 07首页开关 | 45.75×24.95px，对应88×48rpx；文字区域约193.59px |
| 07编辑chevron | 图标中心与行中心差约0.016px，已垂直居中 |
| 05-A问卷开关 | 45.75×24.95px，文字未被挤为窄缝 |
| 05-A整行单选卡 | 宽352.88px，非184px居中 |
| 04新增 | 宽78px，对应150rpx |
| 04商品省略号/款名 | 省略号约21.83px，款名约144.88px |
| 04抽屉状态选项 | 高41.59px，对应80rpx显式触控高度 |
| 08-A返回图 | 18.72×18.72px，对应36rpx，不透明；触控容器37.44×44.72px |
| 05-C输入 | height约41.59px，line-height41.6px，padding-top/bottom均0 |
| 06-P胶囊动作 | 每段高39.59px，父框41.59px，扣除边框后撑满 |

实际查看了07及长名称、08-A、04/04-A、05/05-A、问卷预览、v1模板、06-P，以及独立modal/sheet/卡片等代表图。发现04状态选项迁移后仍依赖原生padding、高度仅约20px，已反馈主控并以80rpx显式高度修复；主控另发现07编辑chevron仍依赖原生内部居中，已补显式flex对齐并加入中心差断言，最终重编/重拍通过。

## 绑定与映射适用范围

共享旧 `company-view.wxml` 有owner专属 `editCompany`。公开页所有调用均传 `editable:false`；检查器以真实WCC树验证公司名已渲染、owner edit节点数为0后，记录为1个不可达绑定，而没有向公开页添加商家处理方法。其他缺失绑定仍使检查失败。

测试器曾将多份相同foundation展开到扁平CSS尾部，导致子组件reset在网页中覆盖父组件自己的左对齐，属于映射错误；现将相同公共基础置前一次并保留组件自身样式顺序。另修正了“退出预览”文字被误算为二级图标、编辑器同名footer外padding被误算为分段高度，以及问卷预览fixture未生成checkboxOptions。均在最终证据前修正重跑，未把中间错误作为实现通过或失败结论。

这是加入真实已知默认值的WCC网页映射和离线行为验证，仍不是微信原生或真机。系统输入法、Canvas/触摸、微信控件绘制及真实分享未由该测试冒充验证。独立候选已覆盖到原 `.tmp/v2-phase3/acceptance`，保留AppID/18983本地API/一键启动脚本，不要求另换验收目录。
