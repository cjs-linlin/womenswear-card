# PostgreSQL 上线准备

`001-card-stage.sql` 是独立的数据库基础迁移，当前应用仍通过本机 SQLite 运行。SQL 由隔离验证库的迁移所有者一次执行。回归使用内存 PostgreSQL 和合成数据。

- 邀请码通过摘要定位，同一事务检查有效期、账号状态并完成微信身份绑定和核销。
- 发布和同步以模板为范围。普通发布保留原发布版本，同步只切换同一模板的有效名片。组合外键阻止跨账号或跨模板引用。重试发布由服务端沿用同一名片凭据对应的摘要。
- 留言、联系授权和通知任务在同一事务写入。授权绑定访客、名片和当前发布版本，重复提交复用同一留言。通知任务仍需云端调度及投递实现。
- 表默认启用行级安全且未向公共角色授权。所有特权函数也会核对数据库调用角色。适配器以专用 `card_stage_runtime` 角色通过 PostgreSQL 协议连接，只授予指定函数的执行权限。应用服务器从可信微信上下文提取身份，生成并散列名片凭据及访客凭据。

### 本机验证

已用 Node.js v24 与 `@electric-sql/pglite@0.5.17` 执行。依赖安装在工作区外时，用绝对模块文件路径运行。

```powershell
$env:CARD_PGLITE_MODULE = '<PGlite 安装目录>/node_modules/@electric-sql/pglite/dist/index.js'
node --test tests/server/cloud-stage.test.mjs
```

### 接入条件

云端连接、微信登录和 API 映射、完整资料和展示内容迁移、对象存储以及通知调度仍需在实际环境联调。服务端构造公开和私有快照，前端只通过受控接口访问。正式连接前在实际 CloudBase 环境核验网络可达性、分离的迁移角色和运行角色、匿名拒绝、备份恢复及账单。

保留 `card_stage` 为私有 schema。CloudBase 的 RPC 文档说明网关目前没有将 `GRANT EXECUTE` 作为调用拦截条件。验证过的直连角色和实际 Data API 入口需分别验收。 [CloudBase PostgreSQL 连接方式](https://docs.cloudbase.net/database/postgresql/connecting-to-postgresql) · [CloudBase RPC 安全约束](https://docs.cloudbase.net/database/postgresql/rpc)
