# 第5步B：业务缺陷修复与配置快照机制完善

基线：`D:\AI-Workspace\Projects\服装平台`，`feat/miniprogram-scenes`，HEAD `5377924` 加已阶段验收的第4步未提交差异和第5A审查材料。原有未提交源码、费用/云环境咨询文档等保留。完整既有回归112项：111通过、0失败、1可选PG跳过。

用户已明确授权最小范围修复三个问题：P1配置快照缺失、P2访客前台联系入口与服务端版本不一致、P2单项内容详情错误标题。只改直接相关server/mini/test及质量交接，不改Web、不整体UI重构、不加商业功能、不改其他代码。不得连接真实微信、读改真实数据库、重启现有服务、部署、合并/推送。所有迁移与运行用独立测试库/随机端口；微信/通知为隔离适配，不冒充真实验证。

## 必读材料

- `docs/quality-review.md` 第5A段。
- `tests/evidence/step5a-20261130/本地真实验收指南.md`。
- `tests/evidence/step5a-20261130/e2e-ui/e2e-ui-review.md`。
- 有关实际源码，重点 `local-ui-config`、`local-cards`、`local-leads`及routes/store、mini card/index/contact、catalog/product。

## 已确认目标与不变规则

1. 工作台和owner模板编辑/预览实时。已发名片读取发布版本的场景与完整解析公开uiConfig，严格复用当前Schema（tabs/introModules/showcase/contact及sceneType），不把管理员权限、私有账号元信息写公开快照；后续修改默认预设不改旧卡。
2. 配置参与指纹/等效版本判定；内容+配置未变维持复用。配置-only变化可建新revision，不错误复用旧版；语义同但JSON键序不同不造新版本；保留template/card/revision ID、原链接和历史记录。
3. 保留三个独立操作：转发当前可发布内容；refresh只重读当前模板范围、保留原ID/名称/选项/限额，不动旧链接；sync按原范围更新同模板active旧卡，cfg-only变化不能误报updated=0，其他模板/商户不受影响；不覆盖显式模块title/独立内容。
4. legacy无cfg快照不能伪称恢复未知历史。优先可靠历史cfg；否则兼容迁移固化当时当前有效展示cfg，之后不随后台变。可重复执行，不改旧正文/图片/联系/题目、不因公开GET生成大量版本。只在测试库验证迁移，真实库不迁移。
5. projection、contact GET/POST、解锁和QR必须共用该卡有效revision与mode。required/optional/off都按该版本，账号未sync的mode变动不影响旧卡校验。前台停留时sync换版：明确版本一致性，合理刷新/提示重确认，尽量保留可用答案，无自动重提，不复用旧grant；旧线索/问卷答案/通知不改。
6. 详情标题优先当前有效产品/作品name；无name按场景用恰当详情标题；真正整卡预览保留“预览名片”，返回/导航/分享不变。
7. 账号停用/到期旧分享访问维持历史契约；不加public撤销，不改账号鉴权。card.active及既有安全限制不得绕过。

## 必测A–P

A merchant发布后账号切personal旧卡不变；B仅tabs改旧卡不变；C仅module defaults改旧卡不变；D仅编号改旧卡不变；E仅mode改旧卡展示/校验一致；F cfg-only重新publish识别新版；G无变化复用；H refresh不动旧链接；I sync仅目标模板且cfg-only有效；J多商户/模板/卡隔离；K legacy无cfg兼容迁移幂等/不改内容或生成无关版本；L前台sync；M三mode前后端一致；N旧grant/QR不越revision；O停用到期不变；P单内容与整卡预览标题区分。运行全部原有测试+新增+官方小程序编译；不得删除/放宽断言掩盖回归。与新明确规则相反的旧“UI实时”断言应按新规则替换为更严格验证，保留其他覆盖及历史证据，解释变更依据。

## 角色边界

L3：独立分析A/B（fresh上下文，不读对方结果）→独立裁决→主控开发→独立复审→独立实测。分析不改正式源码；如做实验只用自有临时库与本证据目录各自analysis子目录。不用真实实例、GUI或真实外发。必要说明可行性/方案差异、迁移/指纹碰撞、前台竞态、测试和回滚。主控唯一正式源码写者，保持已有未提交成果。

完成需给文件清单、snapshot结构、指纹、legacy限制、三操作、联系一致性、前后对照、全量/独立复审、未验、正式迁移/回滚方案；保留5A旧结论并追加5B闭环。不自动进入UI或下一阶段。
