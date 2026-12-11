# 阶段2隔离验证证据

- `baseline-sha256.json`：开工前528文件哈希，用于区分旧工作与本轮变化；不包含业务数据库、凭据或真实用户资料。
- `final-code-sha256.json`：交付代码、迁移及测试的最终哈希，文档不参与递归自哈希。
- `server-regression-first.log`：91文件完整首轮原始日志，643测试计数：608通过、33失败、2条件跳过。保留失败过程；不是最终全绿声明。
- `whitespace-check.log`：CRLF感知的`git -c core.whitespace=cr-at-eol diff --check`输出，退出码0，空文件表示无空白错误；没有修改Git配置。

最后由独立测试角色对首轮全部失败14文件复验93/93通过，双库实际HTTP最终17/17通过；另8文件80/80通过，组间覆盖有重叠。完整命令、最终哈希、来源区别及未验边界见[独立报告](../../../docs/v2-phase2-test-report.md)。

原bootstrap条件用例指定现有本地PGlite模块后1/1补跑通过；仅Windows不能创建临时文件符号链接的条件用例仍未验证。58个本轮MJS语法通过，活跃src禁用业务词扫描无匹配，历史迁移与小程序/Web文件相对开工SHA不变。

全程临时SQLite/PGlite、假发送器、本地Blob/回环HTTP；没有调用真实CloudBase、发送真实企微消息、部署、修改生产配置或commit/push/merge。
