# 独立复审运行边界

本角色只修改 `tests/evidence/step5b-20261130/review/`。所有自行创建的数据库均由 `mkdtemp` 新建、仅含合成数据，并在 `finally` 按精确文件名清理；Page 探针只使用内存平台适配。未连接已有服务、真实数据库、微信、GUI、真实群或外部提供方。

## 全量回归受限记录

- 已尝试按 README 执行 `node --test` 全部 `*.test.mjs`，输出保留在 [full-independent.log](full-independent.log)。该次 131 计数项中 87 通过、43 失败、1 可选 PostgreSQL 跳过；失败为本机临时随机端口 `connect EACCES 127.0.0.1:*`。上层用例初始化失败导致未展开所有子测试，因此计数不能与成功全量直接相减。
- 本角色随后申请在沙箱外运行相同全量命令。自动审批拒绝，原文：

  > 全量测试会写入复审日志且已有测试尝试连接本机服务；申请解除沙箱后无法确保不操作现有服务，超出用户明确要求的隔离测试范围。

- 该命令未执行，没有对应 `full-independent-unrestricted.log`。未绕过拒绝、未重试同一提权。主控收到该限制，后续本角色只运行无需网络的 store/Page 检查。
- 首次 Page 名称筛选误包含一个使用 HTTP fixture 的用例，同样报 `EACCES`，原记录在 [page-independent.log](page-independent.log)。已按源码重新选择 5 个纯内存 Page 用例，成功记录在 [page-independent-selected.log](page-independent-selected.log)。不把此前环境失败删掉或计为业务失败。

主控已提供全量成功与官方离线编译证据。本角色核对其证据，但不把它们冒称为本角色完成的独立 HTTP/原生/真机验证。
