# 手机商家 H5 后端实施记录

日期：2026-12-12。分支 `feat/mobile-merchant-h5`，基线 `b69ae3d`。依照独立裁决实现；本角色只编辑后端、两个新增专项测试和本报告/日志，没有提交、合并、推送、生产/云/真实库操作，也未操作浏览器或桌面。前端、总控账号弹窗、预览与最终整合由其他角色负责。

## 已实现

- `local-mobile-merchant.mjs`：同一 SQLite 业务库内独立凭据/会话/主打关联表，scrypt verifier、SHA-256 Token 摘要、固定30天会话。手机号/密码严格校验，未知号码走固定 dummy verifier；全进程最多4项并行KDF，finally释放。
- 每次业务能力以原始手机Token在同步事务内派生租户并重查epoch/期限/启用状态。KDF完成后重新读取凭据与商家；重置、改号、停用、到期使旧Token持久撤销，续期前扫除已过账号到期点的会话，重启/重新启用不复活。
- `mobile-merchant-routes.mjs`：严格 `/api/mobile` 白名单及裁决规定JSON；总控凭据GET/PUT由原admin Cookie保护。手机独立HttpOnly Cookie、Path `/api/mobile`、SameSite Strict、固定Max-Age与绝对Expires；TLS时Secure，仅loopback HTTP例外。拒绝重复Cookie、跨/缺Origin与非法Sec-Fetch-Site。手机401清专用Cookie；退出幂等。登录IP20次/分钟、号码10次/分钟，窗口表最多2048项。
- 图片 multipart、私有媒体 GET/HEAD/Range、用量、样衣/分类、首页六模块及联系方式，均复用现有业务表、规则和带配额的 composed.uploadMedia；手机不接受任意租户/角色字段、不暴露问卷/通知/发布/同步等能力。
- `mobile_featured_links`区分手机主打与人工条目。共享 SQLite产品保存、上下架、软删入口同步包装，在同事务更新首页；已有owner/admin编辑也生效。直接首页移除主打条目清理关联；容量满或同步失败全部回滚。简介截取20个UTF-16 code units且不留下孤立高代理项。
- 共享纯首页规则增加默认关闭的 `allowHeroHidden`；手机启用，默认owner/PG规则维持原行为。持久化内核保留raw hero=false，保存其他模块、主打同步和重启不会意外改回true；门面文字仍以profile权威字段为准。
- optional完整 `MOBILE_STORE_METHODS`经异步facade暴露；无/不完整能力的HTTP路径在读取JSON或multipart之前返回503 `mobile_backend_unsupported`，不调用PG或service actor，不做跨库回落。
- `/m` 302至`/m/`，固定静态清单：index、app、mobile-api、upload-queue、styles、manifest.webmanifest、sw、icons/icon-192.png、icons/icon-512.png。补显式Lucide `pencil.svg`供手机编辑图标使用，保留主调度已加入的merchant-login.js映射。

## 文件

新增：

- `src/server/local-mobile-merchant.mjs`
- `src/server/mobile-merchant-routes.mjs`
- `tests/server/mobile-merchant-storage.test.mjs`
- `tests/server/mobile-merchant-http.test.mjs`

修改：

- `src/server/local-merchant-store.mjs`：初始化/组合能力、配置与启停事务的会话撤销。
- `src/server/local-merchant-content.mjs`：统一首页内核的opt-in与false持久化保护。
- `src/server/storage/contracts.mjs`：optional完整手机能力组。
- `src/server/storage/cloudbase-pg/ui2-content-rules.mjs`：默认兼容的纯规则参数。
- `src/server/local-server.mjs`：dispatcher、手机静态清单、pencil静态项。

主调度另外更新了`tests/server/async-storage.test.mjs`的公开方法枚举，将新增MOBILE组加入断言；本角色未修改该旧测试或任何小程序文件。

## 验证

最终离线回归：**100项，99通过，0失败，1跳过**。跳过是既有 Windows 符号链接创建权限测试，测试本身记录无法创建临时符号链接；其余不跳过。完整输出见[backend-tests.txt](backend-tests.txt)。

执行命令：

```powershell
node --import ./tests/support/offline-network.mjs --test tests/server/mobile-merchant-http.test.mjs tests/server/mobile-merchant-storage.test.mjs tests/server/admin-auth-storage.test.mjs tests/server/admin-auth.test.mjs tests/server/ui2-content.test.mjs tests/server/ui2-cards.test.mjs tests/server/local-content.test.mjs tests/server/local-cards.test.mjs tests/server/local-media-upload.test.mjs tests/server/ui2-media-quota.test.mjs tests/server/card-config-snapshots.test.mjs tests/server/async-storage.test.mjs
```

首次默认sandbox运行的loopback fetch被EACCES拒绝，随后按已授权范围提权执行相同offline-network预加载器，阻断一切非回环TCP，完整回归通过。所有业务数据来自新建临时SQLite、合成凭据/媒体与本地PGlite，不使用preview18985的库或生产配置。

新增13项专项证明：

1. 密码/Token仅存verifier/digest，固定30天边界及重启持久化，重置/改号只撤销本商家。
2. KDF期间epoch改变拒绝签发，KDF期间停用拒绝；业务事务入口再次检查已被撤销Token，拒绝落库。
3. 4并发KDF上限以及失败释放；未知号码同成本失败与手机号限流窗口恢复。
4. 停用、观察到期、从未请求的到期Token均无法续期/重启复活。
5. 旧owner/admin产品写同步关联主打，保留人工项、模块显隐与hero=false；上下架/删除清关联，上架不自动恢复。
6. 主打同步注入SQLite失败，产品/链接/home/dataVersion一起回滚；30项满额也全部回滚。
7. 手机写入、软删及重启后，publication/contact revision/shared card全部行和公开媒体字节逐一不变。
8. 默认hero规则拒绝false，显式手机选项允许false；完整能力facade支持、部分provider拒绝。
9. Cookie/TLS/Path/重复cookie/Origin/Sec-Fetch-Site精确边界。
10. 真实HTTP三种身份不互替、租户字段/媒体拒绝、私有HEAD/Range跨租户404、白名单拒绝敏感资源。
11. HTTP请求体暂停期间总控重置，后续请求401且没有产品提交。
12. 退出幂等且Token重放失败。
13. PG/缺失/部分provider在消费body或调用业务前fail-closed。

既有admin-auth、SQLite持久化/异步关闭、UI2内容/卡片、媒体配额、发布快照冻结回归均通过；PG测试只在离线本地PGlite验证原契约未被默认选项改变，不代表新增PG手机认证。

## 接续与限制

后端接口已交主调度/前端联调，主调度报告其真实HTTP业务流程首轮10组通过，详见其`http-e2e.json`。本记录的99项通过不代替独立审查、独立测试和手机画面验收。

PG手机号认证仍明确不支持。hero=false只保证H5与当前SQLite资料持久化，旧默认owner投影继续true，小程序/新发布协议不在本次修改范围；旧分享绝不自动更新。媒体保留软删及旧快照引用，上传响应丢失的重试可能留下计入配额的孤儿媒体，不做物理GC。真实手机相机、iOS/微信浏览器、PWA安装体验由后续人工验证，不在本角色测试结论内。
