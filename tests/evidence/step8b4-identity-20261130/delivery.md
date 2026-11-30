# 8B-4 身份、管理员、商户与开通码交付

已完成版本化 RPC、显式 PG 适配器、真实云端并发/回滚/清场及独立全量回归。基线 `7d3027dc08d207c7ba01aeb25bf7f7cb262e4b97`，沿用 `chore/cloudbase-pg-foundation`，只作一次本地提交，不推送或合并。

## 云端结果

- 目标：`ethnic-takin-d0ggi8k3n6caca438` / `postgres-nunj91fm` / SHARED / PG17.11。部署前再次确认21业务表全0、public函数清单空、只有基础迁移。
- 迁移：`20261130113000_card_identity.sql`，2026-11-30 19:52:41+08完成，任务 `task-8ee9cccad89746e8` 的 Status=Succeed/Phase=RunMigrations。19public RPC、23新增private helper；基础21业务表、原2helper、201tuple和原基础迁移不变。
- 文件76100字节，SHA256 `99391673e0466017aa07d9b42ab5d5e9f21e2eda5aad0256bf0b570ffc0fe0c6`。回读76099字节，SHA256 `5c7f4d8974769552f0c2f321c829376a1a65d93c9841cb9a272f675fc7240f86`；仅精确缺最后1个LF，其余字符完全相同。平台与应用迁移账各2条。
- 完整增量catalog严格通过：21应用表、19public RPC、25private函数（含原2），逐函数定义hash/签名/ACL/guard/锁/volatility以及原全部表约束、索引和RLS均符合。清场后完整catalog与迁移后逐值相同，无测试函数、trigger或schema残留。

实际HTTP run `3b22203d-fade-4069-b134-e172f806b3da`，10组全部通过：

| 场景 | 真实结果 |
| --- | --- |
| 管理员闭环 | Node scrypt→PG摘要会话→Cookie鉴权→退出；policy轮换后旧会话401、旧factory登录503；原AdminAuthError身份保持 |
| 商户与配置 | 建档/详情/列表，中文嵌套JSONB、scene_type、expire_at、稀疏ui_config替换/null重置、C排序及状态/到期语义保持 |
| 8身份抢同一码 | 1成功、7个invalid_invite/400；数据库只1身份绑定，邀请码used=true，auth_kind=wechat/AppID正确 |
| 同身份抢两码 | 1成功、1个identity_already_bound/409；败方邀请码used_at仍NULL |
| 幂等/响应丢失 | 同信封重放不重复绑定；异参409；真实建档已提交后模拟响应丢失，显式原信封重放仍仅1账号/1审计 |
| 会话/权限 | 跨AppID不可复用；撤销后重放401；owner跨账号404；停用403且撤销会话、恢复不复活；到期403，过期会话拒绝 |
| 平台/审计 | 默认值、替换保存、清空后不回退、无效QR引用400并无更改、公开投影；审计真实持久化且重复停用只1条 |
| 网关鉴权 | 缺失/错误服务端Key均401；有效低权限JWT未取得，未冒称live验收 |

93次RPC的p50/p95为89.78/532.16ms，最大926.63ms，另2次凭据拒绝；仅短样本，不是容量结论。并发记录776.39ms包含之后8次读取核验，不是纯竞争阶段耗时。到期场景采用显式夹具逻辑时钟推进；正常墙钟排队边界另有独立内存真实SQL复现/复验。

管理通道DO子事务调用生产RPC后，先确认写入确实发生，再抛固定业务错并精确捕获：建档+审计+operation、绑定+核销+operation两组均全回滚，前后业务核验对象完全相同。此为管理通道晚失败测试，HTTP错误解码单独通过；没有故障RPC、故障参数或临时对象。只读核查创建账号3个/创建审计3条、停用审计1条、37个幂等结果，无禁止的token/code/password/verifier/canonicalText结果键。

全部请求settled并close后，在finally执行按精确UUID/摘要/身份及单例内容守卫的清理，无TRUNCATE/CASCADE，无未知来源行删除。随后21业务表逐表0，双迁移账各2，完整结构不变。状态 `cleaned_verified`；见[脱敏云证据](cloud-verification.json)。应用序列允许正常的事务回滚间隙，不重置序列或删迁移账。

## 本地验证与审查

- 独立全量：46文件，301项，300通过、0失败、1原Windows文件symlink权限跳过，140653.2706ms。原264项263过/0失败/1原skip，原断言和skip不改；新增37项全过。
- 真实PGlite执行原基础+本迁移、原client/decoder/adapter及同一云scenario；两组晚失败、精确清场21表0、两条账均过，不依赖私密配置或云网络。
- 独立审查无未关闭P0/P1/P2。已关闭P2：正常请求排队后沿用dispatch时间可越过会话到期写入。新增真实墙钟采样、锁后校正及结果elapsed投影后，独立四组复验为owner创建401、admin写401、owner核销401、owner读null，均无半写。
- 同步Origin/Cookie/Map、KDF并发2、KDF中epoch轮换、严格错误扩展、15能力/51未实现、工厂拒启、500保留/20倒序审计与漂移拒绝均有实际测试。
- 测试期间封存的155文件SHA稳定、与候选清单共同项全同（清单另含cloudbase/README.md）；验收后只追加README/验收文档。旧step8a固定JSON产物已先存本轮忽略目录副本，再按开工SHA恢复；其余历史截图字节不变。4组新隔离无头Web链路内部104步骤/24截图通过，未操作现有浏览器或桌面。

证据：[独立审查](independent-review.md)、[独立测试](independent-tests.md)、[测试统计](independent-tests.json)、[46文件清单](test-files.txt)、[候选指纹](source-manifest.json)。原始日志、双分析/裁决、精确数据清单、SQL及完整catalog在忽略的 `.tmp/step8b4-identity-20261130/`；公开记录没有Key、密码、原始token/开通码或校验器。

L3实际角色：b4_analysis_a、b4_analysis_b分别无继承分析→新b4_arbiter裁决→b4_sql_dev/b4_adapter_dev分路径开发→新b4_reviewer独立审查→新b4_tester独立全量；主控负责云部署、真实HTTP、DO回滚、finally清场、记录与提交。已确认事项未重复申请。

## 新增与修改文件

| 类别 | 文件 |
| --- | --- |
| 版本化SQL/结构 | cloudbase/migrations/20261130113000_card_identity.sql；cloudbase/verify/identity.sql；src/server/storage/cloudbase-pg/identity-schema-contract.mjs |
| PG切片 | src/server/storage/cloudbase-pg/identity-adapter.mjs、identity-errors.mjs、identity-registry.mjs |
| 纯规则 | src/server/storage/domain/admin-auth.mjs、platform-contact.mjs |
| 既有源码修改 | src/server/local-admin-auth.mjs只提纯重导出；src/server/storage/cloudbase-pg/client.mjs只增加受控解码器选择 |
| 新测试 | tests/server/cloudbase-pg-admin-core.test.mjs、cloudbase-pg-identity-adapter.test.mjs、cloudbase-pg-identity-sql.test.mjs、cloudbase-pg-identity-integration.test.mjs |
| 测试夹具/手动云脚本 | tests/support/cloudbase-pg-identity-harness.mjs；tests/cloud/cloudbase-pg-identity.mjs、cloudbase-pg-identity-proof.mjs |
| 说明与证据 | docs/cloudbase-pg-identity-verification.md；本目录8份记录；cloudbase/README.md、src/server/storage/README.md、原方案/探针记录/项目记忆/里程碑同步 |

本轮未废弃其他文件；旧001-card-stage.sql仍保持B-3的废弃标记，不用于SHARED。本片接通15/66命令，其他51受控503，开发身份/无AppID分支和平台媒体命令不伪装完成。正式两个cloudbase-pg factory继续拒启。

存档格式收尾只移除admin纯模块多余的1个末尾LF，并将公开测试文件清单转为LF；代码内容和全部断言不变，前后hash另记于source-manifest。已应用SQL内12个纯空白行保留其原始空格，不格式化已应用迁移；其完整字节与已核验云版本对应，其余文件通过Git空白检查。

## 下一步8B-5建议

按资料草稿聚合→分类/标签→商品三个增量推进，保留模块自定义标题、管理名与profile名区分、ASCII NOCASE/原排序、归档与引用归属、配置和data_version。写入/引用检查/幂等同RPC，仍逐片SQLite对照与云清场；问卷保存保留三档/版本，发布/访客提交/通知/真实媒体另片。所有66命令完成及正式验收前不切换现有服务。

本轮无真实SQLite读写、无现有服务重启、无云托管/桶/真实媒体/真实微信或通知；未push/merge。每进程限流、全写串行与有效低权限JWT未验是明确边界，未据此声称生产已启用。
