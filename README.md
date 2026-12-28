# 生图工作台

## 项目简介

本地独立的多图参考 AI 生图工作台。面向固定几类日常出图需求，通过「点选预设新增出图 + 复用历史成图作为参考图参数 + 常驻资产库（模特等）」快速完成生图。

本项目为全新独立项目，不复用、不改动 `Projects/画布演示工作台`、`Projects/草稿箱` 及其他已有项目。

## 当前阶段

P1–P4（T01–T11）已完成（2026-12-24），并完成 D10 增强：本地服务与启动器、原子存储与损坏回退、三栏前端壳与 Token、设置与 DPAPI 密钥、预设与分类管理、资产库（上传/缩略图/改名/切分类/删除/放大预览）、左栏任务装配与参考图槽位、4 平台渠道适配器、轻量并发生成池（默认 3 并发、可配 1–4、超出排队、提交即解锁、每任务独立取消、阶段耗时日志与读秒、失败卡重试/参数装回左栏/忽略、刷新恢复占位卡）、中栏历史图池（会话/导入原图/参数快照/复刻/灯箱/下载/删除）、OpenAI 兼容生图超时可配（60–600s，默认 360s）。已用 `MockTransport` 与本地 loopback mock 渠道完成自动化与浏览器全链路验证，**尚未调用真实付费 API**；真实渠道调用待用户授权配 Key 手工验收，随后进入 P5（T12 快捷润色 → T13 收尾 → T14 全量测试与文档）。

需求与交互基线见 `design/prototype.html`（需求 v1 / 原型 v2 已定稿），技术方案与开发计划见 `docs/development-plan.md`，验证截图见 `docs/evidence/p1-p2/`、`docs/evidence/p3-p4/` 与 `docs/evidence/p4-concurrency/`。

## 使用说明

### 运行环境

- Windows 10/11，Python 3.14（已验证 3.14.2）
- 依赖已锁定在 `requirements.txt`（FastAPI 0.139.0 / uvicorn 0.49.0 / httpx / Pillow / python-multipart / pywin32 / pytest）

```bash
pip install -r requirements.txt
```

### 启动

双击 `start.bat`，或命令行：

```bash
python src/run.py
```

启动器会自动寻找空闲端口、生成会话令牌，并尝试用 Edge/Chrome 的 `--app` 应用窗口打开；找不到时回退默认浏览器。可选参数：`--port 8765`、`--data-dir D:\path`、`--no-browser`。

### 数据目录

- 默认：`%LOCALAPPDATA%\ShengTuWorkbench`，可用环境变量 `ST_DATA_DIR` 或 `--data-dir` 覆盖。
- 结构：`data/{presets,library,history,settings,secrets}.json`、`images/originals`（历史图/资产/本地参考图原图）、`images/thumbs`、`images/refs/<historyId>/`（生成时参考图缩略快照）、`backups/<name>/`（保留最近 6 份）、`trash/`（被删除的资产与历史原图）、`logs/app.log`。
- 设置页提供「打开数据目录」按钮，可直接取原图或手动备份。
- API Key 使用 Windows DPAPI 加密保存在 `secrets.json`（Linux 容器使用 `cryptography` Fernet 加密，主密钥来自环境变量 `ST_SECRET_KEY`），文件权限 `600`，页面不回显明文，不写入日志。

### 云端内嵌与容器部署（`/admin/studio`）

- 子路径：环境变量 `ST_BASE_PATH=/admin/studio` 时，页面、静态资源与 `/api/*` 全部挂载到 `/admin/studio/` 下；前端 `api.js` 与后端返回的图片 URL 自动带前缀。
- 鉴权：`ST_CLOUD_MODE=1` + `ST_INTERNAL_TOKEN`（≥16 字符）时，除 `GET {BASE_PATH}/healthz` 外所有入口都要求请求头 `X-Studio-Internal-Token`；登录态由前置 `card-serve` 统一校验，代理必须剥离客户端传入的该请求头后再注入服务端令牌。云端不再注入页面令牌、不下发 `st_session` Cookie，也不限制 Origin 为本机。
- iframe：响应头 `Content-Security-Policy: frame-ancestors 'self'`，不设置 `X-Frame-Options: DENY`，可被同源 `https://card.zisen.work/admin/` 嵌入。
- 云端模式禁用「打开数据目录」；数据统一落 `/data`（`ST_DATA_DIR=/data`）。
- 部署文件：`deploy/cloud/Dockerfile`（`ARG PIP_INDEX_URL`、非 root uid 1000、healthcheck）、`deploy/cloud/docker-compose.yml`（`env_file` 使用 `format: raw`、仅绑定 `127.0.0.1:18090`、`mem_limit: 1536m`）、`deploy/cloud/.env.example`。

#### 预留内部接口（均需 `X-Studio-Internal-Token`）

- `POST /admin/studio/api/ai/garment-name`：AI 识图写名称。支持 JSON `{"historyId":"h-..."}` 读取历史成片原图，或 multipart 上传 `file`；使用设置中的辅助渠道 Key、`helperModel` 与 `helperEndpoint`（OpenAI 兼容，自动拼接 `/chat/completions`），返回 `{ok,name,sellingPoint,elapsedMs}`。
- `GET /admin/studio/api/internal/outputs?kind=generated|imported|all&limit=50&offset=0`：历史成片只读列表（含 `id/kind/presetName/prompt/size/width/height/channelName/model/createdAt/sha256/byteLength/imageUrl/thumbUrl`，倒序分页，`limit` 上限 200）。
- `GET /admin/studio/api/internal/outputs/{historyId}/image?variant=original|thumb`：读取历史成片原图或缩略图（只读，防路径穿越）。

测试：`python -m pytest -q`（当前 113 passed）。

### 使用流程

1. **设置**：选择默认渠道、填写默认模型 ID 与各渠道接口地址/API Key，点「测试连接」（只调用 `/models` 探针，不出图不计费）；「识图 / 文案 AI（独立配置）」同样提供「测试连接」，优先使用页面已填写但未保存的接口地址/Key，留空则用已保存的识图配置（三项全空时回退旧辅助配置），同样只调用 `/models` 探针；可调「并发生成上限（1–4，默认 3）」与「自定义 OpenAI 兼容生图超时（60–600 秒，默认 360）」。
2. **左栏装配**：点「+ 新增出图」选预设（自动带入提示词、尺寸与可选渠道覆盖）；也可在预设管理弹窗中编辑/删除/新增预设；尺寸支持 5 组 2K 比例及「自定义」原样透传；参考图槽位可从右栏资产、中栏历史点击追加（自动去重高亮），也可拖入本地图片或直接粘贴（上限 14 张，可拖拽调序、删除）。
3. **生成（轻量并发）**：点击「生成」拿到任务号后约 0.8 秒左栏即解锁，可继续切预设/改参考图并发下一张；中栏顶部并行显示所有占位卡（`生成中 · 已等待 Ns` / `排队中 · 第 N 位`），每张可单独「取消」；刷新页面会自动恢复占位卡与读秒。成功后自动进入当前会话历史图池；失败显示失败卡（脱敏原因 +「重试」+「参数装回左栏」+「忽略」），不影响其他并发任务。
4. **中栏历史**：第一行「当前会话 / 全部历史」切换（控范围）、新建会话、导入本地原图（标记「导入原图」）；第二行为预设筛选胶囊（`全部` 默认 + 预设管理里的全部预设 + 有导入原图时的 `导入原图`，各带数量，可横向滚动），与预设管理同步新增，**仅筛选中栏显示的历史图、不改动左栏当前预设**；两层叠加筛选。卡片缩略图完整显示（`contain` 不裁剪），缩略图右上角「+」一键加入左栏参考图，点击缩略图/卡片其他区域放大预览（灯箱内也可「作为参考图」），卡片操作「添加」加入参考图、其余为「参数」「复刻」（仅回填不自动生成）「下载」，按住可手动删除；左栏参考图卡片点击缩略图或「放大」可放大预览；右栏资产卡片缩略图右上角「+」一键加入参考图，点击缩略图放大预览，操作「添加」加入参考图、「管理」改名/换分类/删除。

支持的渠道：自定义 OpenAI 兼容（generations / edits）、火山方舟、MiniMax、硅基流动；模型 ID 自由填写原样透传，不设白名单。每次生成在 `logs/app.log` 记录阶段耗时（`queue_ms` 排队 / `request_ms` 上游等待 / `download_ms` 下载 / `save_ms` 本地落盘 / `total_ms` 总耗时，不含 Key）。

### 测试

```bash
python -m pytest -q
```

当前 113 个用例全部通过。自动化测试全部使用临时 `ST_DATA_DIR` 隔离目录与 `MockTransport` / 本地 loopback mock 服务，不触碰真实数据目录，不调用任何真实付费外部 API。

## 目录说明

- `docs/development-plan.md`：技术方案、架构、数据落盘、API 草案、开发阶段与任务状态、批次进展记录。
- `docs/evidence/p1-p2/`、`docs/evidence/p3-p4/`、`docs/evidence/p4-concurrency/`：各批次浏览器走查截图（1440×900，隔离数据目录 + loopback mock 渠道）。
- `design/prototype.html`：已定稿低保真交互原型 / 需求基线。
- `src/server/`：FastAPI 服务（config、errors、store、settings、presets、library、history、jobs、app）。
- `src/server/providers/`：4 平台渠道适配器与探针（请求构造、响应解析、错误脱敏）。
- `src/run.py`：本地启动器。
- `src/static/`：零构建前端（`index.html`、`tokens.css`、`styles.css`、`js/`）。
- `tests/`：pytest 测试（存储故障注入、设置与 DPAPI、预设/分类/资产 API、渠道适配器、生成任务与历史、启动器、前端资源契约）。
