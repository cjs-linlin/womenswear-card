# 第 7G 步交付记录

2026-11-30。五处前端精修完成；[独立复审通过](independent-review.md)，无新增 P1/P2。本轮完成后停止。

## 源码文件

相对本轮开始的工作树，仅以下十份既有文件变化；其余 101 份源码字节不变，全部 JS、后端、Web 后台、快照、指纹、接口及问卷校验保持。

| 文件（项目根目录下） | 实际修改 |
| --- | --- |
| `src/miniprogram/pages/enterprise/company-view.wxss` | 简介白卡，去引用饰条；16rpx 圆角、轻边影、24×28rpx 留白、1.65 行高 |
| `src/miniprogram/components/merchant-cards/index.wxml` | 同步面板删除标题/模板名称，保留抓手，两个选项包为独立卡片 |
| `src/miniprogram/components/merchant-cards/index.wxss` | 浅暖灰选项卡、16rpx 间隔，取消区分隔 24rpx |
| `src/miniprogram/pages/card/index.wxml` | 心形选中态样式标识；移除单品重复竖图；联系信息抬头/副标结构 |
| `src/miniprogram/pages/card/index.wxss` | 52rpx 毛玻璃圆底、28rpx 白线/玫瑰色心形；问卷 8/24rpx 留白与细线 |
| `src/miniprogram/lib/showcase-view.wxss` | 编号胶囊 inline-flex/fit-content，复制控件固定尺寸，属性同字号/高度 |
| `src/miniprogram/pages/catalog/product.wxml` | 预览移除重复竖图和对应“下滑”提示，保留轮播/缩略/大图 |
| `src/miniprogram/pages/catalog/product.wxss` | 删除已无节点使用的竖图样式 |
| `src/miniprogram/components/merchant-contact/index.wxml` | 工作台问卷预览标题及副标同步为“联系信息” |
| `src/miniprogram/components/merchant-contact/index.wxss` | 预览抬头与访客一致的分隔、间距和灰阶 |

保留原同步的 ID、data-kind、事件、禁用状态、确认与反馈；实际“留言内容”字段、required/optional/off 条件及所有提交绑定不变。心形仍使用原 PNG 素材、原 catchtap 和收藏状态，只用局部尺寸与 CSS 滤色，未替换素材或改变收藏行为。详情仅移除重复渲染，图片数据和轮播、缩略图、点击放大、复制事件保留。

## 验证

- [全量测试](full-tests.log)：157 项，156 通过、0 失败、1 可选 PostgreSQL 测试跳过。既有测试和断言未修改。默认沙箱首次访问测试随机 loopback 端口遇到 EACCES，保留 [原始日志](full-tests-sandbox.log)；经审批在沙箱外运行临时库/模拟微信测试后通过。
- [官方离线编译](compile-results.json)：15 WXML、16 WXSS、24 JS，全部通过。没有连接微信 IDE。
- [布局结果](visual-results.json)：320/390/430 三种宽度，93 场景、135 张网页映射，无水平溢出及运行异常。覆盖商贸/个人/访客/预览、长短空简介、两同步选项、心形双态、编号开启/隐藏及长编号、两端详情、required/optional/off 问卷。
- 已实际查看简介、同步面板、列表、详情、访客问卷和工作台预览截图。检查脚本同时验证旧“留言内容”字段仍存在、复制胶囊未异常拉伸、各属性等高、轮播和缩略图各保留两项、重复竖图为零。网页映射器修正 false ARIA 属性转写，并按 CSS flex 子项的实际计算样式检查尺寸；没有修改业务代码或既有测试期望。
- [独立复审](independent-review.md)：独立运行 10 项既有回归全部通过；核对最终候选与编译、全量结果并实际查看六张截图，无新增 P1/P2。
- [范围核验](candidate.json)：候选 `6ba897897a97b263cd85d947e6c7ebaf0ca27d8ad10e6b14dd99668edfc40ef0`；111 份源码中仅十份 WXML/WXSS 改变；Git whitespace 检查通过。

## 本机查看与边界

两个既有第 7A 隔离副本（商贸/个人）的前端已分别更新十份文件，共二十次复制。先核对基线/候选哈希、备份，再复制；其余公开文件含 API、根/嵌套 AppID 保持。备份在 `.tmp/step7g-preview-backup-20261130-b85e382c/`，见[复制结果](preview-refresh-results.json)。两个副本均再次通过 15 WXML/16 WXSS/24 JS [离线编译](preview-compile-results.json)。

用户在原先导入的隔离项目中手动点击“编译”或 Ctrl+R 查看；已有后台服务无需重启。本轮没有读写真实数据库、访问副本私有运行目录、重启现有服务、连接真实微信、操控已有浏览器/微信工具或部署。

所有截图均为“网页映射 · 非微信原生”，不是原生或真机截图。毛玻璃/滤色及键盘、安全区在实际微信上的观感仍需人工实看；本轮不声称已完成真机验收，也不改变项目原有上线结论。
