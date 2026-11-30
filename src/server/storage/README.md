# 异步存储接口（8B 第一阶段）

本阶段只接通 SQLite。原有 `openLocalMerchantStore` 和 `openLocalAdminAuth` 继续兼容直接调用；SQLite schema、事务、发布指纹、问卷、角色与 Cookie 算法保持。HTTP 入口现在通过异步接口访问持久数据。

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
- `cloudbase-pg` 已被识别，但适配器尚未实现：返回 `storage_backend_unavailable`，不创建本地库/目录、不联网、不回退 SQLite。现在设置它不能启动云端应用。
- `startLocalMerchantServer` 一次确定后端，业务库与独立管理员认证库使用相同选择。程序化可传 `storageBackend`、`storageEnvironment`；测试专用 `storeFactory/adminAuthFactory` 可注入真正延迟的实现。
- `createStore` 的 `options` 原样传给 SQLite 实现，包括时钟、认证模式、模拟通知和平台默认联系信息。显式 `:memory:` 只适合隔离测试；实际应用仍指定持久路径。
- 没有 `.private` 文件自动加载、环境文件自动读取、运行密钥或 CloudBase SDK 依赖。原 local-server 的回环、Host 校验和 production 拒启继续生效。

## 接口与职责

`contracts.mjs` 的 `STORAGE_CAPABILITIES` 按 Merchant、Content、Media、Card、Lead、Notification、Platform 和 Operations 明确列出业务命令；扁平方法名及参数/结果保留，全部返回 Promise。使用 `await store.getProfile(...)`、`await store.publishCard(...)` 等，不暴露 SQL、连接或远程 transaction 回调。

当前 Media 能力仍调用 SQLite 的受权限保护 BLOB 读写；云端 BlobStore 和 PG 业务 RPC 留到后续阶段。现有 `local-backup.mjs` 是独立异步 SQLite 备份服务，不因门面抽离改成 PG 备份实现，也不在应用启动时执行。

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

下一阶段先做本地隔离 RPC 演练，不需要云端凭据。之后若另行授权验证目标环境 HTTP / RPC，再准备以下文件；**取得凭据不等于授权创建表、RPC 或存储桶**。

将 [公开模板](../../../docs/cloudbase-pg-verification.example.json) 复制为项目根目录下 `.private/cloudbase-pg-verification.json`，不要把真实值放进模板或聊天：

| 精确参数名 | 格式与来源 |
| --- | --- |
| `CARD_CLOUDBASE_ENV_ID` | 字符串 `ethnic-takin-d0ggi8k3n6caca438`；环境概览核对。 |
| `CARD_CLOUDBASE_REGION` | 字符串 `ap-shanghai`。 |
| `CARD_CLOUDBASE_BASE_URL` | 字符串 `https://ethnic-takin-d0ggi8k3n6caca438.api.tcloudbasegateway.com`；不加末尾 `/`，不附加 `/v1/rdb/rest` 或 `/rpc`。 |
| `CLOUDBASE_APIKEY` | 目标环境控制台「API Key 管理 / API Key 设置」中的**服务端 API Key**（`api_key`），完整原文字符串。不能用客户端 Publishable Key（`publish_key`）、微信 AppSecret、MCP OAuth token 或腾讯云 SecretKey 代替。 |

只有最后一项是需要从控制台取得的秘密。推荐为隔离验证单独创建有期限、可撤销的服务端 Key，权限较大，仅用于受控 Node 脚本。当前程序不读取这个文件；未来验证脚本只从明确指定路径读取，逐项检查环境/域名一致并脱敏日志。

HTTP 鉴权是 `Authorization: Bearer <CLOUDBASE_APIKEY>`；RPC URL 为 `<BASE_URL>/v1/rdb/rest/rpc/<rpcName>`，POST JSON。`rpcName` 需对应后续另行授权创建/选定的**隔离验证函数**，不能随意填业务函数名；目前未创建测试 RPC，不应预期立刻调用成功。

不需要数据库 Host、5432 端口、数据库账号密码、`DATABASE_URL`、腾讯云 SecretId/SecretKey 或小程序 AppSecret。API Key 授权使用前还要验证 JWT 角色为预期 `service_role`，并检查 RPC 内显式拒绝匿名/缺失角色，不能仅靠 `GRANT EXECUTE`。

官方依据：[HTTP/RPC 与权限限制](https://docs.cloudbase.net/database/postgresql/rpc)、[API Key 类型](https://docs.cloudbase.net/api-reference/webv3/api-key)、[PG 接入](https://docs.cloudbase.net/database/postgresql/initialization)。
