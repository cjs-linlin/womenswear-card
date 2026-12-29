"""商家端（手机商家端）黑盒平拍任务：独立队列、独立临时落盘、归属校验与 24 小时清理。

不写入管理员历史图池（history.json）与管理员图片目录；所有对外响应仅暴露 jobId/status/error 与图片。
"""
from __future__ import annotations

import asyncio
import json
import re
import shutil
import threading
import time
from pathlib import Path
from typing import Any

from .card_images import make_card_jpeg
from .config import (
    DEFAULT_MAX_CONCURRENT_JOBS,
    MAX_CONCURRENT_JOBS,
    MAX_IMAGE_BYTES,
    MAX_INPUT_TOTAL_BYTES,
    MAX_MERCHANT_ID_LENGTH,
    MAX_MERCHANT_REFS,
    MERCHANT_JOB_TTL_SECONDS,
    MIN_CONCURRENT_JOBS,
)
from .errors import AppError
from .jobs import JobManager
from .model_options import (
    MODEL_OUTPUT_SIZE,
    PoseSelector,
    build_model_prompt,
    model_pose_path,
    resolve_model_option,
    resolve_scene,
    validate_exclude_pose_id,
)
from .presets import PresetService
from .providers import ProviderError, inspect_image, public_error
from .settings import SettingsService
from .store import (
    JsonStore,
    atomic_write_bytes,
    is_valid_id,
    make_thumbnail,
    new_id,
    utc_now,
    validate_image_bytes,
)

_MERCHANT_ID_RE = re.compile(r"^[A-Za-z0-9_-]+$")
_REQUEST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
TERMINAL_STATUSES = ("succeeded", "failed", "cancelled")
PUBLIC_STATUSES = ("queued", "running", "succeeded", "failed")


def validate_merchant_id(value: Any) -> str:
    if not isinstance(value, str):
        raise AppError("INVALID_MERCHANT_ID", "merchantId 无效", 400)
    cleaned = value.strip()
    if (
        not cleaned
        or len(cleaned) > MAX_MERCHANT_ID_LENGTH
        or not _MERCHANT_ID_RE.match(cleaned)
    ):
        raise AppError("INVALID_MERCHANT_ID", "merchantId 无效", 400)
    return cleaned


def validate_request_id(value: Any) -> str:
    """可选的内部提交幂等键；未传或空字符串返回空串。"""
    if value is None:
        return ""
    if not isinstance(value, str):
        raise AppError("INVALID_ARGUMENT", "requestId 无效", 400)
    cleaned = value.strip()
    if not cleaned:
        return ""
    if not _REQUEST_ID_RE.match(cleaned):
        raise AppError("INVALID_ARGUMENT", "requestId 无效", 400)
    return cleaned


def resolve_merchant_flat_preset(preset_service: PresetService, settings: dict) -> dict:
    """解析商家端专用平拍预设：显式配置优先，未配置匹配名称含「平拍」的第一个预设。"""
    configured = settings.get("merchantFlatPresetId") or ""
    configured = configured.strip() if isinstance(configured, str) else ""
    presets = preset_service.list()
    preset = None
    if configured:
        preset = next((item for item in presets if item.get("id") == configured), None)
        if preset is None:
            raise AppError(
                "MERCHANT_FLAT_PRESET_MISSING",
                "设置中的商家端平拍预设不存在，请在设置中重新选择",
                400,
            )
    else:
        preset = next((item for item in presets if "平拍" in (item.get("name") or "")), None)
        if preset is None:
            raise AppError(
                "MERCHANT_FLAT_PRESET_MISSING",
                "未找到名称含「平拍」的预设，请在设置中选择商家端平拍预设",
                400,
            )
    if not str(preset.get("prompt") or "").strip():
        raise AppError("MERCHANT_FLAT_PRESET_INVALID", "商家端平拍预设缺少提示词，请先在预设管理中补充", 400)
    if not str(preset.get("size") or "").strip():
        raise AppError("MERCHANT_FLAT_PRESET_INVALID", "商家端平拍预设缺少尺寸，请先在预设管理中补充", 400)
    return preset


def resolve_merchant_model_preset(preset_service: PresetService, settings: dict) -> dict:
    """解析商家端专用模特预设：显式配置优先，未配置匹配名称含「模特」的第一个预设。"""
    configured = settings.get("merchantModelPresetId") or ""
    configured = configured.strip() if isinstance(configured, str) else ""
    presets = preset_service.list()
    preset = None
    if configured:
        preset = next((item for item in presets if item.get("id") == configured), None)
        if preset is None:
            raise AppError(
                "MERCHANT_MODEL_PRESET_MISSING",
                "设置中的商家端模特预设不存在，请在设置中重新选择",
                400,
            )
    else:
        preset = next((item for item in presets if "模特" in (item.get("name") or "")), None)
        if preset is None:
            raise AppError(
                "MERCHANT_MODEL_PRESET_MISSING",
                "未找到名称含「模特」的预设，请在设置中选择商家端模特预设",
                400,
            )
    if not str(preset.get("prompt") or "").strip():
        raise AppError("MERCHANT_MODEL_PRESET_INVALID", "商家端模特预设缺少提示词，请先在预设管理中补充", 400)
    if not str(preset.get("size") or "").strip():
        raise AppError("MERCHANT_MODEL_PRESET_INVALID", "商家端模特预设缺少尺寸，请先在预设管理中补充", 400)
    return preset


class MerchantJobService:
    def __init__(
        self,
        *,
        store: JsonStore,
        settings_service: SettingsService,
        preset_service: PresetService,
        job_manager: JobManager,
    ):
        self.store = store
        self.settings_service = settings_service
        self.preset_service = preset_service
        self.job_manager = job_manager
        self.root = self.store.data_dir / "tmp" / "merchant-jobs"
        self.root.mkdir(parents=True, exist_ok=True)
        self._jobs: dict[str, dict] = {}
        self._queue: list[str] = []
        self._running: set[str] = set()
        self._tasks: set[asyncio.Task] = set()
        self._lock = threading.RLock()
        self.pose_selector = PoseSelector()

    # ---------- 路径与持久化 ----------
    def _job_dir(self, merchant_id: str, job_id: str) -> Path:
        return self.root / merchant_id / job_id

    def _validate_job_id(self, job_id: Any) -> str:
        if not isinstance(job_id, str) or not job_id.startswith("mj-") or not is_valid_id(job_id):
            raise AppError("MERCHANT_JOB_NOT_FOUND", "商家任务不存在", 404)
        return job_id

    def _meta_path(self, job_dir: Path) -> Path:
        return job_dir / "job.json"

    def _write_meta_data(self, job_dir: Path, meta: dict) -> None:
        job_dir.mkdir(parents=True, exist_ok=True)
        atomic_write_bytes(
            self._meta_path(job_dir),
            json.dumps(meta, ensure_ascii=False, indent=2).encode("utf-8"),
        )

    def _write_meta(self, entry: dict) -> None:
        self._write_meta_data(entry["dir"], entry["meta"])

    def _load_meta_from_disk(self, merchant_id: str, job_id: str) -> dict | None:
        path = self._meta_path(self._job_dir(merchant_id, job_id))
        if not path.is_file():
            return None
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
        if (
            not isinstance(data, dict)
            or data.get("jobId") != job_id
            or data.get("merchantId") != merchant_id
        ):
            return None
        return data

    def _lookup_owned(self, merchant_id: Any, job_id: Any) -> tuple[dict, Path]:
        merchant = validate_merchant_id(merchant_id)
        job = self._validate_job_id(job_id)
        entry = self._jobs.get(job)
        if entry is not None:
            meta = entry["meta"]
            if meta.get("merchantId") != merchant:
                raise AppError("MERCHANT_JOB_NOT_FOUND", "商家任务不存在", 404)
            return meta, entry["dir"]
        meta = self._load_meta_from_disk(merchant, job)
        if meta is None:
            raise AppError("MERCHANT_JOB_NOT_FOUND", "商家任务不存在", 404)
        return meta, self._job_dir(merchant, job)

    # ---------- 提交与执行 ----------
    def _concurrency_limit(self) -> int:
        try:
            settings = self.settings_service.get()
            value = settings.get("maxConcurrentJobs", DEFAULT_MAX_CONCURRENT_JOBS)
            if isinstance(value, bool):
                raise TypeError("bool")
            value = int(value)
        except Exception:  # noqa: BLE001
            value = DEFAULT_MAX_CONCURRENT_JOBS
        return max(MIN_CONCURRENT_JOBS, min(MAX_CONCURRENT_JOBS, value))

    def _prepare_ref_images(
        self, images: list[bytes], max_refs: int, *, noun: str = "参考图"
    ) -> list[tuple[bytes, dict]]:
        if not isinstance(images, list) or not images:
            raise AppError("INVALID_ARGUMENT", f"请提供 1~{max_refs} 张{noun}", 400)
        if len(images) > max_refs:
            raise AppError("TOO_MANY_REFS", f"{noun}最多 {max_refs} 张", 400)
        prepared: list[tuple[bytes, dict]] = []
        total = 0
        for index, raw in enumerate(images, 1):
            if not isinstance(raw, (bytes, bytearray)) or not raw:
                raise AppError("INVALID_IMAGE", f"{noun} {index} 为空", 400)
            data = bytes(raw)
            if len(data) > MAX_IMAGE_BYTES:
                raise AppError("IMAGE_TOO_LARGE", f"{noun} {index} 不能超过 30 MiB", 413)
            total += len(data)
            if total > MAX_INPUT_TOTAL_BYTES:
                raise AppError("REFS_TOO_LARGE", "参考图片总大小超过 96 MiB 限制", 413)
            meta = validate_image_bytes(data)
            prepared.append((data, meta))
        return prepared

    def _enqueue_job(
        self,
        merchant: str,
        preset: dict,
        prepared: list[tuple[bytes, dict]],
        *,
        request_builder,
        extra_refs: tuple[tuple[str, bytes], ...] = (),
        meta_extra: dict | None = None,
    ) -> dict:
        job_id = new_id("mj")
        job_dir = self._job_dir(merchant, job_id)
        refs_dir = job_dir / "refs"
        try:
            refs_dir.mkdir(parents=True, exist_ok=True)
            ref_paths: list[Path] = []
            for index, (data, meta) in enumerate(prepared, 1):
                path = refs_dir / f"{index}.{meta['ext']}"
                atomic_write_bytes(path, data)
                ref_paths.append(path)
            for name, data in extra_refs:
                path = refs_dir / name
                atomic_write_bytes(path, data)
                ref_paths.append(path)
            request = request_builder(ref_paths)
            now = utc_now()
            job_meta = {
                "version": 1,
                "jobId": job_id,
                "merchantId": merchant,
                "status": "queued",
                "error": "",
                "createdAt": now,
                "updatedAt": now,
                "presetId": preset["id"],
                "files": {},
                **(meta_extra or {}),
            }
            entry = {
                "meta": job_meta,
                "dir": job_dir,
                "request": request,
                "submitted_mono": time.monotonic(),
                "finished_mono": None,
            }
            self._write_meta(entry)
        except Exception:
            shutil.rmtree(job_dir, ignore_errors=True)
            raise
        with self._lock:
            self._jobs[job_id] = entry
            self._queue.append(job_id)
        self._dispatch()
        return {"jobId": job_id, "status": "queued"}

    def _find_existing_request_id(self, merchant_id: str, request_id: str) -> str | None:
        if not request_id:
            return None
        with self._lock:
            for job_id, entry in self._jobs.items():
                meta = entry["meta"]
                if meta.get("merchantId") == merchant_id and meta.get("requestId") == request_id:
                    return job_id
        merchant_dir = self.root / merchant_id
        if not merchant_dir.is_dir():
            return None
        for job_dir in list(merchant_dir.iterdir()):
            if not job_dir.is_dir():
                continue
            meta = self._load_meta_from_disk(merchant_id, job_dir.name)
            if meta is not None and meta.get("requestId") == request_id:
                return job_dir.name
        return None

    def submit_flat_lay(
        self,
        merchant_id: Any,
        images: list[bytes],
        *,
        max_refs: int = MAX_MERCHANT_REFS,
        request_id: Any = None,
    ) -> dict:
        merchant = validate_merchant_id(merchant_id)
        request_key = validate_request_id(request_id)
        with self._lock:
            existing = self._find_existing_request_id(merchant, request_key)
            if existing is not None:
                return self.get_status(merchant, existing)
            prepared = self._prepare_ref_images(images, max_refs)
            settings = self.settings_service.get()
            preset = resolve_merchant_flat_preset(self.preset_service, settings)
            return self._enqueue_job(
                merchant,
                preset,
                prepared,
                request_builder=lambda ref_paths: self.job_manager.resolve_merchant_request(
                    preset=preset, ref_paths=ref_paths
                ),
                meta_extra={"kind": "flat", **({"requestId": request_key} if request_key else {})},
            )

    def submit_model_shot(
        self,
        merchant_id: Any,
        images: list[bytes],
        *,
        model_id: Any = None,
        scene_id: Any = None,
        exclude_pose_id: Any = None,
        max_refs: int = MAX_MERCHANT_REFS,
        request_id: Any = None,
    ) -> dict:
        merchant = validate_merchant_id(merchant_id)
        request_key = validate_request_id(request_id)
        exclude_pose = validate_exclude_pose_id(exclude_pose_id)
        with self._lock:
            existing = self._find_existing_request_id(merchant, request_key)
            if existing is not None:
                return self.get_status(merchant, existing)
            prepared = self._prepare_ref_images(images, max_refs, noun="服装参考图")
            settings = self.settings_service.get()
            preset = resolve_merchant_model_preset(self.preset_service, settings)
            model = resolve_model_option(model_id)
            scene = resolve_scene(scene_id)
            pose_id = self.pose_selector.pick(model["id"], exclude_pose)
            persona_raw = model_pose_path(model["id"], pose_id).read_bytes()
            if len(persona_raw) > MAX_IMAGE_BYTES:
                raise AppError("IMAGE_TOO_LARGE", "预设模特图片超过 30 MiB", 413)
            persona_meta = validate_image_bytes(persona_raw)
            total = sum(len(data) for data, _meta in prepared) + len(persona_raw)
            if total > MAX_INPUT_TOTAL_BYTES:
                raise AppError("REFS_TOO_LARGE", "参考图片总大小超过 96 MiB 限制", 413)
            prompt = build_model_prompt(str(preset.get("prompt") or ""), model, scene, len(prepared))
            result = self._enqueue_job(
                merchant,
                preset,
                prepared,
                request_builder=lambda ref_paths: self.job_manager.resolve_merchant_model_request(
                    preset=preset,
                    ref_paths=ref_paths,
                    prompt=prompt,
                    size=MODEL_OUTPUT_SIZE,
                ),
                extra_refs=((f"persona.{persona_meta['ext']}", persona_raw),),
                meta_extra={
                    "kind": "model",
                    "modelId": model["id"],
                    "sceneId": scene["id"],
                    "poseId": pose_id,
                    **({"requestId": request_key} if request_key else {}),
                },
            )
            return {**result, "poseId": pose_id}

    def _dispatch(self) -> None:
        if not self._queue:
            return
        limit = self._concurrency_limit()
        while self._queue and len(self._running) < limit:
            job_id = self._queue.pop(0)
            entry = self._jobs.get(job_id)
            if entry is None or entry["meta"].get("status") != "queued":
                continue
            with self._lock:
                self._running.add(job_id)
            task = asyncio.create_task(self._run(job_id, entry))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)

    def _mark_failed(self, entry: dict, message: str) -> None:
        entry["meta"]["status"] = "failed"
        entry["meta"]["error"] = public_error(message)[:500]
        entry["meta"]["updatedAt"] = utc_now()
        entry["finished_mono"] = time.monotonic()
        try:
            self._write_meta(entry)
        except OSError:
            pass

    def _save_result(self, job_dir: Path, raw: bytes) -> dict:
        meta = validate_image_bytes(raw)
        extension = meta["ext"]
        original = f"original.{extension}"
        thumb = "thumb.jpg"
        atomic_write_bytes(job_dir / original, raw)
        atomic_write_bytes(job_dir / thumb, make_thumbnail(raw))
        return {
            "original": original,
            "thumb": thumb,
            "mediaType": "image/jpeg" if extension == "jpg" else "image/" + extension,
            "width": meta["width"],
            "height": meta["height"],
        }

    async def _run(self, job_id: str, entry: dict) -> None:
        request = entry["request"]
        started = time.perf_counter()
        try:
            running_meta = {**entry["meta"], "status": "running", "updatedAt": utc_now()}
            await asyncio.to_thread(self._write_meta_data, entry["dir"], running_meta)
            entry["meta"].update(running_meta)
            ref_images = []
            total = 0
            for ref in request["refs"]:
                data = await asyncio.to_thread(ref["path"].read_bytes)
                if len(data) > MAX_IMAGE_BYTES:
                    raise AppError("IMAGE_TOO_LARGE", f"参考图「{ref['label']}」超过 30 MiB", 413)
                total += len(data)
                if total > MAX_INPUT_TOTAL_BYTES:
                    raise AppError("REFS_TOO_LARGE", "参考图片总大小超过 96 MiB 限制", 413)
                ref_images.append(inspect_image(data))
            raw = await self.job_manager.provider.generate(
                channel=request["channel"],
                endpoint=request["endpoint"],
                api_key=request["apiKey"],
                model=request["model"],
                prompt=request["prompt"],
                size=request["size"],
                images=ref_images,
                timeout=request.get("timeout"),
            )
            files = await asyncio.to_thread(self._save_result, entry["dir"], raw)
            succeeded_meta = {
                **entry["meta"],
                "files": files,
                "status": "succeeded",
                "error": "",
                "updatedAt": utc_now(),
            }
            await asyncio.to_thread(self._write_meta_data, entry["dir"], succeeded_meta)
            entry["meta"].update(succeeded_meta)
            entry["finished_mono"] = time.monotonic()
            self.store.append_log(
                f"merchant job succeeded merchant={entry['meta']['merchantId']} job={job_id}"
                f" elapsed_ms={int((time.perf_counter() - started) * 1000)}"
            )
        except asyncio.CancelledError:
            self._mark_failed(entry, "服务正在关闭，请重新提交")
            self.store.append_log(
                f"merchant job failed merchant={entry['meta']['merchantId']} job={job_id} code=CANCELLED"
            )
            raise
        except (ProviderError, AppError) as exc:
            message = public_error(exc.message, request.get("apiKey", ""))
            self._mark_failed(entry, message)
            self.store.append_log(
                f"merchant job failed merchant={entry['meta']['merchantId']} job={job_id} code={exc.code}"
            )
        except Exception:  # noqa: BLE001
            self._mark_failed(entry, "生成失败，请稍后重试。")
            self.store.append_log(
                f"merchant job failed merchant={entry['meta']['merchantId']} job={job_id} code=UNEXPECTED"
            )
        finally:
            entry["request"] = None
            with self._lock:
                self._running.discard(job_id)
            self._dispatch()

    async def shutdown(self) -> None:
        self._queue.clear()
        for entry in list(self._jobs.values()):
            if entry["meta"].get("status") == "queued":
                self._mark_failed(entry, "服务正在关闭，请重新提交")
        tasks = [task for task in list(self._tasks) if not task.done()]
        for task in tasks:
            task.cancel()
        if tasks:
            await asyncio.gather(*tasks, return_exceptions=True)

    # ---------- 查询接口（严格字段白名单） ----------
    def get_status(self, merchant_id: Any, job_id: Any) -> dict:
        meta, _dir = self._lookup_owned(merchant_id, job_id)
        raw_status = meta.get("status")
        status = raw_status if raw_status in PUBLIC_STATUSES else "failed"
        result: dict[str, Any] = {"jobId": meta.get("jobId"), "status": status}
        pose_id = meta.get("poseId")
        if isinstance(pose_id, str) and pose_id:
            result["poseId"] = pose_id
        if status == "failed":
            error = meta.get("error")
            result["error"] = error[:500] if isinstance(error, str) and error else "生成失败，请稍后重试。"
        return result

    def get_image_path(self, merchant_id: Any, job_id: Any, variant: str) -> tuple[Path, str]:
        if variant not in ("original", "thumb", "card"):
            raise AppError("INVALID_ARGUMENT", "variant 仅支持 original、thumb 或 card", 400)
        meta, job_dir = self._lookup_owned(merchant_id, job_id)
        status = meta.get("status")
        if status != "succeeded":
            if status in ("queued", "running", "preparing"):
                raise AppError("MERCHANT_JOB_NOT_READY", "商家任务尚未完成", 409)
            raise AppError("MERCHANT_JOB_FAILED", "商家任务未成功，暂无图片", 409)
        files = meta.get("files") if isinstance(meta.get("files"), dict) else {}
        if variant == "card":
            card_path = job_dir / "card.jpg"
            if not card_path.is_file():
                filename = files.get("original")
                if not isinstance(filename, str) or not filename or Path(filename).name != filename:
                    raise AppError("MERCHANT_JOB_IMAGE_MISSING", "商家任务图片不存在", 404)
                original_path = job_dir / filename
                if not original_path.is_file():
                    raise AppError("MERCHANT_JOB_IMAGE_MISSING", "商家任务图片不存在", 404)
                atomic_write_bytes(card_path, make_card_jpeg(original_path.read_bytes()))
            return card_path, "image/jpeg"
        filename = files.get("original") if variant == "original" else files.get("thumb")
        if not isinstance(filename, str) or not filename or Path(filename).name != filename:
            raise AppError("MERCHANT_JOB_IMAGE_MISSING", "商家任务图片不存在", 404)
        path = job_dir / filename
        if not path.is_file():
            raise AppError("MERCHANT_JOB_IMAGE_MISSING", "商家任务图片不存在", 404)
        media_type = "image/jpeg" if variant == "thumb" else str(files.get("mediaType") or "image/jpeg")
        return path, media_type

    # ---------- 清理 / 启动恢复 ----------
    def cleanup_expired(self, now: float | None = None) -> int:
        current = time.time() if now is None else float(now)
        cutoff = current - MERCHANT_JOB_TTL_SECONDS
        removed = 0
        if not self.root.is_dir():
            return 0
        for merchant_dir in list(self.root.iterdir()):
            if not merchant_dir.is_dir():
                continue
            for job_dir in list(merchant_dir.iterdir()):
                if not job_dir.is_dir():
                    continue
                job_id = job_dir.name
                with self._lock:
                    entry = self._jobs.get(job_id)
                    if entry is not None and entry["meta"].get("status") in ("queued", "running"):
                        continue
                meta_path = self._meta_path(job_dir)
                try:
                    stamp = meta_path.stat().st_mtime if meta_path.exists() else job_dir.stat().st_mtime
                except OSError:
                    continue
                if stamp < cutoff:
                    shutil.rmtree(job_dir, ignore_errors=True)
                    removed += 1
                    with self._lock:
                        self._jobs.pop(job_id, None)
            try:
                if not any(merchant_dir.iterdir()):
                    merchant_dir.rmdir()
            except OSError:
                pass
        return removed

    def recover_on_startup(self) -> None:
        self.cleanup_expired()
        if not self.root.is_dir():
            return
        for merchant_dir in list(self.root.iterdir()):
            if not merchant_dir.is_dir():
                continue
            for job_dir in list(merchant_dir.iterdir()):
                if not job_dir.is_dir():
                    continue
                meta_path = self._meta_path(job_dir)
                if not meta_path.is_file():
                    continue
                try:
                    data = json.loads(meta_path.read_text(encoding="utf-8"))
                except Exception:
                    continue
                if not isinstance(data, dict) or data.get("status") not in ("queued", "running", "preparing"):
                    continue
                data["status"] = "failed"
                data["error"] = "服务已重启，请重新提交。"
                data["updatedAt"] = utc_now()
                try:
                    atomic_write_bytes(
                        meta_path, json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")
                    )
                except OSError:
                    pass

    async def cleanup_loop(self, interval: float = 3600.0) -> None:
        try:
            while True:
                await asyncio.sleep(interval)
                await asyncio.to_thread(self.cleanup_expired)
        except asyncio.CancelledError:
            return
