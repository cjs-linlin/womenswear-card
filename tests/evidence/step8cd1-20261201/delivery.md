# 8C / 8D-1 交付记录

目标 `ethnic-takin-d0ggi8k3n6caca438`，分支 `chore/cloudbase-pg-foundation`。本地存档以包含本文件的提交为准；不推送或合并。

已按用户确认核心范围完成。最终独立全量 **544 项：543 通过、0 失败、1 项原 Windows symlink 权限跳过**；独立生产 HTTP **7/7**；原 GC 随机用例重复 **5/5**。原 4 项真实浏览器回归通过，104 个检查、24 张截图，4 个全新受限 profile，没有额外第 8 项 UI。 见 [最终测试报告](final-tests/final20r1-independent-tests-report.md)。完整新增/修改文件见 [file-list.json](file-list.json)。

| 范围 | 主要文件与结果 |
| --- | --- |
| 私有媒体 | `src/server/storage/cloudbase-pg/blob-store.mjs`、`production-media-adapter.mjs`、`src/server/http-media.mjs`、`media-maintenance.mjs`；5命令/7字节路径、私有对象、补偿与孤儿回收、视频Range |
| 正式PG组合 | `src/server/storage/create-store.mjs`、`cloudbase-pg/production-runtime.mjs`、`production-card-adapter.mjs`、`production-content-adapter.mjs`、分页及错误/目录模块；63业务命令，3开发身份生产拒绝，SQLite默认 |
| 原子发布与恢复 | `cloudbase/migrations/20261201090000_*` 至 `20261201153000_*` 共13条增量；旧7条不变，现共20条。新增分段准备、原子提交、持久回执、abort与安全回收围栏；小程序 `publication-operation.js` 与 `api.js` 接恢复 |
| 容器准备 | 根 `Dockerfile`、`.dockerignore`、`.env.production.example`；`src/server/production-config.mjs`、`production-server.mjs`；同源后台、PORT、健康/就绪、强校验、默认禁通知与优雅关闭 |
| 文档 | `docs/cloudbase-private-runtime-verification.md`、`cloudrun-deploy-checklist.md`、确认方案/项目记忆/索引/里程碑、存储与cloudbase说明 |
| 回归 | `tests/server/` PG媒体/分页/发布/协议/生产配置等新测试、`tests/miniprogram/publication-recovery.test.mjs`、隔离PGlite支持与显式云验收脚本 |
| 回归中发现的必要修复 | `src/admin-web/platform-contact.js` 仅加2行，避免旧close事件清掉重开抽屉；`tests/admin-web/platform-contact-lifecycle.test.mjs` 新增3项时序用例。原4UI/helper/断言未改，修复后原4项真实浏览器测试已通过 |

真实云端核心6组全过，107RPC；四并发发布一个revision/链接、丢失结果恢复、故障补偿、安全孤儿回收、真实私有图片/视频协议与生产HTTP均通过，见 [final-core.json](final-core.json)。所有21业务表逐一0行、全部存储对象0、桶仍私有、20迁移保留，见 [final-cloud-cleanup.json](final-cloud-cleanup.json)。完整目录连续两次严格通过，见 [final-catalog20-verification.json](final-catalog20-verification.json)。

用户明确确认按核心范围收尾。原20k商品/181,520资产的最大首次原子发布成功；最大完整读取仍未在50秒内完成，原负结果保留在 [candidate20/maximum-public-read-failed.json](candidate20/maximum-public-read-failed.json)，不是通过项。完整读取/预览、完整Node指纹核对与目标规格RSS是同区域部署前门禁。

本机没有Docker/Podman/WSL，未构建运行镜像或验证真实POSIX容器信号。未开通/部署CloudRun、未动真实SQLite与现有服务、未真实微信/WeCom发送。生产部署变量见根 `.env.production.example` 和部署清单；秘密不在本记录中。
