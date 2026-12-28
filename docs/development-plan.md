# 开发规划

## 项目及本轮范围

- **项目**：生图工作台（本地独立多图参考 AI 生图工作台）
- **本轮范围**：完整规划（01 技术调研 → 07 定稿）。覆盖运行形态选型、整体架构、数据落盘、生图渠道协议、P1–P5 开发阶段与 T01–T14 任务拆解。
- **项目边界**：全新独立项目；不复用、不改动 `Projects/画布演示工作台`、`Projects/草稿箱` 及其他已有项目。`Projects/草稿箱` 仅作只读协议参考。

## 方案版本与当前开发状态

- **方案版本**：规划 v1（2026-12-24 确认）
- **当前状态**：P1–P4（T01–T11）已完成并通过自动化测试与浏览器全链路走查（2026-12-24）；同日按用户拍板完成 D10 增强（轻量并发池 3/可配 1–4 + 提交即解锁、阶段耗时日志与读秒、OpenAI 兼容超时默认 360s 可配 60–600s）。真实渠道调用待用户授权配 Key 后手工验收，随后进入 P5（T12–T14）收尾
- **需求版本**：v1（已确认）
- **原型版本**：v2（已确认，低保真交互原型）

## 用户确认的版本、日期及来源

| 项目 | 确认版本 | 确认日期 | 来源 |
| --- | --- | --- | --- |
| 需求理解（01 产品概要 / 02 核心功能模块 / 03 业务流程图 / 04 待确认事项） | v1 | 2026-12-24 | 对话中用户明确确认 |
| 低保真交互原型 `design/prototype.html` | v2（含中栏历史卡片压缩） | 2026-12-24 | 对话中用户明确确认 |
| 开发规划（本方案） | v1 + 2 项补充（打开数据目录、自定义尺寸透传） | 2026-12-24 | 对话中用户明确确认 |

### 确认补充项（2026-12-24，纳入正式范围）

1. **设置页「打开数据目录」按钮**：默认数据目录为 `%LOCALAPPDATA%\ShengTuWorkbench`（支持 `ST_DATA_DIR` 环境变量覆盖）；设置页显示当前数据目录路径并提供「打开数据目录」按钮，调用系统文件管理器打开该目录，便于日常直接取原图或手动备份。
2. **自定义尺寸透传**：尺寸选择在保留默认 2K 比例映射（`1:1`、`4:3`、`16:9`、`3:4`、`9:16`）的同时，保留「自定义」输入项；自定义值原样透传给渠道的尺寸参数，不因未知格式在本地硬拦截（仅做非空、长度上限与控制字符校验），由渠道自行判断并返回结果。
3. **参考图上限**：统一为 14 张（全渠道一致，不自动丢图）。

## 已确认的需求基线、原型、设计及运行环境

- **需求与交互基线**：`design/prototype.html` 内嵌 `<script type="application/json" id="requirements-baseline">`，当前 `status: finalized`，`requirementsVersion: v1`，`prototypeVersion: v2`，两次确认均为 `confirmed`（2026-12-24）。
- **视觉基线**：跳过独立 UI 设计阶段；沿用原型中的极简浅灰白卡片风与 CSS Token（画布 `#F1F2F4`、面板 `#FFFFFF`、主按钮 `#141416`、选中 `#2563EB`、圆角与间距变量等）。原型 CSS 即为 Token 参照，正式实现统一抽为 `static/styles/tokens.css`。
- **Pen 设计稿 / 组件库**：不适用（用户明确跳过 `03 UI 设计`）。
- **只读参考（不改动）**：`Projects/草稿箱`：
  - `docs/text-to-image-text-ai.md`（协议与修复记录）
  - `src/native/image_platforms.py`（四类渠道默认值、2K 尺寸映射、参考图上限 14）
  - `src/native/volcengine_images.py`（端点规范化、payload、multipart、探针、超时、错误脱敏）
  - `src/native/openai_text.py`（提示词助手 `/chat/completions` 语义）
  - `src/native/app_settings.py`（Windows DPAPI 凭据存储）
  - `src/native/storage.py`（`tmp + fsync + os.replace` 原子写与 Windows 重试）
- **实际运行环境（已核实）**：Windows 11 本机；Python 3.14.2；已安装 `fastapi 0.139.0`、`uvicorn 0.49.0`、`httpx 0.28.1`、`Pillow 12.3.0`、`win32crypt`、`pytest 9.1.1`、`playwright`（Python）；Node v24.15.0（本项目不需要）。本机另有 ego-browser 可用于 E2E 走查。

---

## 1. 技术选型

**软件如何运行**：本机启动 Python 单进程 FastAPI 服务（仅监听 `127.0.0.1` 随机端口，带会话令牌）；启动器用 Edge/Chrome 应用窗口模式打开工作台页面，无构建步骤，前端为静态 HTML/CSS/ES Modules。不依赖外部服务器，不依赖数据库；仅生图/提示词润色时访问用户配置的外部 HTTPS 生图 API（付费，由用户自行配置 Key）。

**数据位置**：默认 `%LOCALAPPDATA%\ShengTuWorkbench`，可用环境变量 `ST_DATA_DIR` 覆盖；图片原图与缩略图独立文件落盘，元数据为扁平 JSON（详见第 2 节）。API Key 经 Windows DPAPI 加密后存放，明文不落盘、不进日志、不进导出。

**使用与维护成本**：一次双击启动；无 npm 构建、无数据库、无打包流程；依赖均为本机已安装的常见 Python 包。日常迭代只需改 `static/` 或 `server/` 并重启服务。

| 决策 | 已确认的方案与版本 | 选择依据与证据 | 备选及未采用原因 | 不足及风险 |
| --- | --- | --- | --- | --- |
| 运行形态 | Python FastAPI + 零构建前端 + 浏览器应用窗口模式 | 原型即 HTML，可最大限度沿用交互与 Token；Python 后端直接复用草稿箱已验证的协议/DPAPI/原子写经验；本机 FastAPI 0.139.0、uvicorn 0.49.0 已安装；后续 Canvas 标注改图可用 HTML5 Canvas/SVG 叠加 | ① PySide6 原生：UI 迭代慢、还原三栏卡片成本高、Canvas 自绘成本高（草稿箱已验证其维护成本）；② PySide6 + WebView 混合：两套栈、调试复杂 | 多一个本地 HTTP 服务（仅 loopback）；依赖本机浏览器（Windows 11 必有 Edge，可回退默认浏览器）；无系统托盘（v1 不做） |
| 后端框架 | FastAPI 0.139.0 + uvicorn 0.49.0（Python 3.14.2，单进程） | 本机已装；路由/校验/OpenAPI 友好；异步任务与轮询模型天然适配 | Flask（同步为主、校验弱）；纯标准库 http.server（手写路由与校验成本高） | 需在 Python 3.14 上做 T01 启动实测；锁定当前版本 |
| HTTP 客户端 | httpx 0.28.1（AsyncClient） | 异步、multipart、细粒度超时、可流式下载；便于用 `MockTransport` 离线测试 | requests（同步，会占线程）；urllib（multipart 手写成本高） | 大请求/响应需显式限流限大小 |
| 前端 | 原生 HTML + CSS Token + ES Modules，无构建（无需 npm） | 用户要求零构建；迭代最快；原型直接延续 | React/Vite（引入构建链，违背“零构建”与维护成本要求） | 需靠模块划分与测试约束可维护性（前端拆 api/state/views/modals 模块） |
| 图片处理 | Pillow 12.3.0 | 已装；格式校验、读取宽高、生成缩略图 | 浏览器端缩略图（后端仍需校验格式与尺寸） | 大图解码需限制像素（参照草稿箱上限） |
| 密钥存储 | Windows DPAPI（`win32crypt.CryptProtectData`）+ 按渠道独立熵，存 `secrets.json` 密文 | 与草稿箱一致；仅当前 Windows 用户可解密 | 明文 JSON（不安全）；环境变量（易泄漏、不便多平台多 Key） | 换机/换用户需重新录入 Key；需文档说明 |
| 数据存储 | 扁平 JSON（每类一个文件）+ 原图/缩略图独立文件；`tmp + flush + fsync + os.replace` 原子写；保留最近有效备份 | 用户要求本地文件持久化、防损坏；数据量个人级；无数据库依赖；沿用草稿箱原子写经验 | SQLite（引入 schema 迁移与二进制依赖，需求未要求复杂查询） | 大数据量时全量重写 JSON，但个人规模可接受；并发写需单进程锁 |
| 生成任务模型 | 后端内存 Job 并发池（默认 3 并发、设置可配 1–4，超出排队 queued，FIFO 自动出队）+ 前端轮询 `GET /api/jobs`（活跃 + 近期失败）与 `GET /api/jobs/{id}` | 上游出图 30–50s+ 是常态，串行等待浪费体验；并发池支持提交即解锁、多占位卡独立取消、刷新恢复读秒；各任务异步等上游，仅落盘写入 `history.json` 时串行锁 + 原子写 | 前端直接长请求（刷新/断网易误判，无法取消）；无上限并发（触发网关限流） | 服务重启后内存 Job 状态丢失；成功记录已落盘不受影响；并发上限可在设置页调低防限流 |
| 本地服务安全 | 仅绑定 `127.0.0.1` + 随机端口 + 每会话令牌（自定义请求头）+ 校验 `Origin`/`Host` + 禁止通配 CORS | 防止本机其他网页跨站调用本地接口 | 不鉴权（局域网/恶意网页可调用） | 令牌通过启动器注入页面（同源静态脚本读取），不写入日志 |
| 开源资源 | FastAPI（MIT）、uvicorn（BSD-3-Clause）、httpx（BSD-3-Clause）、Pillow（HPND）、pytest（MIT）；均为本机已装包，直接复用，不引入新包 | 许可证宽松、成熟；无新增依赖审批成本 | 无 | 版本改动前需回归测试 |

**协议（只读参照草稿箱已验证实现，不修改原项目）**

| 渠道 | 文生图 | 多图参考 | 关键细节 |
| --- | --- | --- | --- |
| 自定义 OpenAI 兼容 | `POST {base}/images/generations`，JSON `{model,prompt,n:1,size}` | `POST {base}/images/edits` multipart：`model`、`prompt`、`n=1`、`size`；单图 `image`，多图 `image[]`；仅 PNG/JPEG/WEBP，最多 14 张 | BASE_URL 为裸域名自动补 `/v1`；显式以 `/images/generations` 或 `/images/edits` 结尾则原样换算；默认 2K 尺寸映射 `1:1→2048x2048`、`4:3→2048x1536`、`16:9→2560x1440`、`3:4→1536x2048`、`9:16→1440x2560`；自定义尺寸原样透传 |
| 火山方舟 | `POST /api/v3/images/generations` JSON，图片 dataURL 放 `image`（多图为数组） | 同左 | `response_format=b64_json`、`watermark=false`、按比例计算尺寸；自定义尺寸原样透传 |
| MiniMax | `POST /v1/images/edits` JSON，`images:[{image_url:dataURL}]` | 同左 | `response_format=url`、`n=1`；参考图 128–8192 像素且长宽比 ≤4:1；超时 600s |
| 硅基流动 | `POST /v1/images/generations` JSON，`image`/`image2`… 字段 | 同左 | 请求头 `X-Enable-Watermark: 0`；显式比例转 `image_size`；自定义尺寸原样透传 |

通用协议规则：
- 模型 ID 为自由文本（≤256 字符、无控制/空白字符），**不设白名单**，原样透传给渠道；平台返回的错误（不支持该模型等）原样脱敏展示。
- 超时：自定义 OpenAI 兼容生图 POST 总超时**默认 360s**（设置页可配 **60–600s** 整数；左栏/预设渠道实际为 OpenAI 兼容时使用该值）；火山方舟/硅基流动 180s；MiniMax 600s；不再使用 30s 空闲超时截断慢出图；探针 GET 30s；下载 30s；**付费生图请求不自动重试**（用户手动重试）。
- 阶段耗时日志：每次生成结束写一行脱敏日志 `generate <outcome> job=… channel=… [history=… refs=…] [code=…] queue_ms=… request_ms=… download_ms=… save_ms=… total_ms=…`（不含 Key），用于区分排队 / 上游等待 / 下载 / 本地落盘耗时。
- 探针：自定义 OpenAI 兼容优先 `GET {base}/models`；返回 404/405、无效 JSON 或缺模型列表时提示「服务可达，该平台未提供模型列表接口，鉴权未确认」，不判失败；401/403 判鉴权失败；探针不触发生成。
- 响应兼容 `data[0].b64_json` 与 `url`；URL 下载限制大小与超时；错误只提取结构化 `error/message/code` 并脱敏，不记录完整响应/请求头。
- 提示词辅助：独立配置 OpenAI 兼容 `/chat/completions` 端点与模型，API Key 可留空（留空时不带 `Authorization`）。
- 上传与请求边界：单图 ≤30MiB、参考图总大小 ≤96MiB、像素上限 36MP（参照草稿箱）；JSON 响应/请求体均设上限。
- **尺寸规格模型**：尺寸值可为预设比例键（如 `4:3`）或自定义原样字符串；预设/左栏选择「自定义」时，后端仅校验非空、长度（≤64）与无控制字符，其余格式原样透传给渠道。

---

## 2. 整体架构

### 架构图

```mermaid
flowchart LR
    subgraph Browser["本机浏览器 / 应用窗口（零构建前端）"]
        UI["三栏工作台 UI<br/>左栏任务 · 中栏历史 · 右栏资产"]
        MOD["弹窗 / Lightbox / Toast"]
        STORE["前端状态与 API 客户端"]
        FUT["未来：Canvas 标注层<br/>（红箭头圈选改图）"]
        UI --> STORE
        MOD --> STORE
        FUT -. 后续接入 .-> STORE
    end

    subgraph Server["本机 FastAPI 服务（127.0.0.1，单进程 + 会话令牌）"]
        API["HTTP API 层<br/>/api/*"]
        SVC["业务服务层<br/>预设 · 资产库 · 历史/会话 · 任务参数 · 提示词"]
        JOB["生成任务管理器<br/>单任务 · 状态/取消 · 超时"]
        ADP["渠道适配器<br/>OpenAI兼容 · 火山方舟 · MiniMax · 硅基流动"]
        SEC["设置与密钥<br/>明文配置 + DPAPI 密文"]
        STO["存储层<br/>原子 JSON 写 · 不可变图片 ID · 备份"]
        API --> SVC
        API --> JOB
        JOB --> ADP
        SVC --> STO
        SVC --> SEC
        JOB --> STO
    end

    subgraph Disk["本机数据目录（默认 %LOCALAPPDATA%\\ShengTuWorkbench，可用 ST_DATA_DIR 覆盖）"]
        JSON["presets.json / library.json /<br/>history.json / settings.json / secrets.json"]
        IMG["images/originals · images/thumbs · images/refs"]
        BAK["backups/ 最近有效副本"]
        LOG["logs/ 脱敏日志"]
    end

    subgraph Ext["外部生图服务（HTTPS）"]
        P1["自定义 OpenAI 兼容"]
        P2["火山方舟"]
        P3["MiniMax"]
        P4["硅基流动"]
        H["提示词辅助模型<br/>/chat/completions"]
    end

    STORE <-->|"JSON / multipart / 图片 GET"| API
    ADP --> P1 & P2 & P3 & P4
    SVC --> H
    STO --> JSON & IMG & BAK & LOG
```

### 模块职责与边界

| 模块 | 职责及边界 | 输入与输出 | 依赖 | 如何独立验证 |
| --- | --- | --- | --- | --- |
| 前端工作台（`static/`） | 三栏界面、预设/资产/历史/设置弹窗、下拖/粘贴/剪贴板、Lightbox、下载、参考图槽位 | 调用 `/api/*`，展示服务端状态 | 前端状态层 | ego-browser 走查 + 截图基线 |
| 前端状态层 | 请求封装、生成状态轮询、冲突/失败提示、会话视图切换 | JSON | HTTP API | 逻辑测试 + E2E |
| 启动器（`run.py` / `start.bat` / `.vbs`） | 选择空闲端口、生成会话令牌、启动 uvicorn、打开应用窗口、单实例检查 | 进程与窗口 | 后端 | 冷启动脚本断言 + 手工 |
| API 层（`server/app.py`） | 路由、请求校验、loopback/Origin/令牌校验、错误码归一、静态文件托管 | HTTP | 服务层 | pytest TestClient |
| 预设与任务服务 | 预设 CRUD、会话、参数解析（全局默认 → 预设覆盖 → 临时切换）、自定义尺寸保留 | JSON | 存储层 | pytest |
| 资产库/历史服务 | 不可变资产与历史元数据、上传/缩略图/改名/分类/删除、导入原图、复刻数据、参考快照 | multipart + JSON | 存储层 | pytest + 文件断言 |
| 生成任务管理器 | 单任务互斥、状态机（preparing/running/succeeded/failed/cancelled）、取消、超时 | Job 状态 | 渠道适配器、存储层 | 注入 fake 适配器 + 慢响应/失败用例 |
| 渠道适配器（`server/providers/`） | 端点规范化、请求构造（JSON/multipart）、尺寸映射/自定义透传、响应解析（b64_json/url）、错误脱敏、探针 | 外部 HTTP | httpx | `MockTransport` + 本地 loopback mock |
| 设置与密钥 | 非敏感配置读写；DPAPI 加解密；返回 `hasKey`；数据目录路径与「打开数据目录」；脱敏日志 | JSON / 系统调用 | 存储层、win32crypt | 隔离临时目录 + DPAPI 往返测试 |
| 存储层（`server/store.py`） | 原子写、备份、损坏回退、不可变 ID、串行锁、图片落盘/读取 | 文件 | Pillow | 故障注入 pytest |
| 提示词辅助（`server/prompt_ai.py`） | `/chat/completions` 客户端、润色 | JSON | httpx、设置 | mock 测试 |
| 未来 Canvas 标注（未实现） | 前端 Canvas/SVG 标注层 + 标注数据接口（存储于任务/历史记录）；不进入本轮范围 | 图像坐标 + 标注 JSON | 前端扩展、历史服务 | 后续单独规划 |

### 数据与接口

**数据目录结构**

```text
<数据目录>（默认 %LOCALAPPDATA%\ShengTuWorkbench，ST_DATA_DIR 可覆盖）
  data\
    presets.json     # {version, presets:[{id,name,prompt,size,channelOverride,modelOverride,createdAt,updatedAt}]}
    library.json     # {version, categories:[...], assets:[{id,name,category,file,thumb,width,height,sha256,createdAt}]}
    history.json     # {version, sessions:[...], items:[{id,sessionId,kind,presetName,prompt,size,channelId,channelName,model,refs:[...],file,thumb,width,height,createdAt}]}
    settings.json    # 渠道端点/默认渠道/默认模型/提示词辅助模型/并发生成上限 maxConcurrentJobs(1–4，默认 3)/自定义 OpenAI 兼容超时 openaiTimeoutSeconds(60–600，默认 360)（无明文 Key）
    secrets.json     # 各渠道 DPAPI 密文（独立熵），只存密文
  images\
    originals\<id>.<ext>      # 历史原图 / 资产原图，不可变
    thumbs\<id>.jpg           # 列表缩略图
    refs\<historyId>\<n>.jpg  # 生成时的参考图缩略快照
  backups\                    # 每份 JSON 最近 N 个有效版本 + 被替换的坏文件原样副本
  trash\                      # 被删除资产（可配置立即删除）
  logs\app.log                # 脱敏日志
```

**数据规则**
1. **不可变 ID**：历史图 `h-<uuid>`、资产 `a-<uuid>`，文件名即 ID；历史图与资产内容不可覆盖，新版本以新 ID 表达。
2. **原子写**：JSON 与图片先写同目录 `.tmp` → `flush` + `os.fsync` → `os.replace`（Windows 遇 `PermissionError` 重试，参照草稿箱 6 次、20ms 递增）；写前 Schema 校验；写前把上一版放入 `backups/`。
3. **损坏回退**：读取时 JSON 解析/Schema 校验失败 → 回退最近有效备份，UI 显示「文件异常」横幅；不覆盖坏文件、不静默丢数据。
4. **引用不断链**：历史记录参考图保存 `{kind, sourceId, label, thumbSnapshot, missing}`；源资产/历史被删后记录仍保留快照与缺失标记，复刻时明确提示。
5. **删除**：预设删除不影响历史快照；资产删除为元数据删除 + 文件移入 `trash/`；提供手动清理历史入口（默认不自动清理）。
6. **写入顺序**：生成成功先落原图→缩略图（fsync）→再原子追加 `history.json`；崩溃只会留下无引用的图片文件，不会产生指向缺失图片的历史记录。
7. **并发**：单进程内 `asyncio.Lock` 串行化写操作；同一时刻仅允许一个生成任务，进行中拒绝新提交。

**主要 API 草案**

- `GET /api/state`：预设、分类、资产、会话、历史、渠道配置（仅 `hasKey`，无明文 Key）、数据目录路径
- `POST /api/presets`、`PUT /api/presets/{id}`、`DELETE /api/presets/{id}`
- `POST /api/categories`、`PATCH /api/categories/{name}`、`DELETE /api/categories/{name}`（含资产时拒绝删除）
- `POST /api/assets`（multipart：`file`、`name`、`category`）、`PATCH /api/assets/{id}`、`DELETE /api/assets/{id}`
- `POST /api/history/import`（导入原图，multipart）、`DELETE /api/history/{id}`（手动清理）
- `POST /api/sessions`（新建会话）
- `POST /api/generate` → `{job}`（提交即入队，可能有活跃槽位直接 preparing/running，否则 queued）；`GET /api/jobs` → `{jobs}`（活跃 queued/preparing/running + 近期未忽略失败任务，含 `summary`，失败任务含可重试的 `task` 快照，用于刷新恢复占位卡与失败卡）；`GET /api/jobs/{jobId}`；`POST /api/jobs/{jobId}/cancel`；`POST /api/jobs/{jobId}/dismiss`（忽略失败卡，活跃任务 409 `JOB_ACTIVE`）
- `POST /api/prompts/polish`（提示词辅助）
- `PUT /api/settings`、`PUT /api/secrets`（只写不回显）、`POST /api/settings/probe`
- `POST /api/data/open-directory`：用系统文件管理器打开当前数据目录（设置页「打开数据目录」按钮调用；仅本机会话可用）
- `GET /api/images/{kind}/{id}`、`GET /api/thumbs/{kind}/{id}`（不可变缓存头）
- `GET /api/health`；`POST /api/shutdown`（仅本地启动器会话）

**异常语义**
- 生成失败/超时/取消：不写入历史，返回脱敏错误信息；不自动重试。失败任务进入中栏失败卡（原因 + 重试 / 参数装回左栏 / 忽略），重试与装回左栏都会保留原参数。
- 渠道未配置/Key 缺失：不发起外部请求，返回明确错误码与提示。
- 参考图 >14：请求校验拒绝（前端先拦截，后端再次校验）。
- 文件异常：读取回退备份并展示横幅，写入暂停直至用户处理（不覆盖坏文件）。
- 路径/上传非法：按内容校验图片格式，拒绝越权路径与超限文件。

### 重要架构决策

| 决策编号 | 状态及确认记录 | 背景与约束 | 决定及理由 | 备选 | 后果、变化条件与验证 |
| --- | --- | --- | --- | --- | --- |
| D1 | Accepted · 规划 v1 确认（2026-12-24） | 需要一屏高效、少配置、快速迭代，并考虑未来 Canvas 标注扩展 | FastAPI + 零构建前端 + 应用窗口模式 | PySide6 原生；混合 WebView | 迭代快、复用原型；代价是本地 HTTP 服务；若未来要求无浏览器进程托盘应用，可加 pywebview 壳，前后端不动 |
| D2 | Accepted · 规划 v1 确认 | 个人规模数据、要求本地文件持久化、防损坏、可手动备份 | 扁平 JSON + 图片文件；不引入数据库 | SQLite | 结构简单可读；若历史规模增长再评估 SQLite（存储接口已隔离） |
| D3 | Accepted · 规划 v1 确认 | 历史链与资产不可覆盖、防部分写入损坏 | 不可变 ID + 原子写（tmp/fsync/replace）+ 备份回退 | 直接覆写 JSON | 崩溃/损坏可恢复；Windows 占用需重试 |
| D4 | Accepted · 规划 v1 确认 | 多平台差异大、模型 ID 不设白名单 | 渠道适配器隔离；模型 ID 透传；尺寸支持「自定义」原样透传 | 硬编码单一协议/尺寸白名单 | 换平台/模型只改适配器；未知尺寸交给渠道判断并展示错误 |
| D5 | Accepted · 规划 v1 确认 | 密钥安全，不进 Git/日志/导出 | Windows DPAPI 按渠道独立熵，密文存 `secrets.json` | 明文/环境变量 | 仅当前 Windows 用户可解密；换机需重录 Key |
| D6 | Accepted · 规划 v1 确认 | 慢出图 180s+、生成中锁定左栏、可取消 | 后端单任务 Job + 前端轮询 | 前端长请求直连 | 支持进度/取消/误报防护；服务重启运行中 Job 丢失（成功记录已落盘） |
| D7 | Accepted · 规划 v1 确认 | 源素材删除后历史仍要可回看/复刻 | 历史记录保存参考图缩略快照与缺失标记 | 仅存源 ID | 小量缩略图存储成本换取不断链 |
| D8 | Accepted · 补充确认（2026-12-24） | 不同 OpenAI 兼容网关/新模型尺寸参数差异 | 尺寸保留默认 2K 比例映射，同时提供「自定义」输入；仅校验非空/长度/控制字符，原样透传，不硬拦截 | 仅固定比例枚举 | 兼容性更好；渠道返回的尺寸错误原样提示 |
| D9 | Accepted · 补充确认（2026-12-24） | 日常取原图、手动备份便捷 | 设置页显示数据目录并附「打开数据目录」按钮，服务端调用系统文件管理器打开 | 无入口/仅文档说明路径 | 仅当前本机会话可用；路径由配置决定 |
| D10 | Accepted · 用户拍板（2026-12-24，A+B+并发池） | 真实上游出图 30–50s+ 且偶发 2 分钟以上排队，单任务串行 + 180s 超时导致等待体感差、慢请求被误杀 | ① 阶段耗时日志 `queue_ms/request_ms/download_ms/save_ms/total_ms` + 占位卡读秒；② 自定义 OpenAI 兼容生图超时默认 360s，设置页可配 60–600s；③ 轻量并发池默认 3（设置 1–4），超出 queued 排队，提交后 0.8s 防手滑即解锁左栏，`GET /api/jobs` 支持刷新恢复占位卡与近期失败卡（重试/参数装回左栏/忽略） | 维持单任务（体验差）；无上限并发（网关限流/额度风险）；前端直连长请求 | 各并发任务仅在落盘写入 `history.json` 时串行（`store.lock` + 原子写）；可随时调低并发/调大超时；不做真实额度对比实验（用户自测） |

---

## 3. 开发阶段与任务

### 开发阶段

| 开发阶段 | 核心任务 | 可体验成果 | 验收标准 |
| --- | --- | --- | --- |
| **P1 骨架与数据地基** | 项目结构、FastAPI 服务/启动器、存储层（原子 JSON、不可变图片、备份、损坏回退）、静态前端壳与 Token | 启动脚本打开三栏工作台；预设/资产/历史空数据真实落盘，重启不丢 | `pytest` 通过；模拟中断/损坏后可恢复；界面结构与原型一致 |
| **P2 预设与资产库** | 预设 CRUD、分类管理、资产上传/缩略图/改名/切换分类/删除、图片静态服务 | 可管理自定义预设与常驻资产库并重启保留 | 上传/改名/移动/删除后刷新与重启一致；删除资产不破坏历史引用 |
| **P3 任务装配与参考图** | 左栏任务（预设带入、尺寸含自定义输入、渠道/模型临时切换、提示词展开/恢复）、参考图槽位（历史/资产/本地/粘贴/拖入、去重、上限 14、拖拽调序）、设置页（渠道、模型、DPAPI 密钥、连接检测、「打开数据目录」按钮） | 可完整装配一次出图任务并完成连接检测 | 原型左栏全部交互可用；自定义尺寸可输入并透传；数据目录按钮可打开文件夹；密钥无明文落盘/日志；探针 404/405/401/403 行为正确 |
| **P4 生成闭环与历史图池** | 渠道适配器（4 平台）、Job 管理、生成 API、错误脱敏、成功保存新原图+缩略图+历史记录、失败保留参数、前端轮询与锁定；中栏历史卡片、会话、全部历史、导入原图、放大/参数/复刻/下载 | 配置渠道后可生成并链式复用成图；历史跨刷新/重启保留 | mock 渠道走通成功/失败/超时/取消；真实渠道在用户授权后手工验证；重启后历史完整 |
| **P5 提示词辅助与收尾** | 快捷润色（辅助模型）、手动清理历史、文件异常提示、键盘与焦点、视觉走查与截图基线、全量自动化测试、项目文档（README/AGENTS/更新日志/复杂度账本） | 完整可用工具，可供每日高频使用 | E2E 全链路通过；`pytest` 全绿；截图与原型对齐；文档同步完成 |

### 任务明细

| 任务编号 | 开发目标 | 实现范围 | 涉及模块 | 前置依赖 | 预期产出 | 验收条件 | 测试及验证方式 | 当前状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| T01 | 工程骨架与启动 | 目录结构（`server/`、`static/`、`tests/`、`scripts/`）、FastAPI 入口、启动器（找空闲端口、令牌、应用窗口）、健康检查、API/数据 Schema 冻结 | server / launcher | 无 | 可双击启动的工作台空壳 | 冷启动打开工作台，控制台无错误；`/api/health` 正常 | 手工冷启动 + 脚本断言 | 已完成（2026-12-24）：uvicorn 子进程冷启动健康检查 + 浏览器控制台 0 错误；启动器应用窗口命令/回退已单测，真机双击观感待用户确认 |
| T02 | 存储层地基 | 原子 JSON 读写、备份、损坏回退、不可变 ID、图片落盘/读取、串行锁 | storage | T01 | 可复用的存储层模块 | 模拟中断/损坏/并发写后数据可恢复；测试全绿 | pytest 故障注入 | 已完成（2026-12-24）：重试/损坏回退/写入暂停/备份上限/校验/路径逃逸等故障注入测试通过 |
| T03 | 前端壳与 Token | 三栏布局、顶栏、面板、`tokens.css`、基础响应式 | web | T01 | 静态工作台壳 | 外观结构与原型一致，无溢出 | 截图对比（1440 / 1280 宽） | 已完成（2026-12-24）：1440×900 与 1200×800 无溢出、console 0 错误；`styles.css`/`js` 字面色值 grep=0；截图见 `docs/evidence/p1-p2/` |
| T04 | 设置、DPAPI 与数据目录入口 | `settings.json` 读写、按渠道 DPAPI 加解密、`hasKey`、脱敏日志、数据目录路径展示、`POST /api/data/open-directory` 与设置页「打开数据目录」按钮 | settings / secrets / web | T02 | 设置页与密钥模块 | 密钥往返正确；文件/日志无明文；点击按钮能打开当前数据目录 | pytest + 手工打开文件夹 | 已完成（2026-12-24）：DPAPI 按渠道独立熵往返、文件/日志无明文、不回显明文、打开数据目录按钮已用隔离桩验证调用路径（未在自动化中直接弹出资源管理器） |
| T05 | 预设与分类 API/UI | 预设 CRUD（含尺寸枚举含「自定义」字段预留）、分类增删改、预设选择弹窗 | presets / web | T02,T03 | 预设与分类管理 | 增删改后重启一致；删除不影响历史快照 | pytest + E2E | 已完成（2026-12-24）：5 默认预设 + 自定义尺寸透传字段；预设/分类增删改、斜杠分类名、重启持久化已实测 |
| T06 | 资产库 | 上传校验、缩略图、改名、切换分类、删除、列表与放大预览 | library / web | T02,T03 | 资产库功能 | 上传示例并重启保留；大文件/非图片被拒 | pytest + E2E | 已完成（2026-12-24）：PNG/JPEG 上传、缩略图、改名、切分类、删除进 trash、二次确认、放大预览、重启保留已实测；非图片/坏分类/超长名拒绝已测 |
| T07 | 左栏任务与参考槽位 | 预设带入、尺寸选择（默认 2K 比例 + 自定义输入原样保留）、渠道/模型解析、提示词展开/恢复、槽位增删/去重/14 上限/拖拽调序、本地拖入/粘贴 | web / api | T05,T06 | 完整任务装配面板 | 与原型 v2 交互一致；自定义尺寸可输入、不被本地格式拦截；14 张上限生效 | E2E | 已完成（2026-12-24）：`+ 新增出图` 选预设带入提示词/尺寸/可选渠道覆盖；尺寸 5 比例 + 自定义原样透传；渠道/模型三层解析；参考槽位（资产/历史/本地/粘贴/拖入）去重高亮、拖拽调序、删除、14 上限前端拦截 + 后端 400；提示词默认收起、已修改标记、恢复默认、切换预设脏提示确认；`POST /api/refs` 本地参考图上传 |
| T08 | 渠道适配器 | 4 平台请求构造与响应解析、端点规范化、默认 2K 尺寸映射、自定义尺寸透传、探针语义、超时 | providers | T04 | 渠道适配器模块 | mock 下 multipart 字段、b64/url、自定义尺寸原样传递、错误脱敏、404/405 降级、401/403 失败均通过 | pytest + MockTransport | 已完成（2026-12-24）：`server/providers/` 按草稿箱只读对齐实现 4 平台（OpenAI 兼容 generations/edits 单图 `image`/多图 `image[]`、火山 dataURL、MiniMax images JSON、硅基 image/image2 + `X-Enable-Watermark: 0`）；模型 ID 自由透传；2K 映射 + 自定义透传；探针 404/405/无效 JSON 降级「服务可达，鉴权未确认」、401/403 判失败；错误脱敏（key/base64/URL 编码隐藏、截断 500）；180s/600s/30s 超时；`test_providers.py` 24 passed |
| T09 | 生成 Job 与 API | 单任务互斥、状态机、取消、超时（180s/600s）、成功写入原图+历史、失败保留、不自动重试 | jobs / api | T02,T08 | 生成接口 | 并发点击只发一次请求；慢响应不误报；失败无历史记录 | pytest + loopback mock | 已完成（2026-12-24）：内存 `JobManager`（queued/preparing/running/succeeded/failed/cancelled）；**2026-12-24 按 D10 升级为并发池**：默认 3 并发（设置 1–4）、超出 queued 排队 FIFO、每任务独立取消、阶段耗时日志（queue/request/download/save/total_ms）、`GET /api/jobs` + `POST /api/jobs/{id}/dismiss`；成功先写原图/缩略图 + `images/refs/<historyId>/` 参考快照再原子追加 `history.json`（并发追加整段持 `store.lock`），失败/取消不留历史且不写伪成功；失败任务保留参数快照供重试/装回左栏；`test_jobs_history.py` 18 passed（含并发上限/排队/并发落盘/取消隔离/失败卡/超时透传/loopback mock） |
| T10 | 中栏历史图池 | 当前会话/全部历史、新建会话、卡片网格（紧凑卡片）、点击追加参考图、参数弹窗、复刻、下载、导入原图、删除/清理 | history / web | T06,T09 | 历史图池 | 链式复用、复刻只回填、下载 PNG、导入原图标记正确 | E2E + 文件断言 | 已完成（2026-12-24）：`server/history.py` + `/api/sessions`、`/api/history/import`、`DELETE /api/history/{id}`、历史/参考快照图片端点；卡片网格 + 导入原图标记；点击卡片追加参考图；Lightbox 放大；参数快照（含已删源素材「已删除」标记与缩略快照）；一键复刻仅回填不生成（缺源提示并拦截生成）；下载原图；手动删除进 trash 并清 refs 目录；重启后会话/历史/快照完整恢复 |
| T11 | 生成前端状态 | 轮询 job、左栏锁定、占位卡、失败提示可重试、Esc/遮罩/Toast | web | T09 | 生成交互状态 | 生成中可浏览中栏/右栏与放大；完成后自动入池 | E2E | 已完成（2026-12-24）：**按 D10 升级为提交即解锁**：点击生成拿到 jobId 后仅 0.8s 防手滑禁用按钮，随后左栏可继续切预设/改参考图并发下一张；中栏顶部并行展示所有 queued/running 占位卡（`生成中 · 已等待 Ns` / `排队中 · 第 N 位`，每秒读秒）各自可取消；刷新/重启初始化 `GET /api/jobs` 恢复占位卡与读秒；单张失败显示错误卡（脱敏原因 + 重试 + 参数装回左栏 + 忽略），不影响其他并发任务；完成自动入池，轮询仅重绘中/右栏不抢左栏输入焦点 |
| T12 | 提示词辅助 | `/chat/completions` 客户端、润色按钮、Key 可空 | prompt-ai / web | T04,T07 | 快捷润色 | 本地 mock 返回后回填提示词，不自动生成 | pytest + E2E | 待开始 |
| T13 | 联调与视觉收尾 | 异常状态（文件异常横幅、缺失素材）、键盘焦点、空状态、加载态、截图基线 | web / docs | T10,T11,T12 | 可验收版本 | 全链路截图与原型一致；无控制台错误 | ego-browser 走查 | 待开始 |
| T14 | 全量测试与文档 | 全量 pytest、E2E 脚本、README/AGENTS/更新日志/复杂度账本同步 | tests / docs | 全部 | 交付文档与测试证据 | 全绿并记录命令与数字 | 验证命令 | 待开始 |

**执行顺序与并行边界**：T01 → T02 必须先落地并冻结 API/数据 Schema；之后后端（T04/T05/T06/T08/T09）与前端静态壳/交互（T03/T07/T11）可并行，以 `GET /api/state` 与 API 草案为契约；T10/T12/T13/T14 依赖双方。共享文件（`server/store.py`、Schema、`static/tokens.css`）由同一负责人维护；UI 规范与 Token 从 T03 起用于每次前端验收。

---

## 4. 技术风险、验证与当前状态

| 风险或待证假设 | 检查方法与环境 | 实际结果、证据与局限 | 影响和后续行动 | 当前状态 |
| --- | --- | --- | --- | --- |
| FastAPI 0.139.0 / uvicorn 0.49.0 在 Python 3.14.2 上实际运行 | T01 启动健康检查 + 最小路由测试 | 已验证：`python src/run.py --port 8765 --no-browser` 冷启动正常，`/api/health` 200，`/api/state` 正常，uvicorn 子进程测试通过 | 已锁定 `requirements.txt` 版本 | 已验证 |
| 真实渠道协议细节与网关差异（非标准 OpenAI 兼容网关、404/405、模型 ID 透传、自定义尺寸） | T08 按草稿箱同规则用 `MockTransport`；真实调用仅在用户授权配好 Key 后手工验证 | 已用 `MockTransport` 与本地 loopback mock 验证请求构造/解析/探针语义（`test_providers.py` 24 passed）；本机仍未调用任何真实付费渠道 | 适配器隔离，便于修正；待用户配真实 Key 手工验收 | 部分验证（真实调用待用户授权） |
| 慢出图超时与连接中断区分 | 本地 loopback mock 慢响应 + 超时阈值注入用例；超时配置断言 | 已验证：loopback mock 慢响应按 180s/600s/30s 配置（默认值断言），缩短阈值注入后生成超时判失败且不写历史、错误脱敏；真实 180s 慢出图待手工验收 | 避免误报网络失败 | 已验证（逻辑）/待真实渠道手工 |
| 大图/14 张参考图内存与请求体积 | 上传大小上限 + 流式 multipart + 响应上限测试 | 已验证边界规则：14 张上限（前端拦截 + 后端 400）、参考图总大小 ≤96MiB、MiniMax 请求体 ≤64MiB、JSON 响应上限；未做超大文件真实压测 | 超限明确拒绝 | 已验证（边界测试） |
| DPAPI 密文与备份/换机 | 隔离临时目录往返测试 | 已验证：本项目按渠道独立熵 DPAPI 加解密往返通过；`secrets.json`/`settings.json`/日志/页面 DOM 无明文 | 换机需重新录入 Key，文档注明 | 已验证（本项目） |
| Windows 文件占用导致 rename 失败 | 原子写重试（6 次、20ms 递增）故障注入 | 已验证：注入 `PermissionError` 重试后成功、失败清理 `.tmp` 不残留 | 降低偶发失败 | 已验证 |
| 应用窗口模式在不同机器的浏览器可用性 | 启动器探测 Edge/Chrome，失败回退默认浏览器 | 已单测命令构造（`--app=` + `--window-size=1440,900`）、探测、回退与 `app-window`/`default-browser` 分支；未在自动化中真实弹出应用窗口 | 不影响功能；待用户双击 `start.bat` 真机确认 | 部分验证 |
| 自定义尺寸服务端返回非预期错误 | mock 渠道透传断言 + 真实渠道手工试 | 已验证自定义尺寸（如 `3000x2000-custom`）原样透传到渠道请求（MockTransport + loopback mock 断言）；渠道返回错误原样脱敏展示 | 原样展示渠道错误，不本地拦截 | 部分验证（真实渠道待授权） |
| 真实付费 API 验证 | 不在自动测试中执行；需用户明确授权后配真实 Key 手工验证 | 不调用 | 成本与数据安全 | 待授权 |
| 并发生成触发上游网关限流 / 并发写历史丢记录 | 并发池限制用例 + 并发落盘（3 任务同时返回）用例 + 浏览器 2 并发 1 排队实测 | 已验证：设置 1/2 时上游实际峰值并发等于上限（mock 统计 peak=2）、超出 queued 自动出队、3 任务同时返回后 `history.json` 完整 3 条无丢失、排队取消不触发上游；真实网关限流阈值未知 | 设置页可调并发 1–4；失败落为失败卡可重试 | 已验证（本地）/真实网关限流待实测 |
| 阶段耗时日志 / 可配置超时未生效 | 阶段耗时日志字段断言 + 设置超时透传到适配器断言 + 刷新恢复占位卡走查 | 已验证：日志含 `queue_ms/request_ms/download_ms/save_ms/total_ms` 且无 Key；默认超时 360s、设置 60s 实际传入适配器；刷新后占位卡与读秒恢复 | 便于下一次真实慢请求直接定位 | 已验证 |

**审查方式**：本规划由主控按开发规划质量清单逐项自审（输入核对、技术选型对比、架构与数据规则、任务拆解与验收条件）；未使用独立审查 Agent 执行 04 阶段隔离 PoC，关键不确定项（FastAPI 启动、渠道真实调用）已列为 T01/T08 与待授权验证项，不以计划替代实测。

**当前开发进展与起点**：需求 v1 与原型 v2 已定稿；开发规划 v1 已确认并定稿。P1–P4（T01–T11）已完成（2026-12-24），并完成 D10 增强（轻量并发池 3/可配 1–4 + 提交即解锁、多占位卡读秒/独立取消、失败卡重试/装回左栏/忽略、阶段耗时日志、OpenAI 兼容超时默认 360s 可配 60–600s）。真实渠道调用尚未执行，待用户授权配真实 Key 手工验收；下一批起点为 P5（T12 提示词辅助 → T13 联调与视觉收尾 → T14 全量测试与文档）。文档基线：`design/prototype.html`（需求与交互基线）、本文件（开发规划基线）、`docs/evidence/p1-p2/`、`docs/evidence/p3-p4/` 与 `docs/evidence/p4-concurrency/`（视觉证据）。重要决策变更需获得用户确认后更新本文件。

---

## 5. 开发进展记录（批次日志）

### 2026-12-24 · P1–P2（T01–T06）

- **做了什么**：搭建 FastAPI 本地服务与启动器；实现原子 JSON 存储（tmp+fsync+rename、Windows 重试、损坏回退备份与写入暂停）、不可变 ID、图片原图/缩略图落盘与线程锁；实现三栏前端壳与 Token 体系（零构建 ES Modules）；实现设置与按渠道独立熵 DPAPI 密钥；实现预设（5 默认 + 自定义尺寸透传字段）与分类管理；实现资产库（上传校验、缩略图、改名、切换分类、删除进 trash、二次确认、放大预览）与「打开数据目录」入口。
- **改动文件**：`src/server/{config,errors,store,settings,presets,library,app}.py`、`src/run.py`、`src/static/{index.html,tokens.css,styles.css,js/api.js,js/ui.js,js/app.js}`、`start.bat`、`requirements.txt`；测试 `tests/{conftest,test_store,test_settings,test_presets_assets_api,test_launcher,test_frontend_assets}.py`。
- **验证命令与数字**：
  - `python -m pytest -q` → **41 passed, 1 warning**（warning 为 starlette TestClient 对 httpx 的弃用提示，非失败）。测试全部使用临时 `ST_DATA_DIR` 隔离目录，无真实外部 API 调用。
  - 浏览器走查（ego-browser + Playwright，隔离数据目录 `%TEMP%\st-walk-data`）：三栏壳 1440×900 / 1200×800 无溢出、无横向滚动、console 0 错误；设置保存与密钥加密、清除；预设新增（自定义尺寸 `3000x2000-custom`）/编辑/删除二次确认；分类新增（含斜杠名）/重命名/删除（含资产分类删除按钮禁用）；资产 PNG/JPEG 上传、预览、缩略图、改名、切换分类、删除进 trash、放大预览；刷新后与停止并重启服务后，设置/预设/密钥状态/资产全部保持。
- **账本（复杂度）**：pytest 用例 0→41；后端模块 8 个（`server/` 7 + `run.py`）；前端文件 6 个（`index.html`、`tokens.css`、`styles.css`、`js/api.js`、`js/ui.js`、`js/app.js`）；`styles.css` 与 `js/` 字面色值 0 处（由 `test_frontend_assets.py` grep 哨兵守护）；公开 API 路由 19 个（`/api/health`、`/api/state`、settings/secrets、`/api/data/open-directory`、presets CRUD、categories 3 个、assets CRUD、images/thumbs 2 个）。
- **有意变更**：新增「自定义尺寸」为预设 `size` 的自由字符串（非空、≤64、无控制字符，原样透传）；无功能移除。
- **遗留问题**：
  - 左栏/中栏为占位空态（T07/T10/T11 范围）。
  - 启动器真实弹出 Edge/Chrome 应用窗口未在自动化中验证，待用户双击 `start.bat` 确认。
  - 设置保存时若先成功更新 settings 而后某个密钥写入失败，界面会提示错误且保留弹窗，但 settings 已落盘（非事务）；下一批可考虑合并为单次保存接口。
  - 删除分类允许删到 0 个（无分类时上传下拉为空）；如需要可加“至少保留一个分类”保护，待确认。
  - 轻量编辑/复跑截图基线脚本尚未沉淀为 `scripts/`（计划 P5）。

### 2026-12-24 · P3–P4（T07–T11）

- **做了什么**：打通「左栏装配 → 4 平台生图 → 中栏历史链式复用」闭环。后端新增 `server/providers/`（4 平台渠道适配器：OpenAI 兼容 generations/edits、火山方舟、MiniMax、硅基流动；端点规范化、2K 映射 + 自定义尺寸透传、探针、错误脱敏、超时）、`server/jobs.py`（内存单任务 JobManager：互斥/状态机/取消/超时，成功先写原图/缩略图/参考图缩略快照再原子追加 `history.json`，失败/取消不写历史）、`server/history.py`（历史/会话/导入原图/删除清理/参考快照查询）；API 新增 `POST /api/settings/probe`、`POST /api/refs`、本地参考图图片端点、`POST /api/sessions`、`POST /api/history/import`、`DELETE /api/history/{id}`、历史/参考快照图片端点、`POST /api/generate`、`GET /api/jobs/{id}`、`POST /api/jobs/{id}/cancel`。前端重写 `js/app.js`：左栏任务装配（预设带入、尺寸 5 比例 + 自定义、渠道/模型解析、参考图槽位/去重高亮/拖拽调序/本地文件与剪贴板粘贴/14 上限、提示词折叠与已修改标记/恢复默认/切换预设脏提示）、生成轮询与锁定/占位卡/失败重试/取消、中栏历史图池（当前会话/全部历史/新建会话/导入原图/参数快照/复刻/灯箱/下载/手动删除）、设置页每渠道默认模型与「测试连接」。按用户拍板实现**分类至少保留 1 个**（后端 `CATEGORY_MIN_ONE` 409 + 前端禁用删除并提示）；设置与密钥保存维持现状非事务。修复：首页令牌占位符改为 `__ST_TOKEN_VALUE__`（原占位符误替换 `window.__ST_TOKEN__` 属性名导致浏览器语法错误）；`/favicon.ico` 返回 204 空体；`run.py` 空闲端口探测在 Windows 下复验可绑定（解决偶发 WinError 10048）。
- **改动文件**：新增 `src/server/{history,jobs}.py`、`src/server/providers/__init__.py`；修改 `src/server/{config,store,library,app}.py`、`src/run.py`、`src/static/{index.html,tokens.css,styles.css,js/api.js,js/app.js}`；测试新增 `tests/{test_providers,test_jobs_history}.py`，更新 `tests/{test_frontend_assets,test_presets_assets_api}.py`；证据 `docs/evidence/p3-p4/`。
- **验证命令与数字**：
  - `python -m pytest -q` → **79 passed, 1 warning**（0 failed；warning 仍为 starlette TestClient 弃用提示）。其中 `test_providers.py` 24、`test_jobs_history.py` 13、`test_frontend_assets.py` 6、`test_presets_assets_api.py` 11、`test_settings.py` 8、`test_store.py` 11、`test_launcher.py` 6。全部使用临时 `ST_DATA_DIR` + `MockTransport` / 本地 loopback mock（`127.0.0.1`），**未调用任何真实外部 API**。
  - 覆盖要点：4 平台请求构造/解析、单图 `image`/多图 `image[]`、15 张拒绝、自定义尺寸原样透传、探针 404/405/无效 JSON 降级与 401/403 失败、错误脱敏（含 key/base64/URL 编码）、180s/600s/30s 超时、单任务互斥 409、生成超时、取消、失败无历史、成功落盘 + `images/refs/<historyId>/` 快照、三层渠道/模型解析、导入原图/新会话/缺源 missing/手动删除进 trash、跨重启持久化、分类至少保留 1 个。
  - 字面样式哨兵：运行时 `styles.css`/`js/` `#hex`/`rgb()`/`hsl()` grep = **0**（新颜色全部经 `tokens.css`）。
  - 真实浏览器走查（Playwright Chromium 1440×900，隔离数据目录 `%TEMP%\st-walk2\data`，本地 loopback mock 渠道 `127.0.0.1:8799`）：设置页测试连接成功/保存、预设选择带入、提示词修改标记/恢复默认/切换预设脏确认、资产与历史点击追加参考图与去重高亮、本地文件/剪贴板粘贴/拖拽调序、自定义尺寸 `3000x2000-custom` 透传、生成中左栏锁定 + 中栏占位卡 + 可取消且仍可浏览/放大、生成成功自动入池、失败脱敏错误「API 密钥无效或已失效。平台返回：invalid key [已隐藏]」+ 参数保留 + 重试成功、取消生成无历史、14 张上限前端拦截、历史参数快照「已删除」标记、复刻缺源提示与拦截、导入原图标记、新建会话、全部历史按会话标注、删除历史确认与 trash、**停止服务并以同一数据目录重启后**：当前会话（会话 2）1 张 + 全部历史 2 张（会话 2 自由出图 / 会话 1 平拍图含 3 张参考快照）、缩略图与参考快照 `naturalWidth > 0`、已删源素材「已删除」标记仍保留、设置 endpoint 与「Key 已配置」保留、console errors = **0**。截图 22 张见 `docs/evidence/p3-p4/`。
- **账本（复杂度）**：pytest 用例 41→**79**；后端模块 8→**11**（`server/` 10 个 py + `run.py`）；前端文件 6→6；公开 `/api/*` 路由 19→**32**；`styles.css`/`js/` 字面色值 0→0。新增复杂度为 T07–T11 需求范围（adapters / jobs / history 三个独立模块），无计划外设置项新增（设置页仅新增「每渠道默认模型」一项，用于左栏临时切换渠道时解析默认模型，属 T07 确认范围）。
- **有意变更**：分类删除改为强制至少保留 1 个（后端 409 `CATEGORY_MIN_ONE` + 前端禁用并提示）；设置与密钥保存维持非事务现状（用户拍板）。无功能移除。
- **遗留问题**：
  - 真实 4 平台渠道调用（含真实 180s 慢出图、真实渠道自定义尺寸报错文案、探针实际网关差异）未执行，待用户授权配真实 Key 手工验收。
  - 快捷润色（T12）未实现，左栏提示词工具区当前仅有「恢复默认模板」；辅助渠道/模型设置项已预留。
  - 会话仅有「当前会话 / 全部历史」两个视图与「新建会话」，不提供切回旧会话作为当前会话的入口（与原型 v2 一致）。
  - 启动器真实弹出 Edge/Chrome 应用窗口未在自动化中验证，待用户双击 `start.bat` 确认。
  - 真实渠道返回的参考图 >4:1 长宽比（MiniMax）等平台限制由渠道报错原样展示，未在前端预校验。

### 2026-12-24 · P4 增强（D10：并发池 + 耗时可观测 + 超时可配）

- **做了什么**：针对真实上游 30–50s+（偶发 2 分钟以上排队）导致等待体感差的问题，按用户拍板 A+B+并发池落地：
  - **A 耗时可观测**：后端每次生成写脱敏阶段耗时日志 `queue_ms / request_ms / download_ms / save_ms / total_ms`（适配器 `generate()` 回填 `timings`，不记录 Key）；中栏占位卡实时显示 `生成中 · 已等待 Ns`（每秒刷新，仅更新文本不重绘左栏），排队显示 `排队中 · 第 N 位`。
  - **B 超时调大**：自定义 OpenAI 兼容渠道生图 POST 总超时默认 180s→**360s**；`settings.json` 新增 `openaiTimeoutSeconds`（60–600 整数，默认 360），设置页可配并实际透传到适配器 `generate(timeout=…)`；火山/硅基维持 180s、MiniMax 600s。
  - **并发池**：`JobManager` 由单任务互斥改为并发池（默认 3 并发，`settings.json` 新增 `maxConcurrentJobs` 1–4 默认 3，设置页可配）；超出上限新提交进入 `queued`，有空位按 FIFO 自动出队；各任务异步等上游，历史追加 `append_item/create_session/delete_item` 整段持 `store.lock` 串行 + 原子写；`POST /api/jobs/{id}/cancel` 可取消排队中或运行中单个任务；新增 `GET /api/jobs`（活跃 + 近期 30 分钟未忽略失败任务，含 `summary` 与失败 `task` 参数快照）与 `POST /api/jobs/{id}/dismiss`。
  - **前端**：点击生成拿到 jobId 后仅 0.8s 防手滑禁用按钮，随后左栏立即解锁可继续切预设/改参考图并发下一张；轮询 `GET /api/jobs`（700ms）仅重绘中/右栏不抢左栏输入焦点；中栏顶部并行展示所有 queued/running 占位卡，各自「取消」；刷新页面经 `GET /api/jobs` 自动恢复占位卡与读秒；失败显示错误卡（脱敏原因 +「重试」+「参数装回左栏」+「忽略」），不影响其他并发任务，重试等于按原参数快照重新提交并忽略旧失败卡。
- **改动文件**：`src/server/{config,settings,history,jobs,app}.py`、`src/server/providers/__init__.py`、`src/static/{styles.css,js/api.js,js/app.js}`；测试 `tests/{test_settings,test_providers,test_jobs_history}.py`；证据 `docs/evidence/p4-concurrency/`。
- **验证命令与数字**：
  - `python -m pytest -q` → **86 passed, 1 warning**（0 failed）。分布：jobs_history 18（+5：并发上限 1 FIFO 排队、默认 3 并发第 4 个排队、3 任务并发落盘无丢失、排队/并发取消隔离、失败任务快照与忽略、设置超时透传与阶段耗时日志）、providers 25（+1：openai_timeout 与显式 timeout 优先级、request/download 阶段耗时回填）、settings 9（+1：并发/超时校验 1–4、60–600、旧文件兼容、API/state 暴露）。全部临时 `ST_DATA_DIR` + `MockTransport` / 本地 loopback mock，**未调用任何真实付费 API**。
  - 字面样式哨兵：运行时 `styles.css`/`js/` 颜色字面值 grep = **0**；前端 JS `node --check` 通过。
  - 真实浏览器走查（Playwright Chromium 1440×900，隔离数据目录 `%TEMP%\st-walk3\data`，loopback mock `127.0.0.1:8799` 支持 slow 6s / fail 401 并反射通道 key）：设置页默认 3/360、非法值 5 与 30 前端拦截提示、保存 2/420 并重开确认；左栏提交后按钮 0.8s「提交中…」随后恢复「生成」且左栏参数可编辑；连续提交 3 个慢任务 → 2 个 `生成中 · 已等待 Ns`（读秒递增）+ 1 个 `排队中 · 第 1 位`，mock 观测峰值并发 = 2；**刷新页面后 3 张占位卡与读秒恢复**；全部完成后自动入池 3 张历史卡；失败卡展示脱敏错误「API 密钥无效或已失效。平台返回：invalid key [已隐藏]」+ 重试/参数装回左栏/忽略，装回左栏后预设/尺寸/模型/提示词正确回填，重试（仍失败）→ 切正常端点再重试 → 入池成功，忽略后刷新不再出现；排队中任务单独取消不触发上游、仅运行中任务入池；并发 3 下 1 个失败任务与 1 个慢成功任务互不影响（失败卡先出现、慢任务随后入池，错误中 Key 已隐藏）；console errors = **0**。日志样例（isolated）：`generate succeeded job=… channel=openai_compat history=… refs=0 queue_ms=2667 request_ms=6316 download_ms=0 save_ms=419 total_ms=9403`。截图 10 张见 `docs/evidence/p4-concurrency/`。
- **账本（复杂度）**：pytest 用例 79→**86**；后端模块 11→11；前端文件 6→6；公开 `/api/*` 路由 32→**34**（+`GET /api/jobs`、`POST /api/jobs/{id}/dismiss`）；新增设置项 2 个（`maxConcurrentJobs` 1–4 默认 3、`openaiTimeoutSeconds` 60–600 默认 360），均为用户明确要求；删除无用 CSS（`.gen-error`/`.progress`/`.gen-status`）3 组，运行时字面色值 0→0。
- **有意变更**：并发生成上限默认 3（可在设置页调 1–4）；自定义 OpenAI 兼容渠道生图超时默认 180s→360s（可配 60–600s）；生成提交不再返回 `JOB_IN_PROGRESS` 409，而是入队等待/并发执行；生成期间左栏不再整体锁定，改为提交后 0.8s 防手滑解锁；失败任务不再回显在左栏底部，改为中栏失败卡（重试/参数装回左栏/忽略）。无功能移除。
- **遗留问题**：
  - 真实 4 平台渠道调用仍未执行，待用户授权配真实 Key 手工验收（关注：并发 2–3 时网关是否限流、360s 是否足够、日志中 `request_ms` 真实分布）。
  - 失败卡仅在服务进程内存中保留最近 30 分钟且服务重启后清空（成功记录不受影响）；取消运行中任务只中断本地等待，上游是否继续计费无法控制。
  - 旧会话页面刷新时左栏编辑中的未提交任务不持久化（与既有行为一致）。
  - 快捷润色（T12）、联调收尾（T13）、全量测试与文档（T14）仍属 P5。

### 2026-12-24 · UI 修复：中栏/右栏网格卡片被压缩裁切

- **现象**：历史图池条目变多（或并发占位卡让内容超过一屏）后，中栏历史卡片行高被压扁，缩略图/操作行被裁切且无法滚动看全；右栏资产网格存在同类风险。
- **根因**：`.hist-grid` / `.asset-grid` 是固定高度（`flex: 1`）的滚动网格容器，隐式行 `auto` 在内容超出时会被压缩到子项最小高度，而 `.hist-card` / `.asset-card` 设了 `overflow: hidden`，最小高度塌缩 → 行被压扁且不产生滚动溢出。
- **修复**：`.hist-grid` 与 `.asset-grid` 增加 `grid-auto-rows: max-content`，行高恒按内容，超出由容器 `overflow: auto` 滚动（仅改 `src/static/styles.css` 两处，无字面色值）。
- **验证**：真实数据（14 张历史图）在 1440×480 / 1440×900 / 1833×1056 三视口实测：修复前 1440×480 行高 141→93px、`scrollH == clientH` 不可滚动；修复后卡片保持 141px、`scrollH 460 > clientH 318`、可滚到底部且末行完整可见；`python -m pytest -q` → 86 passed。截图 `docs/evidence/p4-concurrency/11-history-grid-scroll-fixed.png`。

### 2026-12-24 · UI 改造：预设改为中栏顶部标签栏（tab）【已回滚】

- **需求（用户原话要点）**：「把这些作为 tab，新增的也会作为 tab，然后重新启动工具」；并确认位置为「中栏顶部条（当前会话旁）」。
- **改动**：中栏原「当前会话：会话 N」条改为横向预设标签栏 `.preset-tabs`（每个预设一个 tab，超出可横向滚动，末尾 `+` 直接打开新增预设表单）；点击 tab 立即带入该预设的提示词/尺寸/渠道覆盖（等价原选择弹窗），当前任务对应预设高亮（选中态沿用 `--select` 系列 Token）；点击当前已激活 tab 不重置已修改内容；已修改提示词切 tab 仍有二次确认；预设新增/改名/删除后标签栏自动同步（新增即出现、删除即消失）。会话名称缩到中栏标题旁（`历史图 · 会话 1`，全部历史视图显示 `· 全部历史`）。移除原「+ 新增出图」按钮、选择预设弹窗（`renderPresetPicker`/`presetPicker`）、`.preset-opt` 样式。
- **改动文件**：`src/static/js/app.js`、`src/static/styles.css`；证据 `docs/evidence/preset-tabs/`。
- **验证**：`node --check` 通过；颜色字面值 grep = 0；`python -m pytest -q` → 86 passed；隔离环境 Playwright（1440×900）：初始 5 个 tab + `+`，点「平拍图」→ 左栏带入并高亮；改提示词后点当前 tab 保留修改不弹窗；点「模特上身图」弹二次确认并切换；`+` 新增「新品测试图」保存后自动出现第 6 个 tab；删除后 tab 同步消失；批量 13 个预设时 `scrollWidth 1196 > clientWidth 642` 可横向滚动；console errors = 0。
- **账本**：pytest 86→86；公开路由 34→34；前端文件 6→6；删除 `.preset-list`/`.preset-opt` 样式 7 条、新增 `.preset-tabs`/`.preset-tab` 等 9 条；字面色值 0→0。
- **有意变更**：预设选择不再通过左栏「+ 新增出图」弹窗，改为中栏顶部标签栏直接切换；左栏空态提示同步改为「点击中栏上方的预设标签开始出图」。
- **回滚**：按用户要求回滚（用户原话「能不能回滚，你理解错了。不是改新增功能」，截图标注「是这里做替换」指向中栏「当前会话 / 全部历史」切换）。已恢复「+ 新增出图」按钮、预设选择弹窗、`当前会话：会话 N` 条、`.preset-opt` 样式，删除 `docs/evidence/preset-tabs/`；等待用户确认「替换」目标后再实现。

### 2026-12-24 · UI 改造：中栏第二行预设筛选 Tab（只筛历史，不改左栏）

- **需求（用户原话要点）**：第一行「当前会话 | 全部历史」及「新建会话 / 导入原图」不动；预设 Tab 放第二行（原 `当前会话：会话 1` 行，紧贴历史图网格上方，样式参考右栏分类胶囊，可横向滚动）；第 1 个固定 `全部`（默认），后面动态读取预设管理全部预设 + 有导入原图时显示 `导入原图`，可显示数量；两层叠加筛选（第一行控范围，第二行控预设类型）；点击预设 Tab **只筛选中栏历史图，绝不改动左栏当前预设**。
- **改动**：
  - `src/static/js/app.js`：新增 `FILTER_ALL`/`FILTER_IMPORTED` 常量与 `ui.presetFilter`（默认 `all`）；`renderMiddle` 先按第一行视图取 `viewItems`，再按预设筛选出 `items`，各胶囊数量按当前视图范围统计；删除预设或当前范围无导入原图时自动回退 `全部`；空态区分「无历史」与「某预设尚无图片」；`handleAction` 新增 `filter-preset`（仅改 `ui.presetFilter` 并重绘中栏）；左栏「+ 新增出图」、预设选择弹窗、`pickPreset` 等全部保持原样。
  - `src/static/styles.css`：删除 `.session-strip`，新增 `.hist-filter`（横排、可横向滚动、隐藏滚动条，内边距与右栏 `.cat-row` 对齐）+ `.hist-filter .cat-chip`（复用右栏分类胶囊样式）+ `.chip-count`。无字面色值。
- **验证**：`node --check` 通过；颜色字面值 grep = 0；`python -m pytest -q` → 86 passed（首轮 1 次 `test_main_health_cold_start` 瞬时失败，单跑 6 passed、全量重跑 86 passed）；重启 8765 后 Playwright（1440×900，真实数据只读）：第一行保持原样，第二行 6 个胶囊 `全部/平拍图/细节近景拼图/模特上身图/特点讲解长图/自由出图`，全部历史视图数量 16/9/2/4/1/0 与点击筛选后卡片数逐一吻合；当前会话视图 0 张显示对应空态；点任一胶囊左栏保持未选预设（不联动）；900px 窄视口中栏 `scrollWidth 549 > clientWidth 192` 可横向滚动；console errors = 0。截图 `C:/Users/Lenovo/AppData/Local/Temp/st-walk3/shots/preset-filter.png`（临时目录）。
- **账本**：pytest 86→86；公开路由 34→34；前端文件 6→6；删除 `.session-strip` 1 条、新增 `.hist-filter`/`.chip-count` 等 4 条；字面色值 0→0。
- **有意变更**：「当前会话：会话 N」文字条移除（范围已由第一行 seg 表达，全部历史视图卡片自带会话名）；中栏第二行改为预设筛选胶囊。
- **遗留**：无。

### 2026-12-24 · UI 改造：缩略图完整显示 + 点击放大 / 「添加」加入参考图

- **需求（用户截图原话要点）**：「看到全部，你现在都是被裁剪的」；左栏参考图「点击放大」「添加放这里」；右栏资产「点击也能放大」；中栏历史卡「这里点击还是没有放大，把放大按钮换成添加」；右栏资产卡「这里也改成添加」。
- **改动**：
  - `src/static/styles.css`：`.hist-card .thumb-wrap` 高度 76→112px，`.hist-card .thumb-wrap img` 与 `.asset-thumb img` 改 `object-fit: contain`，缩略图完整显示不再裁切；新增 `.ref-thumb-btn` / `.ref-acts` / `.ref-zoom`（参考图卡片右下角「放大 ×」操作区）；`.ref-del` 去掉绝对定位改为随操作区排布。无字面色值。
  - `src/static/js/app.js`：
    - 中栏历史卡：点击卡片改为放大预览（灯箱，`data-act="hist-zoom"`），原卡片操作「放大」改为「添加」（`data-act="hist-add"`，加入左栏参考图）。
    - 右栏资产卡：点击缩略图改为放大预览（`data-act="asset-zoom"`，灯箱内可「作为参考图」），原「放大」按钮改为「添加」（`data-act="asset-add"`，加入左栏参考图）。
    - 左栏参考图卡片：缩略图包成按钮（`data-act="ref-zoom"`）+ 右下角「放大」文字按钮；`renderLightbox` 新增 `kind='ref'` 分支（资产/历史图取原图，本地图取 `/api/images/refs/{id}`，已删除且带快照时用快照）；新增 `ref-zoom` case，导入 `refImageUrl`。
- **验证**：`node --check` 通过；颜色字面值 grep = 0；`python -m pytest -q` → 86 passed；重启 8765 后 Playwright（1440×900，真实数据只读）：缩略图 `object-fit: contain`、中栏缩略图高 112px；点历史卡 → 灯箱 1 个且未加参考图；点「添加」→ 参考图 1 张；点参考图缩略图 → 参考图灯箱；点右栏资产缩略图 → 资产灯箱；右栏资产「添加」按钮存在；console errors = 0。
- **账本**：pytest 86→86；公开路由 34→34；前端文件 6→6；CSS 新增 `.ref-thumb-btn`/`.ref-acts`/`.ref-zoom` 等 5 条、修改 4 条；字面色值 0→0。
- **有意变更**：中栏历史卡点击行为由「加入参考图」改为「放大预览」（加入参考图改用卡片「添加」按钮或灯箱内「作为参考图」）；右栏资产缩略图点击由「加入参考图」改为「放大预览」（加入改用「添加」按钮或灯箱内「作为参考图」）；缩略图由裁切填充改为完整显示。
- **遗留**：无。

### 2026-12-24 · UI 补充：缩略图右上角「+」一键加入参考图

- **需求（用户原话要点）**：「要不在上面都加一个这种+号，点击就是添加 点击其他区域就是放大」（中栏历史卡与右栏资产卡）。
- **改动**：`src/static/js/app.js` 在历史卡 `.thumb-wrap` 与右栏资产卡各加 `.thumb-add` 圆形「+」按钮（历史 `data-act="hist-add"`、资产 `data-act="asset-add"`，与底部「添加」按钮复用同一 action）；`src/static/styles.css` `.asset-card` 加 `position: relative`，新增 `.thumb-add` 样式（右上角 22px 圆形、hover 用 `--accent`、聚焦 `--focus-ring`，无字面色值）。
- **验证**：`node --check` 通过；颜色字面值 grep = 0；`python -m pytest -q` → 86 passed；重启 8765 后 Playwright：历史卡「+」点击 → 参考图 +1 且不弹灯箱；点击缩略图其他区域 → 灯箱打开且参考图不变；资产「+」点击 → 参考图 +1 不弹灯箱；资产缩略图点击 → 灯箱打开；重复添加同一资产被去重；console errors = 0。
- **账本**：pytest 86→86；公开路由 34→34；前端文件 6→6；CSS 新增 `.thumb-add` 3 条；字面色值 0→0。
- **有意变更**：无。
- **遗留**：无。

### 2026-12-24 · 云端内嵌改造（`feat/admin-embed`）

- **范围**：生图工作台侧子路径 `/admin/studio`、云端内部令牌鉴权、iframe 安全头、跨平台密钥（Windows DPAPI / Linux Fernet）、AI 识图写名称接口、历史成片只读列表与原图读取接口、容器编排；`card-serve` 代理与名片后台弹窗留待下一轮。
- **改动**：
  - `src/server/config.py`：新增 `normalize_base_path` / `env_base_path` / `env_cloud_mode` / `env_internal_token` 与默认 `helperEndpoint`。
  - `src/server/app.py`：全部路由迁到 `APIRouter(prefix=ST_BASE_PATH)`，静态挂载与页面按前缀；云模式除 `{base}/healthz` 外全部校验 `X-Studio-Internal-Token`，不注入页面令牌/不下发 Cookie、跳过本机 Origin 限制；统一响应头 `Content-Security-Policy: frame-ancestors 'self'` 与 `X-Content-Type-Options: nosniff`；新增 `/api/ai/garment-name`、`/api/internal/outputs`、`/api/internal/outputs/{id}/image`；云端禁用打开数据目录、隐藏数据目录路径。
  - `src/server/settings.py` + `src/server/store.py`：新增 `helperEndpoint` 设置；`secrets.json` 改为 v2 条目 `{scheme,value}`（兼容读取 v1 DPAPI），Windows 用 DPAPI、Linux 用 Fernet（`ST_SECRET_KEY`），写入权限 `600`；`state` 增加 `secretBackend` / `secretsAvailable`。
  - `src/server/prompt_ai.py`（新增）：OpenAI 兼容 `/chat/completions` 识图写名称客户端（Pillow 压到长边 1024 JPEG，JSON 输出解析）。
  - `src/server/outputs.py`（新增）与 `src/server/history.py`：历史成片列表接口（过滤/分页/URL 带前缀）与原图读取信息；`HistoryService` 注入 `base_path` 修正 `snapshotUrl`。
  - 前端：`index.html` 静态资源改相对路径并注入 `window.__ST_BASE_PATH__`；`api.js` 所有请求与图片 URL 经 `withBase`；`app.js` 设置页新增辅助接口地址、云模式/密钥后端文案与隐藏打开数据目录。
  - 部署：新增 `deploy/cloud/{Dockerfile,docker-compose.yml,.env.example}` 与 `.dockerignore`；`requirements.txt` 增加 `cryptography`、`pywin32` 仅 Windows 安装。
- **验证**：`python -m pytest -q` → **97 passed**（原 86 + 新增 11：子路径/云鉴权/iframe 头、本地模式兼容、helperEndpoint、Fernet 往返与权限、DPAPI v1 兼容、AI 写名称本地+云端、prompt_ai 校验、历史成片列表与原图读取、前端相对资源契约）；`node --check` 通过；隔离 `ST_DATA_DIR` 以 `ST_CLOUD_MODE=1 / ST_BASE_PATH=/admin/studio / ST_INTERNAL_TOKEN` 启动 `uvicorn --factory server.app:create_app`，Playwright 无头 1440×900 走查：无令牌 `/admin/studio/api/state` 401、带令牌页面加载且所有请求均走 `/admin/studio/` 子路径、设置页显示云端持久化卷/辅助接口地址并可保存回显、无「打开数据目录」按钮，console error 0 / page error 0 / 越界请求 0；截图 `docs/evidence/admin-embed/01-cloud-workbench.png`、`02-cloud-settings.png`。
- **账本**：pytest 86→97；后端模块 11→13（+`prompt_ai.py`、`outputs.py`）；前端文件 6→6；公开路由新增 4（`/healthz`、`/api/ai/garment-name`、`/api/internal/outputs`、`/api/internal/outputs/{id}/image`）；新增设置项 1（`helperEndpoint`）。
- **有意变更**：云端模式必须配置 `ST_INTERNAL_TOKEN`，否则拒绝启动；云端数据目录不回显、打开数据目录返回 403；`secrets.json` 新写入格式为 v2（兼容 v1 读取）；本地模式保持原有令牌与 Cookie 行为。
- **遗留**：`card-serve` 反代与名片后台「从生图库选图」弹窗下一轮在 `womenswear-card` 仓库实现；Docker 镜像实机构建待部署验证。

### 2026-12-25 · 视频抽帧 → AI 挑图 → 抽帧包（`feat/video-frame-pack`）

- **范围**：独立识图 / 文案 AI 配置（`visionEndpoint` / `visionModel` / 独立加密 Key，服务 AI 写名称与视频抽帧挑图）；工作台新增「视频抽帧」全流程（上传/拖拽/粘贴 → 均匀分段清晰帧抽取 → AI 挑 5~6 张标类别与理由 → 人工勾选 → 保存抽帧包 → 一键填入左栏参考图）；抽帧包在资产库持久化与复用；容器新增 OpenCV 依赖。
- **改动**：
  - `src/server/config.py`：新增 `MAX_VIDEO_BYTES=300MiB`、抽帧数量 12–30（默认 20）、`FRAME_THUMB_EDGE=768`、`FRAME_THUMB_QUALITY=78`、`VISION_TIMEOUT_SECONDS=120`、会话/临时视频清理 TTL 等常量。
  - `src/server/frames.py`（新增）：OpenCV `VideoCapture` 解码，按帧数均匀分段（默认每段最多 5 个候选位置）计算灰度拉普拉斯方差取最清晰 1 帧；输出高清原帧 JPEG（质量 95）与长边 768px 压缩帧 JPEG（质量 78）。
  - `src/server/frame_packs.py`（新增）：临时抽帧会话落盘 `ST_DATA_DIR/tmp/frame-sessions/<vf-id>/`，上传视频处理后立即删除；抽帧包持久化 `ST_DATA_DIR/frame-packs/<fp-id>/frames/` + `data/frame-packs.json`，支持列表、详情、删除进 trash、过期清理、按选中帧顺序复制为本地参考图（`r-*`）。
  - `src/server/settings.py`：`settings.json` 新增 `visionEndpoint` / `visionModel`（默认空，旧配置兼容）；`secrets.json` 支持 `vision` 独立加密条目（沿用 DPAPI / Fernet、权限 600），`has_keys()` 仍只返回生图渠道布尔集合；`PUT /api/secrets` 仍仅接受生图渠道，视觉 Key 走专用接口。
  - `src/server/prompt_ai.py`：AI 写名称提示词增加 2~4 个中文 `tags`（缺省兜底生成，旧 `parse_name_content()` 默认返回保持兼容）；新增 `pick_frames()` / `parse_pick_content()` / `build_pick_payload()`：强制 JSON 并兼容剥离 Markdown 代码块，按 1 起图号解析为 0 起索引，类别归一化为「正面全景 / 背面全景 / 面料纹理 / 工艺细节」，最多 6 张，提取 `garmentPrompt`，超时 120s。
  - `src/server/app.py`：新增 `PUT /api/vision/key`、`POST /api/video-frames/extract`（`request.stream()` 严格分块写入 `ST_DATA_DIR/tmp`，超 300MiB 即时 413 并清理临时文件）、`POST /api/video-frames/sessions/{id}/ai-pick`、会话帧读取、`POST/GET/DELETE /api/frame-packs*`、`POST /api/frame-packs/{id}/to-refs`；`/api/ai/garment-name` 改用识图 AI 配置（独立配置为空时回退旧 helper 配置）并返回 `tags`；`/api/state` 增加 `framePacks` 与 `hasVisionApiKey`；所有新路由位于 `ST_BASE_PATH` 下并受云模式内部令牌保护。
  - 前端：`api.js` 新增识图密钥、视频流式上传（XHR 进度）、AI 挑图、抽帧包 CRUD 与填入参考图请求；`app.js` 顶栏「视频抽帧」、设置页「识图 / 文案 AI（独立配置）」、上传/拖拽/Ctrl+V 粘贴、进度条、12~30 抽帧数、抽帧网格（AI 置顶高亮/类别/理由/勾选/原图灯箱）、`garmentPrompt` 编辑、「AI 挑图 / 重新 AI 挑图」「保存抽帧包」「保存并填入参考图」、右栏资产库「抽帧包」分区（打开/填入/删除）；`styles.css` 新增 `.vf-*` 与 `.frame-lightbox` 样式，全部引用 Token；`tokens.css` 无改动。
  - 依赖与容器：`requirements.txt` 增加 `opencv-python-headless==4.11.0.86`（cp37-abi3 轮子兼容 Python 3.14）、`numpy==2.4.3`；`deploy/cloud/Dockerfile` 增加 `libglib2.0-0`、`libgomp1` 最小系统库。
  - 文档与证据：`docs/evidence/video-frame-pack/` 12 张 1440×900 走查截图；本记录。
- **验证**：
  - `python -m pytest -q` → **105 passed**（原 97 + 新增 `tests/test_video_frames.py` 8 项：识图配置与 Key 不回显/不进日志、garment-name tags 与独立配置路由、tags/pick 解析单元、视频流式上传校验/清晰度选帧/768 缩略图/临时视频删除/过期清理、AI 挑图 mock 请求与错误/helper 回退、抽帧包持久化/图片读取/to-refs/删除/重启恢复、`/admin/studio` 子路径鉴权与 URL、前端接线契约）。
  - `node --check src/static/js/app.js src/static/js/api.js` 通过；`tests/test_frontend_assets.py` 字面色值/Token 契约通过。
  - 隔离 `ST_DATA_DIR` + 本地 loopback mock 识图服务（非真实 Key、非付费 API）Playwright 无头 1440×900 全链路走查：预设建任务 → 视频抽帧（文件选择 + 粘贴 + 拖拽均已验证）→ 12 帧均匀抽取（960×540 原图 / 768×432 缩略图）→ AI 挑 6 帧置顶并自动勾选（类别/理由/garmentPrompt 正确显示）→ 手动取消/补选、原图灯箱 → 「保存并填入参考图」保存抽帧包并填入 6 张参考图 → 资产库抽帧包打开、减去 1 帧后「填入当前参考图」追加 5 张（6→11）→ 单独「保存抽帧包」保留弹窗且右栏新增第 2 个包 → 设置页回显识图接口/模型与「Key 已配置」；console errors = 0，page errors = 0。截图 `docs/evidence/video-frame-pack/01-home.png` … `12-settings-vision.png`。
- **账本**：pytest 97→105；后端模块 13→15（+`frames.py`、`frame_packs.py`）；前端文件 6→6；新增 API 接口 10 个；新增设置项 2 个（`visionEndpoint`、`visionModel`）+ 独立密钥条目 1 个；CSS 新增 `.vf-*`/`.frame-lightbox` 约 20 条，字面色值 0→0；依赖新增 2 项（opencv-python-headless、numpy）。
- **有意变更**：AI 写名称响应在原有 `name` / `sellingPoint` 基础上新增 `tags`；识图 / 文案 AI 未配置时继续使用旧 helper 配置（存量兼容），部分配置时显式报错不静默回退；上传原视频仅作临时抽帧，处理完成即删除；未保存抽帧会话 24 小时后自动清理。
- **遗留**：本机无 Docker 守护进程，未做镜像实机构建验证（已确认 PyPI 提供 cp314/abi3 轮子与 Debian trixie 系统包名；随下次授权部署在服务器验证）。未部署到 `tencent-ti8h`，未触碰线上。


### 2026-12-25 · 商家端黑盒平拍接口（`feat/merchant-flat-api`）

- **范围**：为手机商家端（`/m/`，由同机 `card-serve` 通过内网令牌代理调用）提供「AI 一键出平拍图 + 自动写文案」所需的 Studio 侧内部接口；所有商家任务与临时数据隔离于管理员历史图池之外，并增加视频抽帧全局并发上限。
- **改动**：
  - `src/server/config.py`：新增 `VIDEO_EXTRACT_CONCURRENCY=2`、`MAX_MERCHANT_REFS=3`、`MAX_MERCHANT_ID_LENGTH=64`、`MERCHANT_JOB_TTL_SECONDS=24h`。
  - `src/server/settings.py`：`settings.json` 新增可选 `merchantFlatPresetId`（默认空；未配置时自动匹配名称含「平拍」的第一个预设）；公开设置回传该字段但不下发任何提示词/密钥。
  - `src/server/merchant_jobs.py`（新增）：`MerchantJobService` 独立任务队列与落盘目录 `ST_DATA_DIR/tmp/merchant-jobs/<merchantId>/<jobId>/`；`submit_flat_lay` 校验 1~3 张图片并强制解析服务端平拍预设（提示词/尺寸/渠道/模型全部来自预设与全局设置，不接受调用方覆盖）；任务状态 `queued/running/succeeded/failed`，`job.json` 不保存提示词/模型/渠道/API Key；成功后保存 `original.*` 与 `thumb.jpg`；失败错误经脱敏并截断；所有查询按 `merchantId` 校验归属（跨商家统一 404）；`cleanup_expired()` 与周期清理删除 24 小时前任务，`recover_on_startup()` 把重启遗留的 queued/running 任务标记 failed。
  - `src/server/jobs.py`：`_resolve_request` 支持服务端临时参考图路径 `ref_paths`（跳过资产/历史图池校验）；新增 `resolve_merchant_request()` 固定套用预设。
  - `src/server/app.py`：
    - 新增内部接口（全部校验 `X-Studio-Internal-Token`）：`POST /api/internal/merchant/flat-lay`（multipart 1~3 张 `files`，或 JSON/multipart `sessionId + frameIndices` 复用抽帧会话原帧）；`GET /api/internal/merchant/jobs/{jobId}?merchantId=...`（仅返回 `jobId/status/error?` 白名单字段）；`GET /api/internal/merchant/jobs/{jobId}/image?merchantId=...&variant=original|thumb`。
    - 拒绝请求中携带 `prompt/model/channel/channelId/channelOverride/modelOverride/channelName/size`（400 `UNSUPPORTED_FIELD`）。
    - `POST /api/ai/garment-name` 新增支持 `{merchantId, jobId}` 直接读取商家任务成片并返回 `{name, sellingPoint, tags}`，不经管理员历史图池。
    - `PUT /api/settings` 保存 `merchantFlatPresetId` 时校验预设存在。
    - 视频抽帧 `POST /api/video-frames/extract` 用锁限制全局最多 2 路并发（超出 429 `VIDEO_EXTRACT_BUSY`），抽帧工作放线程池并确保槽位在 finally 释放；启动清理抽帧临时会话，退出取消清理任务并安全关闭商家任务。
  - 前端：`app.js` 设置页新增「商家端平拍预设」下拉（空 = 自动匹配名称含「平拍」的预设）与当前生效/缺失提示，保存提交 `merchantFlatPresetId`；不新增字面色值。
  - 测试与文档：新增 `tests/test_merchant_flat.py` 7 项；本记录。
- **验证**：
  - `python -m pytest -q tests/test_merchant_flat.py` → **7 passed**；覆盖预设设置校验与公开字段、显式/自动/删除/空提示词预设、参数覆盖拒绝、1~3 张与损坏图片校验、视频会话 `sessionId + frameIndices` 与 AI 挑图复用、任务目录与 `history.json` 隔离、状态/错误/图片白名单与脱敏、跨 `merchantId` 404、缺失/错误内部令牌 401、成片 `{merchantId, jobId}` 写文案、24h 清理与重启恢复、视频抽帧第 3 路 429 与释放后恢复、前端设置接线。
  - `python -m pytest -q` → **112 passed, 1 warning**（105 + 7；warning 仍为 starlette TestClient 弃用提示）；`node --check src/static/js/app.js src/static/js/api.js src/static/js/ui.js` 通过；`tests/test_frontend_assets.py` 字面色值/Token 契约通过。
  - 本地浏览器冒烟（uvicorn 127.0.0.1:8798 + 隔离 `ST_DATA_DIR` + Playwright Chromium 1440×900）：设置页出现「商家端平拍预设」下拉，默认空值提示「自动匹配：平拍图 · 4:3」，选择「模特上身图」后提示「当前绑定：模特上身图 · 3:4 · 跟随全局默认渠道」，保存后重开设置回显一致且 `/api/settings.merchantFlatPresetId` 落盘，再清空保存恢复自动匹配；console/page errors = 0。
  - 本机未调用任何真实外部 API，未部署到 `tencent-ti8h`。
- **账本**：pytest 105→112；后端模块 15→16（+`merchant_jobs.py`）；前端文件 6→6；新增内部 API 路由 3 个（`flat-lay`、任务状态、任务图片）+ `garment-name` 扩展分支；新增设置项 1 个（`merchantFlatPresetId`）；CSS 0 条新增，字面色值 0→0。
- **有意变更**：视频抽帧由无并发限制改为全局最多 2 路，超出返回 429；商家任务图片接口默认 `variant=original`，任务未完成/失败分别返回 409 `MERCHANT_JOB_NOT_READY` / `MERCHANT_JOB_FAILED`；`PUT /api/settings` 拒绝不存在的 `merchantFlatPresetId`（400 `PRESET_NOT_FOUND`）。无功能移除。
- **遗留**：未部署 `tencent-ti8h:/opt/apps/studio`，未在 `womenswear-card` 接入 `card-serve` 代理与 `/m/` 前端；待用户确认后部署并进入下一仓库联调。

### 2026-12-28 · 识图 / 文案 AI 独立配置「测试连接」

- **需求（用户原话）**：「这个也需要加一个测试连接」（附设置为「识图 / 文案 AI（独立配置）」区域的截图）。
- **现状根因**：生图渠道已有 `POST /api/settings/probe` → `ProviderClient.probe()` 的 `/models` 非生成探针，但识图 / 文案 AI 的独立配置（`visionEndpoint` / `visionModel` / `VISION_SECRET_KEY`）只有保存与清除，没有任何连通性探测入口，用户保存前无法确认地址与 Key 是否可用。
- **改动**：
  - `src/server/prompt_ai.py`：新增 `build_models_endpoint()`（由 `build_chat_endpoint()` 推导同源 `/models`，去掉 `/chat/completions` 后拼接 `/models`）、`_redact_secret()`（消息中若出现 Key 替换为 `[已隐藏]`）与 `_parse_probe_models()`；`PromptAiClient.probe()` 使用 GET `/models` + `Authorization: Bearer`，不重定向、`trust_env=False`，复用 `PROBE_TIMEOUT_SECONDS` / `MAX_PROBE_BYTES`，状态映射与生图探针一致：`ok` / `reachable_untested`（404/405 或返回非 JSON）/ `auth_failed`（401/403）/ 其它非 2xx 报上游脱敏消息，成功消息为「连接正常，鉴权成功（可用模型 N 个）」；不触发对话、生成或计费。
  - `src/server/app.py`：新增 `POST /api/settings/vision-probe`。请求体 `endpoint` / `apiKey` 均为可选：已填写则优先使用（支持测试未保存的输入），否则使用已保存的识图接口地址与独立 Key；接口地址、Key、模型三项全空时回退旧 helper 配置；缺接口地址 400 `ENDPOINT_MISSING`，缺 Key 400 `KEY_MISSING`；日志仅记录 `probe vision status=...`，不记录 Key。
  - `src/static/js/api.js`：新增 `probeVision(payload)`。
  - `src/static/js/app.js`：设置页「识图 / 文案 AI（独立配置）」增加 `data-act="probe-vision"`「测试连接」按钮与行内结果 `[data-probe-result="vision"]`（`ok` / `warn` / `fail`）及 toast；请求中禁用按钮防重复点击，完成后恢复；复用现有 `.probe-row` / `.probe-result` 样式，无新增字面色值。
  - `tests/test_video_frames.py`：新增识图探针测试（缺地址/缺 Key 400、已保存配置与 Key 走 `GET /v1/models` + Bearer、未保存的 `/v1/chat/completions` 输入推导同源 `/models`、401→`auth_failed` 且消息不泄露 Key、404→`reachable_untested`、清除识图 Key 后 `KEY_MISSING`、识图三项全空回退 helper 配置、日志不含 Key、`build_models_endpoint` 推导）；前端接线断言补充 `probe-vision` / `data-probe-result="vision"` / `probeVision`。
  - 文档与证据：本记录；`README.md` 更新测试数与使用流程；截图 `docs/evidence/vision-probe/01-settings-vision-probe.png`。
- **验证**：
  - `python -m pytest -q` → **113 passed, 1 warning**（112 + 1；warning 仍为 starlette TestClient 弃用提示）。
  - `node --check src/static/js/app.js src/static/js/api.js` 通过；`python -m pytest -q tests/test_frontend_assets.py` → **6 passed**（字面色值/Token 契约）。
  - 隔离 `ST_DATA_DIR` + 本地 loopback mock 识图服务（仅接受 `GET /v1/models`，其余 404/500，非真实 Key、非付费 API）启动 `python src/run.py --port 18798 --no-browser`，无头 Chromium 1440×900 走查：打开设置，在「识图 / 文案 AI（独立配置）」填入未保存的接口地址 `http://127.0.0.1:18799/v1/chat/completions`、模型 `vision-v1`、Key，点击「测试连接」→ 请求仅 1 条 `POST /api/settings/vision-probe`，行内结果为 `probe-result ok` /「连接正常，鉴权成功（可用模型 2 个）」，按钮恢复可用，toast「连接正常」；console/page errors = 0。
  - 本机未调用任何真实外部 API，未部署。
- **账本**：pytest 112→113；后端模块 16→16；前端文件 6→6；新增 API 路由 1 个（`POST /api/settings/vision-probe`）；新增设置项 0 个；CSS 新增 0 条，字面色值 0→0。
- **有意变更**：无默认值变化、无功能移除。
- **遗留**：未部署到 `tencent-ti8h:/opt/apps/studio`（本轮无部署授权）；仅本地提交，未 push。

### 2026-12-28 · 商家端视频抽帧参考图上限放宽到 5 张

- **背景**：手机商家端 `/m/` 视频抽帧由 1–3 张调整为 1–5 张，需确认下游 Studio 商家黑盒接口不会因旧的 3 张上限返回 400；图片上传模式仍保持 1–3 张不变。
- **改动**：
  - `src/server/config.py`：新增 `MAX_MERCHANT_FRAME_REFS = 5`（`MAX_MERCHANT_REFS = 3` 保持为图片上传上限）。
  - `src/server/app.py`：`parse_frame_indices()` 上限改用 `MAX_MERCHANT_FRAME_REFS`（错误文案 `frameIndices 需为 1~5 个帧编号`）；`POST /api/internal/merchant/flat-lay` 仅在 `sessionId + frameIndices`（JSON 或 multipart）路径把 `max_refs=MAX_MERCHANT_FRAME_REFS` 传给任务服务，multipart 上传图片仍按 `MAX_MERCHANT_REFS=3` 校验。
  - `src/server/merchant_jobs.py`：`submit_flat_lay(merchant_id, images, *, max_refs=MAX_MERCHANT_REFS)` 接受可选上限参数，默认仍为 3；无图片/超限错误文案随 `max_refs` 生成。
  - `tests/test_merchant_flat.py`：视频抽帧用例改为 5 个帧编号 `[0,1,2,3,4]` 成功（断言 provider 收到 5 张参考图），第 6 个 `[0,1,2,3,4,5]` 返回 400 `INVALID_ARGUMENT`；保留 4 张图片上传被拒的既有断言。
- **验证**：`python -m pytest -q tests/test_merchant_flat.py` → **7 passed, 1 warning**；`python -m pytest -q` → **113 passed, 1 warning**（过程中两次出现 `tests/test_launcher.py::test_main_health_cold_start` 冷启动 15 秒超时，单跑 1 passed / `test_launcher.py` 6 passed，最终全量通过，判断为本机负载导致的偶发超时）。
- **账本**：pytest 113→113；后端模块 16→16；前端文件 6→6；API 路由 0 新增；配置常量 +1（`MAX_MERCHANT_FRAME_REFS`）；字面色值 0→0。
- **有意变更**：商家端 `sessionId + frameIndices` 抽帧提交上限由 3 张放宽到 5 张；multipart 图片上传上限维持 3 张；任务 `job.json`、响应字段与隔离逻辑不变。
- **遗留**：需与 `womenswear-card` 同步部署后生效；本轮仅本地提交，未部署。

### 2026-12-28 · 修复视频抽帧 AI 挑图在上游返回空内容 / 解析失败

- **现状根因**：`/m/` 线上真实视频（20 帧）触发 AI 推荐失败，卡片端显示「AI 推荐暂不可用，请手动勾选 1–5 张画面」；Studio 日志为 `ai frame-pick failed ... code=PROMPT_AI_FAILED` / `PROMPT_AI_PARSE_FAILED`。容器内复现与上游响应检查确认：识图模型 `deepseek-flash` 为推理型模型，`completion_tokens` 同时计入 `reasoning_content`（20 帧挑图思考内容实测约 1.5k–2.3k tokens），而 `build_pick_payload()` 原 `max_tokens=1600` 会被思考过程耗尽，导致 `message.content` 为空（`PROMPT_AI_FAILED: 辅助模型返回内容为空`）或 JSON 被截断（`PROMPT_AI_PARSE_FAILED`）。同配置下 `garment-name` 单图调用正常，仅 20 帧挑图触发。
- **改动**：
  - `src/server/prompt_ai.py`：新增 `PICK_MAX_TOKENS = 4096`，`build_pick_payload()` 的 `max_tokens` 由 1600 改为 `PICK_MAX_TOKENS`（覆盖推理过程 + 6 条 picks + garmentPrompt 的完整 JSON 输出）。
  - `tests/test_video_frames.py`：AI 挑图请求断言补充 `max_tokens == PICK_MAX_TOKENS == 4096`，防回退。
- **验证**：
  - `python -m pytest -q tests/test_video_frames.py` → **9 passed, 1 warning**；`python -m pytest -q` → **113 passed, 1 warning**。
  - 服务器 Studio 容器内只读探针调用真实识图上游（复用该视频已落盘的 20 帧，不修改线上代码）：`max_tokens=4096` 时 `finish_reason=stop`，`content` 返回 6 条 picks + garmentPrompt，`completion_tokens=2251`（原 1600 预算确实不足）；同一 payload 在线上 `max_tokens=1600` 复现 502「辅助模型返回内容为空」。
- **账本**：pytest 113→113；后端模块 16→16；前端文件 6→6；API 路由 0 新增；配置常量 +1（`PICK_MAX_TOKENS`）；字面色值 0→0。
- **有意变更**：视频抽帧 AI 挑图单次请求输出预算 `max_tokens` 1600→4096；提示词、返回结构、超时与解析逻辑不变。
- **遗留**：需本地提交并部署 `tencent-ti8h:/opt/apps/studio` 后线上生效；本轮未部署、未 push。

### 2026-12-28 · 商家端「AI 生图 → 模特图」Studio 侧能力（批次 1）

- **范围**：为手机商家端 `/m/` 模特图提供 Studio 内置预设模特/场景选项、模特图黑盒任务接口与 3:4 输出；v1 固定 4 个预设模特 + 3 个场景，不做后台增删改管理界面。
- **改动**：
  - `src/server/model_options.py`（新增）：内置 4 个模特人设（通勤简约 / 法式知性 / 清新甜美 / 休闲街头，对应 3:4 占位底图 `commute.jpg` / `french.jpg` / `sweet.jpg` / `casual.jpg`）与 3 个场景（纯色棚拍 / 极简室内 / 自然街拍）；`list_model_options()` 仅返回展示字段与默认项；`resolve_model_option()` / `resolve_scene()` / `model_image_path()` 校验；`build_model_prompt()` 组合基础预设、模特人设、场景与「服装参考图在前、模特人设图最后」的多图顺序说明，并固定要求 3:4 竖版全身/七分身。
  - `src/server/assets/model-presets/`（新增）：4 张 960×1280（3:4）JPEG 占位底图（当前为 `PLACEHOLDER` 示意人形图，部署前替换为最终定稿图，保持同名同规格即可）。
  - `src/server/settings.py`：新增 `merchantModelPresetId`（默认空，校验/更新/归一化）；`app.py` 的 `PUT /api/settings` 校验绑定预设存在，公开设置增加该字段。
  - `src/server/config.py`：新增 `MODEL_OUTPUT_SIZE = "3:4"`。
  - `src/server/jobs.py`：新增 `resolve_merchant_model_request()`，复用服务端预设渠道/模型解析，Prompt 与尺寸由服务端传入。
  - `src/server/merchant_jobs.py`：抽出参考图校验/任务入队公共逻辑；新增 `resolve_merchant_model_preset()`（显式 `merchantModelPresetId` 优先，空时匹配名称含「模特」的预设，默认 `p-model`）与 `submit_model_shot()`；将模特人设图复制进任务 `refs/` 并固定排在服装参考图之后；任务元数据记录 `kind=model/modelId/sceneId`，响应白名单不变。
  - `src/server/app.py`：新增内部接口 `GET /api/internal/merchant/model-options`、`GET /api/internal/merchant/model-options/models/{modelId}/image`、`POST /api/internal/merchant/model-shot`（multipart 1–3 张服装图，或 JSON `sessionId + frameIndices` 1–5 帧；拒绝未知字段与 `prompt/model/channel/size` 覆盖）；复用现有任务状态/图片/清理/重启恢复链路。
  - `src/static/js/app.js`：设置页新增「商家端模特图使用的预设」下拉与生效提示（`set-merchant-model-preset` / `merchantModelPresetId` / `merchantModelPresetInfo`），无新增字面色值。
  - `tests/test_merchant_model.py`（新增 5 项）：选项与 3:4 素材校验、设置绑定校验、模特图 multipart 成功与 Prompt/参考图顺序/强制 3:4、自定义预设与预设缺失/无效、输入白名单/数量/非法选项/视频抽帧 5 帧 + 人设图、失败脱敏与不写管理员历史。
  - `README.md`：测试数 113→118。
- **验证**：
  - `python -m pytest -q tests/test_merchant_model.py tests/test_merchant_flat.py tests/test_frontend_assets.py` → **18 passed, 1 warning**。
  - `python -m pytest -q` → **118 passed, 1 warning**（warning 仍为 starlette TestClient 弃用提示）。
  - 本批全部使用 mock provider，不调用真实付费外部 API。
- **账本**：pytest 113→118；后端模块 16→17（+`model_options.py`）；前端文件 6→6；新增内部 API 路由 3 个；新增设置项 1 个（`merchantModelPresetId`）；CSS 新增 0 条，字面色值 0→0；素材新增 4 张 JPEG。
- **有意变更**：商家端新增模特图任务类型，复用现有任务队列/状态/图片/TTL 与预设机制；模特图固定 3:4 输出；既有平拍接口行为不变（仅 job.json 增加 `kind` 字段）。
- **遗留**：4 张预设模特图为占位图，部署前需替换为最终 3:4 定稿图；`womenswear-card` BFF 与 `/m/` 前端接入见批次 2/3；本批仅本地提交，未部署、未 push。

### 2026-12-28 · 正式模特底图替换（v1 首批 2 个模特）

- **范围**：从两张多视图人设图中裁出左下角「单人正面全身站姿」区域，替换占位图为 v1 首批 2 个正式预设模特。
- **改动**：
  - `src/server/assets/model-presets/`：删除 `commute.jpg` / `sweet.jpg` / `casual.jpg` 占位图；写入正式底图 `french.jpg`（来自微卷盘发人设图左下角单人正面全身，裁切 429×572 后规整为 960×1280 3:4 JPEG，去除白边分隔线并保留纯灰背景）与 `minimal.jpg`（来自长直发人设图左下角单人正面全身，裁切 429×572 后规整为 960×1280 3:4 JPEG，去除白边分隔线并保留纯灰背景）。
  - `src/server/model_options.py`：内置模特由 4 个占位选项调整为 2 个正式选项：`m-french` 法式温柔（`french.jpg`）、`m-minimal` 极简高冷（`minimal.jpg`）；默认模特保持 `m-french`；同步更新人设 Prompt 描述。
  - `tests/test_merchant_model.py`：断言 `MODEL_OPTIONS` 数量为 2、名称为「法式温柔 / 极简高冷」、素材目录仅包含被引用的 JPEG；相关 modelId、人设文件名与 Prompt 断言同步更新。
- **验证**：`python -m pytest -q tests/test_merchant_model.py tests/test_merchant_flat.py tests/test_frontend_assets.py` → **18 passed, 1 warning**；`python -m pytest -q` → **118 passed, 1 warning**。
- **账本**：模特预设 4→2；素材文件 4→2；其他模块/路由/设置项不变；字面色值 0→0。
- **有意变更**：预设模特列表由 4 个占位项收敛为 2 个正式项，默认模特 ID 由 `m-commute` 改为 `m-french`；前端横向卡片兼容任意数量（2 个正常展示），3 个场景与 3:4 输出不变。
- **上线与真实冒烟（2026-12-28）**：
  - 备份线上 Studio `src` 到 `/opt/backups/studio/src-20261228-161736.tar.gz`，同步本地提交 `b7258c2` 的 `src`（archive SHA-256 `fe582c9f...`）并以 `PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/` 重建 `shengtu-workbench`，容器恢复 `Up (healthy)`；未改 `.env`、Caddy、PG 迁移或 `AGENTS.md`，未 push。
  - 线上核验：`/admin/studio/healthz` 200；内部 `model-options` 返回 2 个模特（`m-french` / `m-minimal`）+ 3 个场景 + `size=3:4`；两张底图均 200 JPEG，字节数 87,538 / 143,233，SHA-256 与本地正式素材一致（`068e8710...` / `a3b0d464...`）。
  - 1 次真实上游多图冒烟（`openai_compat` / `gpt-image-2.6`，全局预设 `p-model`「模特上身图」）：`merchant-model-20261228` 提交 3 张服装参考图 + `m-french` 人设 + `studio` 场景，任务 `mj-ff14762f186244a6b4f1b51aa53c8ef8` 成功，耗时 52.12s；输出 PNG 1536×2048（完整解码、无截断，3,070,429 字节），画面为单人正面全身 3:4 灰底，无拼图串台。

### 2026-12-28 · 更换上半身自然穿搭模特底图并优化搭配提示词

- **范围**：将两张正式模特底图替换为 3:4 上半身自然穿搭棚拍图（简约基础款上衣 + 高腰西装裤、自然插兜站姿），并同步优化 `build_model_prompt` 的服装类别搭配规则。
- **改动**：
  - `src/server/assets/model-presets/french.jpg` / `minimal.jpg`：由新图（864×1152 PNG，严格 3:4）无裁切 LANCZOS 规整为 960×1280 3:4 JPEG（quality 92, optimize）；`french.jpg` 106,877 字节 SHA-256 `0a29b4e28ed712081addbef58e69c3a3dac9926501610b2b202a9cacb9812920`，`minimal.jpg` 118,398 字节 SHA-256 `d04b04b2a264374c6fa8e26a19d8400870ba12c28268e94419b622f8e43c4e8e`。
  - `src/server/model_options.py`：两条 `promptHint` 统一为「自然松弛的商业 Lookbook 站姿」；`build_model_prompt` 明确主款严格还原颜色、版型、领口与面料细节，保留最后一张人设底图的人脸特征、发型、气质与站姿；补充上衣/外套（协调搭配基础款高腰裤或半裙）、裤装/半裙（配简约纯色基础款上衣）、连衣裙/套装（整体自然上身）三类搭配规则；输出固定 3:4 竖版单张，构图保持上半身或七分身自然比例。
  - `tests/test_merchant_model.py`：新增 `test_build_model_prompt_adapts_garment_categories_and_keeps_lookbook_pose` 覆盖新提示词条款与人设底图姿势描述；既有模特图任务断言补充新条款，底图规格仍断言 960×1280 JPEG。
- **验证**：`python -m pytest -q tests/test_merchant_model.py tests/test_merchant_flat.py tests/test_frontend_assets.py` → **19 passed, 1 warning**；`python -m pytest -q` → **119 passed, 1 warning**（warning 仍为 starlette TestClient 弃用提示）。
- **账本**：pytest 118→119；后端模块 17→17；路由/设置项 0 新增；素材仍 2 张 JPEG；字面色值 0→0。
- **有意变更**：正式模特底图由全身立正图替换为上半身自然穿搭棚拍图；模特图提示词由通用「全身或七分身」调整为按服装类别自动搭配，并明确保持自然松弛 Lookbook 站姿。
- **上线与真实冒烟（2026-12-28）**：
  - 备份线上 Studio `src` 到 `/opt/backups/studio/src-20261228-164935.tar.gz`，同步本地提交 `f8f23a9` 的 `src`（archive SHA-256 `be68d0ae...`）并以 `PIP_INDEX_URL=https://mirrors.aliyun.com/pypi/simple/` 重建 `shengtu-workbench`，容器 `Up (healthy)`；仅部署 Studio，未触碰 card-serve、PG、`.env`、Caddy 或 `AGENTS.md`，未 push。
  - 线上核验：`/admin/studio/healthz` 200；内部 `model-options` 200（2 模特 / 3 场景 / `size=3:4`）；`m-french` / `m-minimal` 底图均 200 JPEG，分别 106,877 / 118,398 字节，SHA-256 `0a29b4e2...` / `d04b04b2...` 与本地一致；容器内文件哈希一致且仅含 2 张 JPEG。
  - 真实冒烟（仅 1 次，`openai_compat` / `gpt-image-2.6`）：提交 1 张纯上衣参考图（砖红色长袖排扣上衣）+ `m-french` + `studio`，任务 `mj-dde7be9bf30443618ad0927473d603df` 成功，耗时 26.05s；输出 PNG 1536×2048（4,424,740 字节，完整解码无截断）。目视：单人 3:4 上半身棚拍、人脸/发型/微卷盘发与自然插兜气质保留，主款砖红颜色、排扣与方圆领口还原准确，画面自然无拼图串台；因参考图本身为长款上衣/外套版型，成片呈长款上衣/连衣短裙观感、未露出高腰裤下装，下装搭配规则本次未直接体现。

### 2026-12-28 · 视频一键后台上新（批次 1 · Studio）

- **范围**：为 card-serve 视频一键后台上新流水线准备 Studio 侧能力：底图版本哈希与防缓存、平拍→模特串行 Prompt、文案分类匹配、平拍最多 5 关键帧、`card` 优化图变体、`requestId` 幂等键与 18 MiB 视频上限。
- **改动**：
  - `src/server/model_options.py`：新增 `file_version()` / `model_image_version()`，`list_model_options()` 每个模特返回 `imageVersion`（图片内容 SHA-256 前 16 位）；`build_model_prompt()` 增加平拍图→上身效果串行约束（保持领口/门襟/扣子/图案/颜色/面料一致，不虚构装饰，不保留平拍桌面/衣架/摆拍痕迹）。
  - `src/server/app.py`：模型底图接口支持 `?v=`，当前版本命中时返回 `private, max-age=31536000, immutable`，未命中/无版本保持 `private, max-age=3600`；`/api/ai/garment-name` multipart/JSON 支持可选 `categories`（JSON 字符串或数组），把分类列表送入识图模型并返回 `categoryId/categoryName/categoryConfidence`；`POST /api/internal/merchant/flat-lay` 支持 `requestId` 与 `pipelineKeyframes`（为真时 multipart 允许 1–5 张，默认为 1–3 张；session 模式仍最多 5 张）；`model-shot` 支持 `requestId` 并加入字段白名单。
  - `src/server/prompt_ai.py`：`NAME_PROMPT` 拆分为 `NAME_PROMPT_RULES` + 动态 `build_name_prompt(categories)`；新增 `parse_garment_categories()`（格式/数量/重复校验）；新增 `NAME_CATEGORY_MIN_CONFIDENCE = 0.6`，`parse_name_content(..., categories=...)` 校验分类 ID 必须属于传入列表（也支持唯一分类名），低于阈值返回 `categoryId=null`；`garment_name()` 仅在传入 `categories` 时返回分类字段，旧调用保持兼容。
  - `src/server/card_images.py`（新增）：`make_card_jpeg()` 生成最长边 ≤1600px、体积 ≤300 KiB 的 JPEG（自适应质量/尺寸，透明图白底合成），对齐 card-serve PG 手机媒体策略。
  - `src/server/frame_packs.py`：抽帧会话图片接口新增 `variant=card`，首次请求时由原图惰性生成并缓存 `frames/<index>-card.jpg`，非法 variant 文案同步更新。
  - `src/server/merchant_jobs.py`：新增 `validate_request_id()`；`submit_flat_lay()` / `submit_model_shot()` 支持 `requestId`，同商家相同 requestId 返回已有任务（不重复生成，磁盘元数据可跨重启识别），`job.json` 记录 requestId 但状态响应白名单不暴露；任务图片接口新增 `variant=card`，成功后惰性生成并缓存 `card.jpg`；非法 variant 文案同步更新。
  - `src/server/config.py`：`MAX_VIDEO_BYTES` 由 300 MiB 收口为 18 MiB；新增 `CARD_IMAGE_MAX_EDGE = 1600` / `CARD_IMAGE_MAX_BYTES = 300 * 1024`。
  - `src/static/js/app.js`：视频上传前端限制同步改为 18 MiB、提示文案改为「视频文件不能超过 18 MiB」。
  - `tests/test_merchant_model.py` / `tests/test_merchant_flat.py` / `tests/test_video_frames.py`：新增/补充 `imageVersion` 与 `?v=` 缓存头、平拍 Prompt 条款、`requestId` 幂等与非法值、`card` 变体（JPEG/≤1600/≤300KiB）、平拍 5 关键帧与超限拒绝、分类匹配/低置信度/非法分类 ID/旧返回兼容、18 MiB 常量断言。
  - 文档：本记录；`README.md` 更新测试数 118→122。
- **验证**：
  - 定向：`python -m pytest -q tests/test_merchant_model.py tests/test_merchant_flat.py tests/test_video_frames.py` → **25 passed, 1 warning**。
  - 全量：`python -m pytest -q` → **122 passed, 1 warning**（首次全量出现 1 次 `tests/test_launcher.py::test_main_health_cold_start` 冷启动 15 秒超时，单跑 `test_launcher.py` 6 passed，重跑全量 122 passed；warning 仍为 starlette TestClient 弃用提示）。
  - 全程使用 mock provider / `httpx.MockTransport`，未调用真实上游，未部署。
- **账本**：pytest 119→122；后端模块新增 1 个（`card_images.py`）；前端文件 6→6；新增内部 API 路由 0 个（均为既有接口扩展）；配置常量 +2；字面色值 0→0。
- **有意变更**：视频上限 300 MiB→18 MiB（前后端/接口统一）；模型底图接口新增可选 `variant=card` 与 `?v=` 缓存命中策略；`flat-lay` multipart 在 `pipelineKeyframes=1` 时上限 3→5（默认仍 3）；`garment-name` 传入 `categories` 时响应增加分类字段；商家任务接口接受可选 `requestId` 幂等键与 `pipelineKeyframes`，未传时行为不变。
- **遗留**：需在 `womenswear-card` 批次 2–5 接入分类字段、`card` 变体、`pipelineKeyframes` 与 `requestId`；本轮仅本地提交，未迁移、未部署、未 push。
