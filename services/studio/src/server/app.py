"""FastAPI 应用：本地静态工作台 + /api/* 业务接口。"""
from __future__ import annotations

import asyncio
import json
import os
import re
import secrets as pysecrets
import subprocess
import sys
import threading
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, FastAPI, File, Form, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import (
    APP_NAME,
    APP_VERSION,
    CHANNEL_DEFAULTS,
    CHANNEL_IDS,
    CHANNEL_NAMES,
    DEFAULT_FRAME_COUNT,
    MAX_FRAME_COUNT,
    MAX_IMAGE_BYTES,
    MAX_MERCHANT_FRAME_REFS,
    MAX_MERCHANT_REFS,
    MAX_VIDEO_BYTES,
    MIN_FRAME_COUNT,
    STATIC_DIR,
    VIDEO_EXTENSIONS,
    VIDEO_EXTRACT_CONCURRENCY,
    VISION_TIMEOUT_SECONDS,
    default_data_dir,
    env_base_path,
    env_cloud_mode,
    env_internal_token,
    normalize_base_path,
)
from .errors import AppError
from .frame_packs import FramePackService
from .history import HistoryService
from .jobs import JobManager
from .library import LibraryService
from .merchant_jobs import MerchantJobService, validate_merchant_id
from .model_options import file_version, list_model_options, model_cover_path
from .outputs import list_history_outputs
from .presets import PresetService
from .prompt_ai import PromptAiClient, parse_garment_categories
from .providers import ProviderClient
from .settings import (
    VISION_SECRET_KEY,
    SecretsService,
    SettingsService,
    default_settings,
    is_dpapi_available,
    is_secret_storage_available,
    secret_backend,
    validate_settings,
)
from .store import JsonStore, is_valid_id, new_id, validate_image_bytes


def _default_open_directory(path: str) -> None:
    """用系统文件管理器打开目录（Windows 优先 os.startfile）。"""
    if os.name == "nt":
        os.startfile(path)  # type: ignore[attr-defined]
    elif sys.platform == "darwin":
        subprocess.Popen(["open", path])
    else:
        subprocess.Popen(["xdg-open", path])


def _new_token() -> str:
    return os.environ.get("ST_TOKEN") or pysecrets.token_urlsafe(24)


def create_app(
    data_dir: str | Path | None = None,
    token: str | None = None,
    open_directory=None,
    provider_client: ProviderClient | None = None,
    *,
    base_path: str | None = None,
    cloud_mode: bool | None = None,
    internal_token: str | None = None,
    prompt_ai_client: PromptAiClient | None = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        frame_service = getattr(application.state, "frame_pack_service", None)
        if frame_service is not None:
            frame_service.cleanup_expired()
        merchant_service = getattr(application.state, "merchant_job_service", None)
        cleanup_task = None
        if merchant_service is not None:
            merchant_service.recover_on_startup()
            cleanup_task = asyncio.create_task(merchant_service.cleanup_loop())
        yield
        if cleanup_task is not None:
            cleanup_task.cancel()
            try:
                await cleanup_task
            except asyncio.CancelledError:
                pass
        if merchant_service is not None:
            await merchant_service.shutdown()
        manager = getattr(application.state, "job_manager", None)
        if manager is not None:
            await manager.shutdown()

    app = FastAPI(
        title=APP_NAME, version=APP_VERSION, docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan
    )
    resolved_base = normalize_base_path(base_path if base_path is not None else env_base_path())
    resolved_cloud = env_cloud_mode() if cloud_mode is None else bool(cloud_mode)
    resolved_internal = (internal_token if internal_token is not None else env_internal_token()).strip()
    if resolved_cloud and len(resolved_internal) < 16:
        raise RuntimeError("ST_CLOUD_MODE=1 时必须配置至少 16 字符的 ST_INTERNAL_TOKEN")
    resolved_dir = Path(data_dir).expanduser().resolve() if data_dir else default_data_dir()
    app.state.data_dir = resolved_dir
    app.state.base_path = resolved_base
    app.state.cloud_mode = resolved_cloud
    app.state.internal_token = resolved_internal
    app.state.token = token or _new_token()
    app.state.open_directory = open_directory or _default_open_directory
    app.state.store = JsonStore(resolved_dir)
    app.state.settings_service = SettingsService(app.state.store)
    app.state.secrets_service = SecretsService(app.state.store)
    app.state.preset_service = PresetService(app.state.store)
    app.state.library_service = LibraryService(app.state.store)
    app.state.history_service = HistoryService(app.state.store, app.state.library_service, base_path=resolved_base)
    app.state.frame_pack_service = FramePackService(app.state.store, base_path=resolved_base)
    app.state.video_extract_active = 0
    app.state.video_extract_lock = threading.Lock()
    app.state.provider = provider_client or ProviderClient()
    app.state.prompt_ai = prompt_ai_client or PromptAiClient()
    app.state.job_manager = JobManager(
        store=app.state.store,
        settings_service=app.state.settings_service,
        secrets_service=app.state.secrets_service,
        preset_service=app.state.preset_service,
        library_service=app.state.library_service,
        history_service=app.state.history_service,
        provider_client=app.state.provider,
    )
    app.state.merchant_job_service = MerchantJobService(
        store=app.state.store,
        settings_service=app.state.settings_service,
        preset_service=app.state.preset_service,
        job_manager=app.state.job_manager,
    )

    # ---------- 错误处理 ----------
    @app.exception_handler(AppError)
    async def handle_app_error(_request: Request, exc: AppError):
        return JSONResponse(status_code=exc.status, content=exc.to_dict())

    @app.exception_handler(RequestValidationError)
    async def handle_validation(_request: Request, exc: RequestValidationError):
        return JSONResponse(
            status_code=422,
            content={"error": {"code": "VALIDATION_ERROR", "message": "请求参数无效", "details": {"errors": len(exc.errors())}}},
        )

    # ---------- 鉴权中间件 ----------
    def _relative_path(full_path: str) -> str:
        if resolved_base and (full_path == resolved_base or full_path.startswith(resolved_base + "/")):
            return full_path[len(resolved_base):] or "/"
        return full_path

    @app.middleware("http")
    async def guard(request: Request, call_next):
        rel = _relative_path(request.url.path)
        if resolved_cloud:
            health_path = resolved_base + "/healthz"
            if request.url.path != health_path:
                supplied = request.headers.get("x-studio-internal-token", "")
                if not supplied or not pysecrets.compare_digest(supplied, resolved_internal):
                    return JSONResponse(
                        status_code=401,
                        content={"error": {"code": "UNAUTHORIZED", "message": "内部令牌无效或缺失"}},
                    )
            response = await call_next(request)
        else:
            if rel.startswith("/api/") and rel != "/api/health":
                origin = request.headers.get("origin")
                if origin:
                    host = urlparse(origin).hostname or ""
                    if host not in ("127.0.0.1", "localhost", "::1"):
                        return JSONResponse(status_code=403, content={"error": {"code": "FORBIDDEN_ORIGIN", "message": "仅允许本机来源"}})
                if request.headers.get("sec-fetch-site") == "cross-site":
                    return JSONResponse(status_code=403, content={"error": {"code": "FORBIDDEN_ORIGIN", "message": "禁止跨站请求"}})
                supplied = request.headers.get("x-st-token")
                if not supplied:
                    supplied = request.cookies.get("st_session")
                if not supplied or not pysecrets.compare_digest(str(supplied), str(app.state.token)):
                    return JSONResponse(status_code=401, content={"error": {"code": "UNAUTHORIZED", "message": "会话令牌无效，请从启动器重新打开工作台"}})
            response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Content-Security-Policy", "frame-ancestors 'self'")
        return response

    router = APIRouter(prefix=resolved_base)

    # ---------- 状态 ----------
    def public_settings() -> dict:
        settings = app.state.settings_service.get()
        return {
            "globalChannel": settings["globalChannel"],
            "globalModel": settings["globalModel"],
            "helperChannel": settings["helperChannel"],
            "helperModel": settings["helperModel"],
            "helperEndpoint": settings["helperEndpoint"],
            "visionEndpoint": settings.get("visionEndpoint", ""),
            "visionModel": settings.get("visionModel", ""),
            "hasVisionApiKey": app.state.secrets_service.has_key(VISION_SECRET_KEY),
            "merchantFlatPresetId": settings.get("merchantFlatPresetId", ""),
            "merchantModelPresetId": settings.get("merchantModelPresetId", ""),
            "maxConcurrentJobs": settings["maxConcurrentJobs"],
            "openaiTimeoutSeconds": settings["openaiTimeoutSeconds"],
            "channels": settings["channels"],
            "hasKey": app.state.secrets_service.has_keys(),
        }

    def build_state() -> dict:
        store: JsonStore = app.state.store
        presets = app.state.preset_service.list()
        library = app.state.library_service
        history_state = app.state.history_service.snapshot_state()
        return {
            "dataDir": "" if resolved_cloud else str(store.data_dir),
            "basePath": resolved_base,
            "cloudMode": resolved_cloud,
            "presets": presets,
            "categories": library.list_categories(),
            "assets": library.list_assets(),
            "settings": public_settings(),
            "history": history_state["history"],
            "framePacks": app.state.frame_pack_service.list_packs(),
            "sessions": history_state["sessions"],
            "currentSessionId": history_state["currentSessionId"],
            "issues": list(store.issues),
            "channelMeta": [{"id": cid, "name": CHANNEL_NAMES[cid]} for cid in CHANNEL_IDS],
            "channelDefaults": {cid: dict(CHANNEL_DEFAULTS[cid]) for cid in CHANNEL_IDS},
            "dpapiAvailable": is_dpapi_available(),
            "secretBackend": secret_backend(),
            "secretsAvailable": is_secret_storage_available(),
            "version": APP_VERSION,
        }

    def resolve_vision_ai() -> tuple[str, str, str, str]:
        """解析识图 / 文案 AI 配置；独立配置为空时回退旧 helper 配置以兼容存量安装。"""
        settings = app.state.settings_service.get()
        endpoint = (settings.get("visionEndpoint") or "").strip()
        model = (settings.get("visionModel") or "").strip()
        secrets_service = app.state.secrets_service
        has_vision_key = secrets_service.has_key(VISION_SECRET_KEY)
        if endpoint or model or has_vision_key:
            if not endpoint:
                raise AppError("VISION_ENDPOINT_MISSING", "请先在设置中填写识图 / 文案 AI 的接口地址", 400)
            if not model:
                raise AppError("VISION_MODEL_MISSING", "请先在设置中填写识图 / 文案 AI 的模型 ID", 400)
            api_key = secrets_service.get_key(VISION_SECRET_KEY)
            if not api_key.strip():
                raise AppError("KEY_MISSING", "请先配置识图 / 文案 AI 的 API Key", 400)
            return endpoint, model, api_key, "vision"
        helper_channel = settings["helperChannel"]
        return (
            settings["helperEndpoint"],
            settings["helperModel"],
            secrets_service.get_key(helper_channel),
            "helper:" + helper_channel,
        )

    def require_internal_token(request: Request) -> None:
        expected = resolved_internal
        if not expected:
            raise AppError("INTERNAL_TOKEN_UNAVAILABLE", "服务未配置内部令牌", 403)
        supplied = request.headers.get("x-studio-internal-token", "")
        if not supplied or not pysecrets.compare_digest(supplied, expected):
            raise AppError("UNAUTHORIZED", "内部令牌无效或缺失", 401)

    merchant_forbidden_fields = frozenset(
        {
            "prompt",
            "model",
            "channel",
            "channelId",
            "channelOverride",
            "modelOverride",
            "channelName",
            "size",
        }
    )

    def reject_merchant_fields(fields) -> None:
        found = sorted({str(field) for field in fields if str(field) in merchant_forbidden_fields})
        if found:
            raise AppError(
                "UNSUPPORTED_FIELD",
                "商家端接口不接受提示词/模型/渠道/尺寸参数，请使用服务端平拍预设",
                400,
            )

    def parse_frame_indices(value: Any) -> list[int]:
        parsed: Any
        if isinstance(value, str):
            text = value.strip()
            if not text:
                raise AppError("INVALID_ARGUMENT", "frameIndices 不能为空", 400)
            if text.startswith("["):
                try:
                    parsed = json.loads(text)
                except Exception:
                    raise AppError("INVALID_ARGUMENT", "frameIndices 格式无效", 400)
            else:
                parts = [part for part in re.split(r"[,\s]+", text) if part]
                try:
                    parsed = [int(part) for part in parts]
                except ValueError:
                    raise AppError("INVALID_ARGUMENT", "frameIndices 需为整数数组", 400)
        elif isinstance(value, list):
            parsed = value
        else:
            raise AppError("INVALID_ARGUMENT", "frameIndices 需为整数数组", 400)
        if not isinstance(parsed, list) or not (1 <= len(parsed) <= MAX_MERCHANT_FRAME_REFS):
            raise AppError("INVALID_ARGUMENT", f"frameIndices 需为 1~{MAX_MERCHANT_FRAME_REFS} 个帧编号", 400)
        indices: list[int] = []
        for item in parsed:
            if isinstance(item, bool) or not isinstance(item, int):
                raise AppError("INVALID_ARGUMENT", "frameIndices 需为整数数组", 400)
            if item in indices:
                raise AppError("INVALID_ARGUMENT", "frameIndices 不能重复", 400)
            indices.append(item)
        return indices

    def load_session_images(session_id: str, indices: list[int]) -> list[bytes]:
        service = app.state.frame_pack_service
        session = service.get_session(session_id)
        frames = session.get("frames") or []
        images: list[bytes] = []
        for index in indices:
            if index < 0 or index >= len(frames):
                raise AppError("INVALID_ARGUMENT", "frameIndices 超出抽帧范围", 400)
            path = service.session_frame_path(session_id, index, "original")
            images.append(path.read_bytes())
        return images

    @router.get("/healthz")
    async def healthz():
        return {"ok": True, "name": APP_NAME, "version": APP_VERSION}

    @router.get("/api/health")
    async def health():
        return {"ok": True, "name": APP_NAME, "version": APP_VERSION}

    @router.get("/api/state")
    async def state():
        return build_state()

    # ---------- 设置与密钥 ----------
    @router.get("/api/settings")
    async def get_settings():
        return public_settings()

    @router.put("/api/settings")
    async def put_settings(request: Request):
        payload = await _json_body(request)
        if "merchantFlatPresetId" in payload:
            preset_ref = payload.get("merchantFlatPresetId")
            if isinstance(preset_ref, str) and preset_ref.strip():
                existing_ids = {item.get("id") for item in app.state.preset_service.list()}
                if preset_ref.strip() not in existing_ids:
                    raise AppError("PRESET_NOT_FOUND", "商家端平拍预设不存在，请重新选择", 400)
        if "merchantModelPresetId" in payload:
            preset_ref = payload.get("merchantModelPresetId")
            if isinstance(preset_ref, str) and preset_ref.strip():
                existing_ids = {item.get("id") for item in app.state.preset_service.list()}
                if preset_ref.strip() not in existing_ids:
                    raise AppError("PRESET_NOT_FOUND", "商家端模特预设不存在，请重新选择", 400)
        app.state.settings_service.update(payload)
        return {"settings": public_settings()}

    @router.put("/api/secrets")
    async def put_secret(request: Request):
        payload = await _json_body(request)
        channel = payload.get("channel")
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "未知渠道", 400)
        api_key = payload.get("apiKey")
        has_keys = app.state.secrets_service.set_key(channel, api_key)
        app.state.store.append_log(f"secret updated for channel={channel} configured={bool(str(api_key or '').strip())}")
        return {"hasKey": has_keys}

    @router.put("/api/vision/key")
    async def put_vision_key(request: Request):
        payload = await _json_body(request)
        api_key = payload.get("apiKey")
        if api_key is not None and not isinstance(api_key, str):
            raise AppError("INVALID_ARGUMENT", "密钥格式无效", 400)
        app.state.secrets_service.set_key(VISION_SECRET_KEY, api_key)
        configured = app.state.secrets_service.has_key(VISION_SECRET_KEY)
        app.state.store.append_log(f"vision secret updated configured={configured}")
        return {"hasVisionApiKey": configured}

    @router.post("/api/data/open-directory")
    async def open_data_directory():
        if resolved_cloud:
            raise AppError("CLOUD_MODE_UNSUPPORTED", "云端模式不支持打开服务器数据目录", 403)
        path = str(app.state.data_dir)
        try:
            app.state.open_directory(path)
        except Exception as exc:  # noqa: BLE001
            raise AppError("OPEN_DIRECTORY_FAILED", "无法打开数据目录：" + str(exc)[:120], 500)
        return {"opened": True, "path": path}

    @router.post("/api/settings/probe")
    async def probe_channel(request: Request):
        payload = await _json_body(request)
        channel = payload.get("channel")
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "未知渠道", 400)
        settings = app.state.settings_service.get()
        endpoint = payload.get("endpoint")
        if endpoint is None:
            endpoint = settings["channels"].get(channel, {}).get("endpoint", "")
        if not isinstance(endpoint, str) or not endpoint.strip():
            raise AppError("ENDPOINT_MISSING", "请先填写接口地址再测试连接", 400)
        api_key = payload.get("apiKey")
        if not isinstance(api_key, str) or not api_key.strip():
            api_key = app.state.secrets_service.get_key(channel)
        if not api_key:
            raise AppError("KEY_MISSING", "请先填写或保存该渠道的 API Key 再测试连接", 400)
        result = await app.state.provider.probe(channel=channel, endpoint=endpoint.strip(), api_key=api_key.strip())
        app.state.store.append_log(f"probe channel={channel} status={result.get('status')}")
        return {"result": result}

    @router.post("/api/settings/vision-probe")
    async def probe_vision(request: Request):
        payload = await _json_body(request)
        settings = app.state.settings_service.get()
        secrets_service = app.state.secrets_service
        endpoint = payload.get("endpoint")
        endpoint = endpoint.strip() if isinstance(endpoint, str) else ""
        if not endpoint:
            endpoint = (settings.get("visionEndpoint") or "").strip()
        api_key = payload.get("apiKey")
        api_key = api_key.strip() if isinstance(api_key, str) else ""
        if not api_key:
            api_key = (secrets_service.get_key(VISION_SECRET_KEY) or "").strip()
        if not endpoint and not api_key and not (settings.get("visionModel") or "").strip():
            helper_channel = settings["helperChannel"]
            endpoint = (settings["helperEndpoint"] or "").strip()
            api_key = (secrets_service.get_key(helper_channel) or "").strip()
        if not endpoint:
            raise AppError("ENDPOINT_MISSING", "请先填写识图 / 文案 AI 的接口地址再测试连接", 400)
        if not api_key:
            raise AppError("KEY_MISSING", "请先填写或保存识图 / 文案 AI 的 API Key 再测试连接", 400)
        result = await app.state.prompt_ai.probe(endpoint=endpoint, api_key=api_key)
        app.state.store.append_log(f"probe vision status={result.get('status')}")
        return {"result": result}

    # ---------- 预设 ----------
    @router.get("/api/presets")
    async def list_presets():
        return {"presets": app.state.preset_service.list()}

    @router.post("/api/presets")
    async def create_preset(request: Request):
        payload = await _json_body(request)
        return {"preset": app.state.preset_service.create(payload)}

    @router.put("/api/presets/{preset_id}")
    async def update_preset(preset_id: str, request: Request):
        payload = await _json_body(request)
        return {"preset": app.state.preset_service.update(preset_id, payload)}

    @router.delete("/api/presets/{preset_id}")
    async def delete_preset(preset_id: str):
        return app.state.preset_service.delete(preset_id)

    # ---------- 分类 ----------
    @router.post("/api/categories")
    async def create_category(request: Request):
        payload = await _json_body(request)
        categories = app.state.library_service.create_category(payload.get("name"))
        return {"categories": categories}

    @router.post("/api/categories/rename")
    async def rename_category(request: Request):
        payload = await _json_body(request)
        categories = app.state.library_service.rename_category(payload.get("oldName", ""), payload.get("newName"))
        return {"categories": categories, "assets": app.state.library_service.list_assets()}

    @router.post("/api/categories/delete")
    async def delete_category(request: Request):
        payload = await _json_body(request)
        categories = app.state.library_service.delete_category(payload.get("name", ""))
        return {"categories": categories}

    # ---------- 资产 ----------
    @router.get("/api/assets")
    async def list_assets():
        return {"assets": app.state.library_service.list_assets()}

    @router.post("/api/assets")
    async def upload_asset(file: UploadFile = File(...), name: str = Form(""), category: str = Form(...)):
        data = await file.read(MAX_IMAGE_BYTES + 1)
        if len(data) > MAX_IMAGE_BYTES:
            raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
        asset = app.state.library_service.upload_asset(
            filename=file.filename or "未命名素材", name=name, category=category, data=data
        )
        app.state.store.append_log(f"asset uploaded id={asset['id']} category={asset['category']} bytes={asset['byteLength']}")
        return {"asset": asset}

    @router.patch("/api/assets/{asset_id}")
    async def update_asset(asset_id: str, request: Request):
        payload = await _json_body(request)
        return {"asset": app.state.library_service.update_asset(asset_id, payload)}

    @router.delete("/api/assets/{asset_id}")
    async def delete_asset(asset_id: str):
        result = app.state.library_service.delete_asset(asset_id)
        app.state.store.append_log(f"asset deleted id={asset_id}")
        return result

    @router.get("/api/images/assets/{asset_id}")
    async def asset_image(asset_id: str):
        return _file_response(app, asset_id, thumb=False)

    @router.get("/api/thumbs/assets/{asset_id}")
    async def asset_thumb(asset_id: str):
        return _file_response(app, asset_id, thumb=True)

    # ---------- 本地参考图（拖入/粘贴/本地选择） ----------
    @router.post("/api/refs")
    async def upload_local_ref(file: UploadFile = File(...)):
        data = await _read_upload(file)
        ref_id = new_id("r")
        image_meta = app.state.store.save_image(ref_id, data)
        app.state.store.append_log(f"local ref uploaded id={ref_id} bytes={len(data)}")
        return {"ref": {"id": ref_id, **image_meta}}

    @router.get("/api/images/refs/{ref_id}")
    async def local_ref_image(ref_id: str):
        return _local_ref_response(app, ref_id, thumb=False)

    @router.get("/api/thumbs/refs/{ref_id}")
    async def local_ref_thumb(ref_id: str):
        return _local_ref_response(app, ref_id, thumb=True)

    # ---------- 会话 / 历史 ----------
    @router.post("/api/sessions")
    async def create_session():
        session = app.state.history_service.create_session()
        return {"session": session}

    @router.post("/api/history/import")
    async def import_history(file: UploadFile = File(...)):
        data = await _read_upload(file)
        item = app.state.history_service.create_imported(data)
        app.state.store.append_log(f"history imported id={item['id']} bytes={len(data)}")
        return {"item": item}

    @router.delete("/api/history/{history_id}")
    async def delete_history(history_id: str):
        result = app.state.history_service.delete_item(history_id)
        app.state.store.append_log(f"history deleted id={history_id}")
        return result

    @router.get("/api/images/history/{history_id}")
    async def history_image(history_id: str):
        return _history_file_response(app, history_id, thumb=False)

    @router.get("/api/thumbs/history/{history_id}")
    async def history_thumb(history_id: str):
        return _history_file_response(app, history_id, thumb=True)

    @router.get("/api/history-refs/{history_id}/{index}")
    async def history_ref_snapshot(history_id: str, index: int):
        path, media_type = app.state.history_service.ref_response_info(history_id, index)
        return FileResponse(
            path=path, media_type=media_type, headers={"Cache-Control": "public, max-age=31536000, immutable"}
        )

    # ---------- 生成任务 ----------
    @router.post("/api/generate")
    async def generate(request: Request):
        payload = await _json_body(request)
        job = app.state.job_manager.submit(payload)
        app.state.store.append_log(f"generate submitted job={job['id']}")
        return {"job": job}

    @router.get("/api/jobs")
    async def list_jobs():
        return {"jobs": app.state.job_manager.list_jobs()}

    @router.get("/api/jobs/{job_id}")
    async def get_job(job_id: str):
        return {"job": app.state.job_manager.get(job_id)}

    @router.post("/api/jobs/{job_id}/cancel")
    async def cancel_job(job_id: str):
        job = app.state.job_manager.cancel(job_id)
        app.state.store.append_log(f"generate cancel requested job={job_id} status={job['status']}")
        return {"job": job}

    @router.post("/api/jobs/{job_id}/dismiss")
    async def dismiss_job(job_id: str):
        job = app.state.job_manager.dismiss(job_id)
        app.state.store.append_log(f"generate dismissed job={job_id} status={job['status']}")
        return {"job": job}

    # ---------- AI 识图写名称 / 内部只读成片接口 ----------
    @router.post("/api/ai/garment-name")
    async def ai_garment_name(request: Request):
        content_type = (request.headers.get("content-type") or "").lower()
        image_bytes: bytes | None = None
        categories: list[dict[str, str]] | None = None
        if content_type.startswith("multipart/form-data"):
            form = await request.form()
            upload = form.get("file")
            if upload is None or not hasattr(upload, "read"):
                raise AppError("INVALID_IMAGE", "请上传图片文件（字段名 file）", 400)
            data = await upload.read(MAX_IMAGE_BYTES + 1)
            if len(data) > MAX_IMAGE_BYTES:
                raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
            image_bytes = bytes(data)
            if "categories" in form:
                categories = parse_garment_categories(form.get("categories"))
        elif content_type.startswith("application/json"):
            payload = await _json_body(request)
            if "categories" in payload:
                categories = parse_garment_categories(payload.get("categories"))
            if "merchantId" in payload or "jobId" in payload:
                require_internal_token(request)
                path, _media_type = app.state.merchant_job_service.get_image_path(
                    payload.get("merchantId"), payload.get("jobId"), "original"
                )
                image_bytes = path.read_bytes()
            else:
                history_id = payload.get("historyId")
                if not isinstance(history_id, str) or not history_id.strip():
                    raise AppError("INVALID_ARGUMENT", "缺少 historyId、file 或 merchantId + jobId", 400)
                history_id = history_id.strip()
                if not is_valid_id(history_id):
                    raise AppError("INVALID_ARGUMENT", "historyId 无效", 400)
                path, _media_type = app.state.history_service.original_response_info(history_id)
                image_bytes = path.read_bytes()
        else:
            raise AppError("INVALID_ARGUMENT", "仅支持 multipart 上传 file 或 JSON {historyId} / {merchantId, jobId}", 400)
        try:
            endpoint, model, api_key, config_source = resolve_vision_ai()
            result = await app.state.prompt_ai.garment_name(
                endpoint=endpoint,
                api_key=api_key,
                model=model,
                image_bytes=image_bytes,
                categories=categories,
            )
        except AppError as exc:
            app.state.store.append_log(f"ai garment-name failed code={exc.code}")
            raise
        app.state.store.append_log(
            f"ai garment-name ok source={config_source} elapsed_ms={result['elapsedMs']}"
        )
        return {"ok": True, **result}

    # ---------- 视频抽帧 / AI 挑图 / 抽帧包 ----------
    @router.post("/api/video-frames/extract")
    async def extract_video_frames(
        request: Request,
        targetFrames: int = DEFAULT_FRAME_COUNT,
        filename: str = "video.mp4",
    ):
        if targetFrames < MIN_FRAME_COUNT or targetFrames > MAX_FRAME_COUNT:
            raise AppError(
                "INVALID_ARGUMENT",
                f"抽帧数量需为 {MIN_FRAME_COUNT}–{MAX_FRAME_COUNT} 的整数",
                400,
            )
        extension = Path(filename or "").suffix.lower()
        if extension not in VIDEO_EXTENSIONS:
            raise AppError("UNSUPPORTED_VIDEO_FORMAT", "仅支持 MP4 / MOV / WebM 视频", 400)
        content_type = (request.headers.get("content-type") or "").lower()
        if content_type and not (
            content_type.startswith("video/") or content_type.startswith("application/octet-stream")
        ):
            raise AppError("UNSUPPORTED_VIDEO_FORMAT", "仅支持上传视频文件", 400)
        lock = app.state.video_extract_lock
        with lock:
            if app.state.video_extract_active >= VIDEO_EXTRACT_CONCURRENCY:
                raise AppError("VIDEO_EXTRACT_BUSY", "视频抽帧任务繁忙，请稍后重试", 429)
            app.state.video_extract_active += 1
        service = app.state.frame_pack_service
        tmp_path: Path | None = None
        total = 0
        try:
            service.cleanup_expired()
            tmp_path = service.create_upload_path(extension)
            with open(tmp_path, "wb") as stream:
                async for chunk in request.stream():
                    if not chunk:
                        continue
                    total += len(chunk)
                    if total > MAX_VIDEO_BYTES:
                        raise AppError(
                            "VIDEO_TOO_LARGE",
                            f"视频文件不能超过 {MAX_VIDEO_BYTES // (1024 * 1024)} MiB",
                            413,
                        )
                    stream.write(chunk)
                stream.flush()
                os.fsync(stream.fileno())
            if total <= 0:
                raise AppError("INVALID_VIDEO", "视频文件为空", 400)
            session = await asyncio.to_thread(
                service.extract_session, tmp_path, filename=filename, target_frames=targetFrames
            )
            app.state.store.append_log(
                f"video frames extracted session={session['id']} frames={len(session['frames'])} bytes={total}"
            )
            return {"session": session}
        finally:
            try:
                if tmp_path is not None and tmp_path.exists():
                    tmp_path.unlink()
            except OSError:
                pass
            with lock:
                app.state.video_extract_active = max(0, app.state.video_extract_active - 1)

    @router.post("/api/video-frames/sessions/{session_id}/ai-pick")
    async def ai_pick_video_frames(session_id: str):
        service = app.state.frame_pack_service
        session = service.get_session(session_id)
        try:
            endpoint, model, api_key, config_source = resolve_vision_ai()
            frames_payload = [
                {
                    "index": frame["index"],
                    "timeSec": frame.get("timeSec", 0),
                    "image": service.session_thumb_bytes(session_id, frame["index"]),
                }
                for frame in session["frames"]
            ]
            result = await app.state.prompt_ai.pick_frames(
                endpoint=endpoint,
                api_key=api_key,
                model=model,
                frames=frames_payload,
                timeout=VISION_TIMEOUT_SECONDS,
            )
        except AppError as exc:
            app.state.store.append_log(f"ai frame-pick failed session={session_id} code={exc.code}")
            raise
        updated = service.record_ai_pick(
            session_id,
            picks=result["picks"],
            garment_prompt=result["garmentPrompt"],
            elapsed_ms=result["elapsedMs"],
            model=model,
        )
        app.state.store.append_log(
            f"ai frame-pick ok session={session_id} source={config_source} picks={len(result['picks'])}"
            f" elapsed_ms={result['elapsedMs']}"
        )
        return {
            "ok": True,
            "session": updated,
            "picks": result["picks"],
            "garmentPrompt": result["garmentPrompt"],
            "elapsedMs": result["elapsedMs"],
        }

    @router.get("/api/video-frames/sessions/{session_id}/frames/{frame_index}")
    async def session_frame_image(session_id: str, frame_index: int, variant: str = "thumb"):
        path = app.state.frame_pack_service.session_frame_path(session_id, frame_index, variant)
        return FileResponse(path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=3600"})

    @router.get("/api/frame-packs")
    async def list_frame_packs():
        return {"packs": app.state.frame_pack_service.list_packs()}

    @router.post("/api/frame-packs")
    async def save_frame_pack(request: Request):
        payload = await _json_body(request)
        pack = app.state.frame_pack_service.save_pack(payload)
        app.state.store.append_log(f"frame pack saved id={pack['id']} frames={len(pack['frames'])}")
        return {"pack": pack}

    @router.get("/api/frame-packs/{pack_id}")
    async def get_frame_pack(pack_id: str):
        return {"pack": app.state.frame_pack_service.get_pack(pack_id)}

    @router.delete("/api/frame-packs/{pack_id}")
    async def delete_frame_pack(pack_id: str):
        result = app.state.frame_pack_service.delete_pack(pack_id)
        app.state.store.append_log(f"frame pack deleted id={pack_id}")
        return result

    @router.get("/api/frame-packs/{pack_id}/frames/{frame_index}")
    async def frame_pack_image(pack_id: str, frame_index: int, variant: str = "thumb"):
        path = app.state.frame_pack_service.pack_frame_path(pack_id, frame_index, variant)
        return FileResponse(
            path=path,
            media_type="image/jpeg",
            headers={"Cache-Control": "private, max-age=31536000, immutable"},
        )

    @router.post("/api/frame-packs/{pack_id}/to-refs")
    async def frame_pack_to_refs(pack_id: str, request: Request):
        payload = await _json_body(request)
        refs = app.state.frame_pack_service.to_refs(pack_id, payload.get("indices"))
        app.state.store.append_log(f"frame pack to-refs id={pack_id} refs={len(refs)}")
        return {"refs": refs}

    # ---------- 商家端（card-serve）黑盒内部接口 ----------
    @router.post("/api/internal/merchant/flat-lay")
    async def merchant_flat_lay(request: Request):
        require_internal_token(request)
        content_type = (request.headers.get("content-type") or "").lower()
        merchant_id_raw: Any = None
        request_id_raw: Any = None
        images: list[bytes] = []
        max_refs = MAX_MERCHANT_REFS
        if content_type.startswith("multipart/form-data"):
            form = await request.form()
            reject_merchant_fields(form.keys())
            merchant_id_raw = form.get("merchantId")
            request_id_raw = form.get("requestId")
            pipeline_keyframes = str(form.get("pipelineKeyframes") or "").strip().lower() in (
                "1",
                "true",
                "yes",
            )
            if pipeline_keyframes:
                max_refs = MAX_MERCHANT_FRAME_REFS
            uploads = [item for item in form.getlist("files") if hasattr(item, "read")]
            if not uploads:
                single = form.get("file")
                if single is not None and hasattr(single, "read"):
                    uploads = [single]
            session_id_raw = form.get("sessionId")
            session_id = str(session_id_raw).strip() if isinstance(session_id_raw, str) else ""
            frame_indices_raw = form.get("frameIndices")
            frame_indices = None
            if isinstance(frame_indices_raw, str) and frame_indices_raw.strip():
                frame_indices = parse_frame_indices(frame_indices_raw)
            if uploads and session_id:
                raise AppError("INVALID_ARGUMENT", "上传图片与 sessionId 只能二选一", 400)
            if uploads:
                if len(uploads) > max_refs:
                    raise AppError("TOO_MANY_REFS", f"参考图最多 {max_refs} 张", 400)
                for upload in uploads:
                    data = await upload.read(MAX_IMAGE_BYTES + 1)
                    if len(data) > MAX_IMAGE_BYTES:
                        raise AppError("IMAGE_TOO_LARGE", "参考图不能超过 30 MiB", 413)
                    images.append(bytes(data))
            elif session_id:
                if frame_indices is None:
                    raise AppError("INVALID_ARGUMENT", "传入 sessionId 时需提供 frameIndices", 400)
                images = load_session_images(session_id, frame_indices)
                max_refs = MAX_MERCHANT_FRAME_REFS
            else:
                raise AppError("INVALID_ARGUMENT", "请上传 1~3 张参考图，或提供 sessionId + frameIndices", 400)
        elif content_type.startswith("application/json"):
            payload = await _json_body(request)
            reject_merchant_fields(payload.keys())
            merchant_id_raw = payload.get("merchantId")
            request_id_raw = payload.get("requestId")
            session_id_raw = payload.get("sessionId")
            if not isinstance(session_id_raw, str) or not session_id_raw.strip():
                raise AppError("INVALID_ARGUMENT", "请提供 sessionId + frameIndices，或使用 multipart 上传参考图", 400)
            if "frameIndices" not in payload:
                raise AppError("INVALID_ARGUMENT", "缺少 frameIndices", 400)
            frame_indices = parse_frame_indices(payload.get("frameIndices"))
            images = load_session_images(session_id_raw.strip(), frame_indices)
            max_refs = MAX_MERCHANT_FRAME_REFS
        else:
            raise AppError("INVALID_ARGUMENT", "仅支持 multipart/form-data 或 application/json", 400)
        merchant_id = validate_merchant_id(merchant_id_raw)
        result = app.state.merchant_job_service.submit_flat_lay(
            merchant_id,
            images,
            max_refs=max_refs,
            request_id=request_id_raw,
        )
        app.state.store.append_log(
            f"merchant flat-lay submitted merchant={merchant_id} job={result['jobId']} refs={len(images)}"
        )
        return result

    @router.get("/api/internal/merchant/model-options")
    async def merchant_model_options(request: Request):
        require_internal_token(request)
        return list_model_options()

    @router.get("/api/internal/merchant/model-options/models/{model_id}/image")
    async def merchant_model_option_image(model_id: str, request: Request, v: str | None = None):
        require_internal_token(request)
        path = model_cover_path(model_id)
        version = file_version(path)
        cache_control = (
            "private, max-age=31536000, immutable"
            if isinstance(v, str) and v.strip() == version
            else "private, max-age=3600"
        )
        media_type = {
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
        }.get(path.suffix.lower(), "application/octet-stream")
        return FileResponse(path, media_type=media_type, headers={"Cache-Control": cache_control})

    @router.post("/api/internal/merchant/model-shot")
    async def merchant_model_shot(request: Request):
        require_internal_token(request)
        content_type = (request.headers.get("content-type") or "").lower()
        merchant_id_raw: Any = None
        request_id_raw: Any = None
        model_id_raw: Any = None
        scene_id_raw: Any = None
        exclude_pose_id_raw: Any = None
        images: list[bytes] = []
        max_refs = MAX_MERCHANT_REFS
        if content_type.startswith("multipart/form-data"):
            form = await request.form()
            reject_merchant_fields(form.keys())
            allowed = {"merchantId", "modelId", "sceneId", "excludePoseId", "files", "file", "requestId"}
            unknown = sorted({str(key) for key in form.keys() if str(key) not in allowed})
            if unknown:
                raise AppError("INVALID_ARGUMENT", "请求包含不支持的字段", 400)
            merchant_id_raw = form.get("merchantId")
            request_id_raw = form.get("requestId")
            model_id_raw = form.get("modelId")
            scene_id_raw = form.get("sceneId")
            exclude_pose_id_raw = form.get("excludePoseId")
            uploads = [item for item in form.getlist("files") if hasattr(item, "read")]
            if not uploads:
                single = form.get("file")
                if single is not None and hasattr(single, "read"):
                    uploads = [single]
            if len(uploads) > MAX_MERCHANT_REFS:
                raise AppError("TOO_MANY_REFS", f"服装参考图最多 {MAX_MERCHANT_REFS} 张", 400)
            for upload in uploads:
                data = await upload.read(MAX_IMAGE_BYTES + 1)
                if len(data) > MAX_IMAGE_BYTES:
                    raise AppError("IMAGE_TOO_LARGE", "服装参考图不能超过 30 MiB", 413)
                images.append(bytes(data))
        elif content_type.startswith("application/json"):
            payload = await _json_body(request)
            reject_merchant_fields(payload.keys())
            allowed = {"merchantId", "modelId", "sceneId", "excludePoseId", "sessionId", "frameIndices", "requestId"}
            unknown = sorted({str(key) for key in payload.keys() if str(key) not in allowed})
            if unknown:
                raise AppError("INVALID_ARGUMENT", "请求包含不支持的字段", 400)
            merchant_id_raw = payload.get("merchantId")
            request_id_raw = payload.get("requestId")
            model_id_raw = payload.get("modelId")
            scene_id_raw = payload.get("sceneId")
            exclude_pose_id_raw = payload.get("excludePoseId")
            session_id_raw = payload.get("sessionId")
            if not isinstance(session_id_raw, str) or not session_id_raw.strip():
                raise AppError("INVALID_ARGUMENT", "请提供 sessionId + frameIndices，或使用 multipart 上传服装参考图", 400)
            if "frameIndices" not in payload:
                raise AppError("INVALID_ARGUMENT", "缺少 frameIndices", 400)
            frame_indices = parse_frame_indices(payload.get("frameIndices"))
            images = load_session_images(session_id_raw.strip(), frame_indices)
            max_refs = MAX_MERCHANT_FRAME_REFS
        else:
            raise AppError("INVALID_ARGUMENT", "仅支持 multipart/form-data 或 application/json", 400)
        merchant_id = validate_merchant_id(merchant_id_raw)
        result = app.state.merchant_job_service.submit_model_shot(
            merchant_id,
            images,
            model_id=model_id_raw,
            scene_id=scene_id_raw,
            exclude_pose_id=exclude_pose_id_raw,
            max_refs=max_refs,
            request_id=request_id_raw,
        )
        app.state.store.append_log(
            f"merchant model-shot submitted merchant={merchant_id} job={result['jobId']} refs={len(images)}"
        )
        return result

    @router.get("/api/internal/merchant/jobs/{job_id}")
    async def merchant_job_status(job_id: str, request: Request, merchantId: str | None = None):
        require_internal_token(request)
        return app.state.merchant_job_service.get_status(merchantId, job_id)

    @router.get("/api/internal/merchant/jobs/{job_id}/image")
    async def merchant_job_image(
        job_id: str,
        request: Request,
        merchantId: str | None = None,
        variant: str = "original",
    ):
        require_internal_token(request)
        path, media_type = app.state.merchant_job_service.get_image_path(merchantId, job_id, variant)
        return FileResponse(
            path=path, media_type=media_type, headers={"Cache-Control": "private, max-age=3600"}
        )

    @router.get("/api/internal/outputs")
    async def internal_outputs(kind: str = "generated", limit: int = 50, offset: int = 0):
        return list_history_outputs(
            app.state.history_service,
            base_path=resolved_base,
            kind=kind,
            limit=limit,
            offset=offset,
        )

    @router.get("/api/internal/outputs/{history_id}/image")
    async def internal_output_image(history_id: str, variant: str = "original"):
        if variant not in ("original", "thumb"):
            raise AppError("INVALID_ARGUMENT", "variant 仅支持 original 或 thumb", 400)
        path, media_type = app.state.history_service.image_response_info(history_id, thumb=(variant == "thumb"))
        return FileResponse(
            path=path, media_type=media_type, headers={"Cache-Control": "private, max-age=3600"}
        )

    # ---------- 静态页面 ----------
    static_path = STATIC_DIR

    @router.get("/", response_class=HTMLResponse)
    async def index():
        html_path = static_path / "index.html"
        if not html_path.is_file():
            return HTMLResponse("<h1>生图工作台</h1><p>静态资源尚未构建。</p>", status_code=200)
        injected_token = "" if resolved_cloud else str(app.state.token)
        html = (
            html_path.read_text(encoding="utf-8")
            .replace("__ST_BASE_PATH_VALUE__", resolved_base)
            .replace("__ST_TOKEN_VALUE__", injected_token)
        )
        response = HTMLResponse(html, headers={"Cache-Control": "no-store"})
        if not resolved_cloud:
            response.set_cookie("st_session", str(app.state.token), httponly=True, samesite="strict", path="/")
        return response

    @router.get("/favicon.ico")
    async def favicon():
        # 204 不能带响应体，空 Response 避免 uvicorn 报 Content-Length 不一致
        return Response(status_code=204)

    app.include_router(router)
    if static_path.is_dir():
        mount_path = resolved_base + "/static" if resolved_base else "/static"
        app.mount(mount_path, StaticFiles(directory=str(static_path)), name="static")
    if resolved_base:
        @app.get(resolved_base, include_in_schema=False)
        async def base_path_redirect():
            return RedirectResponse(url=resolved_base + "/", status_code=307)

        app.add_api_route("/favicon.ico", lambda: Response(status_code=204), methods=["GET"], include_in_schema=False)

    return app


async def _json_body(request: Request) -> dict:
    try:
        payload = await request.json()
    except Exception:  # noqa: BLE001
        raise AppError("INVALID_JSON", "请求体不是有效 JSON", 400)
    if not isinstance(payload, dict):
        raise AppError("INVALID_JSON", "请求体必须是 JSON 对象", 400)
    return payload


async def _read_upload(file: UploadFile) -> bytes:
    data = await file.read(MAX_IMAGE_BYTES + 1)
    if len(data) > MAX_IMAGE_BYTES:
        raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
    validate_image_bytes(data)
    return data


def _local_ref_response(app: FastAPI, ref_id: str, *, thumb: bool) -> FileResponse:
    if not ref_id.startswith("r-") or not is_valid_id(ref_id):
        raise AppError("REF_NOT_FOUND", "参考图不存在", 404)
    name = f"{ref_id}.jpg" if thumb else None
    if thumb:
        path = app.state.store.thumbs_dir / name
    else:
        candidates = [app.state.store.originals_dir / f"{ref_id}.{ext}" for ext in ("png", "jpg", "webp")]
        path = next((candidate for candidate in candidates if candidate.is_file()), None)
        if path is None:
            raise AppError("REF_NOT_FOUND", "参考图不存在", 404)
    if not path.is_file():
        raise AppError("REF_NOT_FOUND", "参考图不存在", 404)
    media_type = "image/jpeg" if thumb else _media_type_from_suffix(path.suffix)
    return FileResponse(
        path=path, media_type=media_type, headers={"Cache-Control": "public, max-age=31536000, immutable"}
    )


def _media_type_from_suffix(suffix: str) -> str:
    return {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}.get(
        suffix.lower(), "application/octet-stream"
    )


def _history_file_response(app: FastAPI, history_id: str, *, thumb: bool) -> FileResponse:
    path, media_type = app.state.history_service.image_response_info(history_id, thumb)
    return FileResponse(
        path=path, media_type=media_type, headers={"Cache-Control": "public, max-age=31536000, immutable"}
    )


def _file_response(app: FastAPI, asset_id: str, thumb: bool) -> FileResponse:
    path, media_type = app.state.library_service.image_response_info(asset_id, thumb)
    return FileResponse(
        path=path,
        media_type=media_type,
        headers={"Cache-Control": "public, max-age=31536000, immutable"},
    )
