# 异步存储接口与 CloudBase PG 切片

8C / 8D-1 已接通 `createStorageServices`、私有 BlobStore、媒体提交/回收围栏及版本分页/发布恢复协议。63 个业务命令可通过完整配置和显式 PG 开关进入正式组合，3 个开发身份命令按 V1 返回生产策略拒绝；默认仍为 SQLite。目标已应用 20 条迁移（79 个公共 RPC、111 个私有函数），正式组合严格核验完整目录与私有桶。最终核心云测 6 组通过并精确清场。用户确认把极限完整读取、完整 Node 指纹核对和目标规格 RSS 留作同区域部署前门禁，不能据此声称已可上线。见[私有运行时验收](../../../docs/cloudbase-private-runtime-verification.md)。以下 B 阶段段落保留当时语境。

8B-4 已通过显式 `createCloudbasePgIdentityFixture({client,...})` 实现身份、管理员、商户账号、开通码、平台联系及审计切片。19个具名RPC/23helper已部署并完成真实HTTP并发/重放/回滚和21表清场；15/66命令接通，其余51个明确 `storage_capability_unimplemented`/503。dev身份及无AppID的开发分支、媒体上传尚未实现。正式两个factory继续拒启，不能通过环境变量提前启用；不读取私密文件、不回退SQLite。详见[本片协议、能力与实测](../../../docs/cloudbase-pg-identity-verification.md)。以下基础说明中的“尚未接入”保留其B-3历史语境。

切片客户端用 `createCloudbasePgIdentityClient` 固定扩展解码器和RPC描述符，所有本片请求当前均不自动重试。请求上下文使用AsyncLocalStorage，双时钟采样兼容离线逻辑时钟并防止排队后沿用已过期授权；写操作显式复用原内存信封才能幂等重放。原默认201 tuple/空生产registry/SQLite异步门面保持。

原有 `openLocalMerchantStore` 和 `openLocalAdminAuth` 继续兼容直接调用；SQLite schema、事务、发布指纹、问卷、角色与 Cookie 算法保持。HTTP 入口通过异步接口访问持久数据。云端通过 `cloudbase-pg/production-runtime.mjs` 组合业务、管理员认证和私有对象存储，不在一个请求内混用两种后端。

## 调用与切换

```js
import { createStore, createAdminAuth } from './create-store.mjs';

const store = await createStore({
  backend: 'sqlite',
  filename: '<显式指定的SQLite路径>',
  options: { authMode: 'development' }, // 仅隔离合成测试
});
const merchant = await store.createMerchant('合成账号');
await store.close();
```

- 工厂选项 `backend` 优先于 `environment.CARD_STORAGE_BACKEND`；未设置时默认 `sqlite`。未知值、空值和配置错误拒启，不静默换后端。
- `cloudbase-pg` 须同时提供 `CARD_CLOUDBASE_PG_ENABLED=1`、完整服务端配置、精确迁移目录及私有桶；缺项拒启，不创建本地库或回退 SQLite。部署配置见根目录 `.env.production.example`。
- `startLocalMerchantServer` 一次确定后端，业务库与独立管理员认证库使用相同选择。程序化可传 `storageBackend`、`storageEnvironment`；测试专用 `storeFactory/adminAuthFactory` 可注入真正延迟的实现。
- `createStore` 的 `options` 原样传给 SQLite 实现，包括时钟、认证模式、模拟通知和平台默认联系信息。显式 `:memory:` 只适合隔离测试；实际应用仍指定持久路径。
- 没有 `.private` 文件自动加载、环境文件自动读取、运行密钥或 CloudBase SDK 依赖。原 local-server 的回环、Host 校验和 production 拒启继续生效。

## 接口与职责

`contracts.mjs` 的 `STORAGE_CAPABILITIES` 按 Merchant、Content、Media、Card、Lead、Notification、Platform 和 Operations 明确列出业务命令；扁平方法名及参数/结果保留，全部返回 Promise。使用 `await store.getProfile(...)`、`await store.publishCard(...)` 等，不暴露 SQL、连接或远程 transaction 回调。

SQLite Media 保留受权限保护的 BLOB 读写；云端 BlobStore 先上传不可变私有对象，再原子提交 PG 元数据，支持失败补偿、安全孤儿回收和上游 Range。现有 `local-backup.mjs` 仍是独立异步 SQLite 备份服务，不在应用启动时执行。

管理员持久操作 `login/requireSession/revoke/close` 异步；`readToken/checkOrigin/checkLoginAttempt/setCookie/clearCookie` 是同步 HTTP 或进程内操作。未配置管理员时仍拒绝登录和管理接口，不生成认证库；禁止把 Promise 当作已通过的会话。

每个门面的 `close()` 返回同一 Promise，先拒绝新调用，等待已经接受的操作结束，再关闭原实现一次；不会主动发起新的通知投递。服务停止会等待通知和两个持久层清理，启动中失败也等待已打开资源清理。

## 离线验证

在已预置 Node.js 24、Chrome 和可选 PGlite 依赖的测试机器上：

```powershell
$env:CARD_PGLITE_MODULE = '<预置的@electric-sql/pglite/dist/index.js完整路径>'
$allTests = @(rg --files tests -g '*.test.mjs')
node --import ./tests/support/offline-network.mjs --test --test-concurrency=1 @allTests
```

预加载器拒绝 Node 测试进程的非回环 TCP，只允许临时 HTTP/CDP 回环及本地 IPC。测试使用临时库、合成身份和模拟外发；不读取 `.private` 凭据。Windows 如未授予文件符号链接权限，该已有能力测试会按原逻辑跳过，结果须单列，不能称为全通过。预置 PGlite 可消除旧 PG 原型测试的依赖缺失跳过，它不代表 SHARED 网关已联调。

## 下一阶段凭据准备

下列格式供明确授权的目标环境验证使用。第二阶段最小探针已完成并清理；第三阶段仅实施传输/错误协议和基础schema，不导入业务数据。**持有凭据本身不等于授权创建其他资源或执行正式迁移**。

将 [公开模板](../../../docs/cloudbase-pg-verification.example.json) 复制为项目根目录下 `.private/cloudbase-pg-verification.json`，不要把真实值放进模板或聊天：

| 精确参数名 | 格式与来源 |
| --- | --- |
| `CARD_CLOUDBASE_ENV_ID` | 字符串 `ethnic-takin-d0ggi8k3n6caca438`；环境概览核对。 |
| `CARD_CLOUDBASE_REGION` | 字符串 `ap-shanghai`。 |
| `CARD_CLOUDBASE_BASE_URL` | 字符串 `https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com`；不加末尾 `/`，不附加 `/v1/rdb/rest` 或 `/rpc`。 |
| `CLOUDBASE_APIKEY` | 目标环境控制台「API Key 管理 / API Key 设置」中的**服务端 API Key**（`api_key`），完整原文字符串。不能用客户端 Publishable Key（`publish_key`）、微信 AppSecret、MCP OAuth token 或腾讯云 SecretKey 代替。 |

只有最后一项是需要从控制台取得的秘密。推荐为隔离验证单独创建有期限、可撤销的服务端 Key，权限较大，仅用于受控 Node 脚本。当前程序不读取这个文件；未来验证脚本只从明确指定路径读取，逐项检查环境/域名一致并脱敏日志。

HTTP 鉴权是 `Authorization: Bearer <CLOUDBASE_APIKEY>`；RPC URL 为 `<BASE_URL>/v1/rdb/rest/rpc/<rpcName>`，POST JSON。第二阶段探针已删除，第三阶段仅部署private辅助函数，不应通过HTTP调用已删除探针或尚未实现的业务RPC。

不需要数据库 Host、5432 端口、数据库账号密码、`DATABASE_URL`、腾讯云 SecretId/SecretKey 或小程序 AppSecret。API Key 授权使用前还要验证 JWT 角色为预期 `service_role`，并检查 RPC 内显式拒绝匿名/缺失角色，不能仅靠 `GRANT EXECUTE`。

官方依据：[HTTP/RPC 与权限限制](https://docs.cloudbase.net/database/postgresql/rpc)、[API Key 类型](https://docs.cloudbase.net/api-reference/webv3/api-key)、[PG 接入](https://docs.cloudbase.net/database/postgresql/initialization)。

## 8B-3 传输与错误协议边界

`cloudbase-pg/client.mjs` 接收显式配置、fetch实现及可信RPC描述符；导入/创建均不联网、不读取文件。生产业务registry本步为空，`createStore/createAdminAuth({backend:'cloudbase-pg'})`继续拒启。私有JSON只有主控明确执行的验证脚本读取，应用启动不自动加载。

错误协议为SQLSTATE `PT<HTTP状态>`，MESSAGE `CARD_ERROR_V1:{"code":"现有业务码","messageKey":"已登记静态变体"}`。SQL只接受固定tuple；客户端同时验证HTTP状态、`DATABASE_PTxxx`（或精确原始PTxxx）和tuple，才用现有 `MerchantStoreError` 构造器恢复原code/status/中文。DETAIL/HINT不参与解码，数据库原文不透传。媒体413/415、历史校验500保留；动态题目文案仍由现有Node校验产生，问卷切片需另补协议，不能先开放自由文本参数。

网关凭据401、缺失RPC404、原生约束235xx、未知/损坏协议、网络与超时统一为受控 `storage_backend_unavailable`/503，不能伪装成终端用户会话失效。仅保留格式合格的requestId及受控内部reason，不保留raw cause、响应、请求体、头或密钥。

单个总期限覆盖fetch、完整body、重试等待和解析；实际计数响应字节，描述符明确成功返回上限与结构。所有write只发1次；只有已证明无副作用并在可信registry登记的safe-read最多2次。业务错误、凭据错、metadata404、坏协议及超限不重试；operation_requests建表不代表写幂等已实现，提交后丢响应不能盲重发。

当前SHARED schema唯一迁移来源为 [cloudbase/migrations](../../../cloudbase/migrations/)；21应用表（card_app19、card_admin2）与card_meta迁移记录表分开计数。旧 `src/server/cloud/001-card-stage.sql` 是保留的历史TCP原型，不能用于当前部署。基础结构/权限核验和业务RPC/有效低权限JWT联调分别验收，见 [CloudBase基础层说明](../../../cloudbase/README.md)。

## 8B-5/B-6 显式业务夹具

`cloudbase-pg/business-runtime.mjs`导出`createCloudbasePgBusinessClient`和`createCloudbasePgBusinessFixture`，只接受显式client/配置/BlobStore/sender。组合63个方法，另3开发身份方法明确403策略拒绝；独立admin、actor/envelope ALS、生命周期及7条字节路径均有隔离契约。原identity fixture仍15项，生产空registry与两工厂拒启仍保留，不能据此改环境变量直接启用PG。

纯校验/快照/问卷/通知格式位于`storage/domain/`，SQLite继续原SQL/事务及本地BLOB。业务bus不暴露SQL/事务回调；发布未知结果不换canonical参数，通知密文和rateKey按同E完整输入冻结。媒体finalize派发后的4xx也不证明此前未提交，保留对象待8C权威reconcile；内存provider不代表真实云存储。真实私有字节、大内容原子协议和生产部署门槛见[业务验收与后续准备](../../../docs/cloudbase-pg-business-verification.md)。
