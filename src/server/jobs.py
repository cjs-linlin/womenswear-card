"""生成任务管理器：轻量并发池、状态机、取消/超时、阶段耗时日志、成功落盘（先图片后历史）与失败保留。"""
from __future__ import annotations

import asyncio
import copy
import time
from pathlib import Path
from typing import Any

from .config import (
    CHANNEL_DEFAULTS,
    CHANNEL_IDS,
    CHANNEL_NAMES,
    DEFAULT_MAX_CONCURRENT_JOBS,
    MAX_CONCURRENT_JOBS,
    MAX_CUSTOM_SIZE_LENGTH,
    MAX_IMAGE_BYTES,
    MAX_INPUT_TOTAL_BYTES,
    MAX_PROMPT_LENGTH,
    MAX_REFS,
    MIN_CONCURRENT_JOBS,
    OPENAI_COMPAT_TIMEOUT_SECONDS,
)
from .errors import AppError
from .history import REF_KIND_PREFIX, HistoryService
from .library import LibraryService
from .presets import PresetService
from .providers import ImageInput, ProviderClient, ProviderError, inspect_image, public_error
from .settings import SecretsService, SettingsService
from .store import JsonStore, is_valid_id, new_id, utc_now

ACTIVE_STATUSES = ("queued", "preparing", "running")
TERMINAL_STATUSES = ("succeeded", "failed", "cancelled")
MAX_JOBS_KEPT = 50
FAILED_JOB_TTL_SECONDS = 30 * 60
MAX_SUMMARY_PROMPT = 60
MAX_LABEL_LENGTH = 200
MAX_SOURCE_LENGTH = 20


def _clean_text(value: Any, label: str, max_length: int, *, allow_empty: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise AppError("INVALID_ARGUMENT", f"{label}无效", 400)
    text = value.strip()
    if not allow_empty and not text:
        raise AppError("INVALID_ARGUMENT", f"{label}不能为空", 400)
    if len(text) > max_length:
        raise AppError("INVALID_ARGUMENT", f"{label}过长（最多 {max_length} 字符）", 400)
    return text


class JobManager:
    """内存任务管理器。

    并发模型：提交即入队（queued），由 `_dispatch` 按 FIFO 把任务填入空闲并发槽位
    （等价于 asyncio.Semaphore(limit)，但支持运行时按设置 1–4 调整上限）；
    各任务异步等待上游，仅在落盘时由 `asyncio.to_thread` + `store.lock` 串行写
    history.json。左栏提交后即可继续装配下一张。
    """

    def __init__(
        self,
        *,
        store: JsonStore,
        settings_service: SettingsService,
        secrets_service: SecretsService,
        preset_service: PresetService,
        library_service: LibraryService,
        history_service: HistoryService,
        provider_client: ProviderClient,
    ):
        self.store = store
        self.settings_service = settings_service
        self.secrets_service = secrets_service
        self.preset_service = preset_service
        self.library_service = library_service
        self.history_service = history_service
        self.provider = provider_client
        self._jobs: dict[str, dict] = {}
        self._order: list[str] = []
        self._queue: list[str] = []
        self._running: set[str] = set()

    # ---------- 查询 ----------
    def _public(self, entry: dict) -> dict:
        job = entry["job"]
        data = {
            "id": job["id"],
            "status": job["status"],
            "message": job.get("message", ""),
            "error": job.get("error", ""),
            "createdAt": job["createdAt"],
            "updatedAt": job["updatedAt"],
            "result": copy.deepcopy(job.get("result")),
            "summary": copy.deepcopy(entry.get("summary")),
        }
        if job["status"] == "queued":
            try:
                data["queuePosition"] = self._queue.index(job["id"]) + 1
            except ValueError:
                data["queuePosition"] = 1
        if job["status"] == "failed":
            data["task"] = copy.deepcopy(entry.get("taskSnapshot"))
        return data

    def get(self, job_id: str) -> dict:
        entry = self._jobs.get(job_id)
        if entry is None:
            raise AppError("JOB_NOT_FOUND", "生成任务不存在", 404)
        return self._public(entry)

    def list_jobs(self) -> list[dict]:
        """活跃任务（queued/preparing/running）+ 近期未忽略的失败任务，按提交顺序。"""
        now = time.monotonic()
        jobs: list[dict] = []
        for job_id in self._order:
            entry = self._jobs.get(job_id)
            if entry is None:
                continue
            status = entry["job"]["status"]
            if status in ACTIVE_STATUSES:
                jobs.append(self._public(entry))
            elif status == "failed" and not entry.get("dismissed"):
                finished = entry.get("finished_mono")
                if finished is None or now - finished <= FAILED_JOB_TTL_SECONDS:
                    jobs.append(self._public(entry))
        return jobs

    def dismiss(self, job_id: str) -> dict:
        """忽略失败任务卡（刷新后不再出现）；活跃任务需先取消。"""
        entry = self._jobs.get(job_id)
        if entry is None:
            raise AppError("JOB_NOT_FOUND", "生成任务不存在", 404)
        if entry["job"]["status"] in ACTIVE_STATUSES:
            raise AppError("JOB_ACTIVE", "任务仍在进行中，请先取消后再忽略", 409)
        entry["dismissed"] = True
        return self._public(entry)

    @property
    def active_count(self) -> int:
        return len(self._running)

    def _concurrency_limit(self) -> int:
        try:
            settings = self.settings_service.get()
            value = settings.get("maxConcurrentJobs", DEFAULT_MAX_CONCURRENT_JOBS)
            if isinstance(value, bool):
                raise TypeError("bool")
            value = int(value)
        except Exception:  # noqa: BLE001 - 设置读取异常时回退默认并发
            value = DEFAULT_MAX_CONCURRENT_JOBS
        return max(MIN_CONCURRENT_JOBS, min(MAX_CONCURRENT_JOBS, value))

    # ---------- 请求校验与解析 ----------
    def _local_ref_path(self, ref_id: str):
        if not is_valid_id(ref_id):
            return None
        for ext in ("png", "jpg", "webp"):
            candidate = self.store.originals_dir / f"{ref_id}.{ext}"
            if candidate.is_file():
                return candidate
        return None

    def _resolve_request(self, payload: dict, *, ref_paths: list[Path] | None = None) -> dict:
        if not isinstance(payload, dict):
            raise AppError("INVALID_ARGUMENT", "生成请求无效", 400)
        settings = self.settings_service.get()
        preset_id = payload.get("presetId") or None
        if preset_id is not None and not isinstance(preset_id, str):
            raise AppError("INVALID_ARGUMENT", "预设 ID 无效", 400)
        preset = None
        if preset_id:
            try:
                preset = self.preset_service.get(preset_id)
            except AppError:
                preset = None
        preset_deleted = bool(preset_id) and preset is None
        preset_name = preset["name"] if preset else _clean_text(payload.get("presetName") or "未命名预设", "预设名称", 60)

        prompt = payload.get("prompt")
        if not isinstance(prompt, str) or not prompt.strip():
            raise AppError("INVALID_PROMPT", "请先输入提示词", 400)
        if len(prompt) > MAX_PROMPT_LENGTH or "\x00" in prompt:
            raise AppError("INVALID_PROMPT", f"提示词不能超过 {MAX_PROMPT_LENGTH} 字符且不含空字符", 400)

        size = payload.get("size")
        if not isinstance(size, str) or not size.strip():
            raise AppError("INVALID_SIZE", "请选择或输入尺寸", 400)
        size = size.strip()
        if len(size) > MAX_CUSTOM_SIZE_LENGTH or any(ord(c) < 32 for c in size):
            raise AppError("INVALID_SIZE", "尺寸格式无效（最多 64 字符，不含控制字符）", 400)

        channel_override = payload.get("channelOverride") or ""
        if not isinstance(channel_override, str) or channel_override not in ("", *CHANNEL_IDS):
            raise AppError("INVALID_CHANNEL", "临时渠道无效", 400)
        model_override = payload.get("modelOverride") or ""
        if not isinstance(model_override, str):
            raise AppError("INVALID_MODEL", "模型 ID 无效", 400)
        model_override = model_override.strip()
        if model_override and (len(model_override) > 256 or any(ord(c) < 33 for c in model_override)):
            raise AppError("INVALID_MODEL", "模型 ID 无效（不能含空白/控制字符且不超过 256 字符）", 400)

        # 渠道三层解析：左栏临时切换 → 预设覆盖 → 全局默认
        preset_channel = (preset or {}).get("channelOverride", "") or ""
        channel = channel_override or preset_channel or settings["globalChannel"]
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "生图渠道无效", 400)
        endpoint = (settings["channels"].get(channel, {}).get("endpoint") or "").strip()
        if not endpoint:
            raise AppError("ENDPOINT_MISSING", f"请先在设置中填写「{CHANNEL_NAMES[channel]}」的接口地址", 400)

        channel_default_model = (
            (settings["channels"].get(channel, {}).get("model") or "").strip()
            or CHANNEL_DEFAULTS[channel]["model"]
        )
        if model_override:
            model = model_override
        elif channel_override:
            model = channel_default_model
        elif (preset or {}).get("modelOverride"):
            model = str(preset["modelOverride"]).strip()
        elif preset_channel and preset_channel != settings["globalChannel"]:
            model = channel_default_model
        else:
            model = (settings.get("globalModel") or "").strip()
        if not model:
            raise AppError("MODEL_MISSING", "请先在设置中配置模型 ID，或在左栏填写模型 ID", 400)

        api_key = self.secrets_service.get_key(channel)
        if not api_key:
            raise AppError("KEY_MISSING", f"请先在设置中配置「{CHANNEL_NAMES[channel]}」的 API Key", 400)

        raw_refs = payload.get("refs") or []
        if not isinstance(raw_refs, list):
            raise AppError("INVALID_ARGUMENT", "参考图列表无效", 400)
        if len(raw_refs) > MAX_REFS:
            raise AppError("TOO_MANY_REFS", f"参考图最多 {MAX_REFS} 张", 400)
        refs: list[dict] = []
        if ref_paths is not None:
            # 商家端等内部调用：参考图来自服务端临时文件，不经过资产库/历史图池校验
            if len(ref_paths) > MAX_REFS:
                raise AppError("TOO_MANY_REFS", f"参考图最多 {MAX_REFS} 张", 400)
            for index, raw_path in enumerate(ref_paths, 1):
                path = Path(raw_path)
                if not path.is_file():
                    raise AppError("REF_MISSING", f"参考图 {index} 文件不存在", 400)
                refs.append(
                    {
                        "kind": "local",
                        "sourceId": f"merchant-ref-{index}",
                        "label": f"参考图 {index}",
                        "source": "商家端",
                        "path": path,
                    }
                )
        else:
            asset_ids = {asset["id"] for asset in self.library_service.list_assets()}
            history_ids = {item["id"] for item in self.history_service.list_items()}
            for raw in raw_refs:
                if not isinstance(raw, dict):
                    raise AppError("INVALID_ARGUMENT", "参考图条目无效", 400)
                kind = raw.get("kind")
                if kind not in REF_KIND_PREFIX:
                    raise AppError("INVALID_ARGUMENT", "参考图来源无效", 400)
                source_id = raw.get("sourceId")
                if not isinstance(source_id, str) or not is_valid_id(source_id) or not source_id.startswith(REF_KIND_PREFIX[kind]):
                    raise AppError("INVALID_ARGUMENT", "参考图 ID 无效", 400)
                label = _clean_text(raw.get("label") or "参考图", "参考图名称", MAX_LABEL_LENGTH)
                source = _clean_text(raw.get("source") or "", "参考图来源", MAX_SOURCE_LENGTH, allow_empty=True)
                missing_message = f"参考图「{label}」的源素材已删除，请移除后再生成"
                if kind == "asset":
                    if source_id not in asset_ids:
                        raise AppError("REF_MISSING", missing_message, 400)
                    asset = self.library_service.get_asset(source_id)
                    path = self.store.image_path(asset["file"])
                elif kind == "history":
                    if source_id not in history_ids:
                        raise AppError("REF_MISSING", missing_message, 400)
                    try:
                        item = self.history_service.get_item(source_id)
                        path = self.store.image_path(item["file"])
                    except AppError:
                        raise AppError("REF_MISSING", missing_message, 400)
                else:
                    path = self._local_ref_path(source_id)
                    if path is None:
                        raise AppError("REF_MISSING", missing_message, 400)
                if not path.is_file():
                    raise AppError("REF_MISSING", missing_message, 400)
                refs.append(
                    {"kind": kind, "sourceId": source_id, "label": label, "source": source or ("本地图" if kind == "local" else ""), "path": path}
                )

        timeout_seconds = settings.get("openaiTimeoutSeconds", OPENAI_COMPAT_TIMEOUT_SECONDS)
        if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, (int, float)):
            timeout_seconds = OPENAI_COMPAT_TIMEOUT_SECONDS
        return {
            "presetId": preset["id"] if preset else None,
            "presetName": preset_name,
            "presetDeleted": preset_deleted,
            "prompt": prompt,
            "size": size,
            "channel": channel,
            "channelName": CHANNEL_NAMES[channel],
            "endpoint": endpoint,
            "model": model,
            "apiKey": api_key,
            "timeout": float(timeout_seconds) if channel == "openai_compat" else None,
            "explicitChannelOverride": channel_override,
            "explicitModelOverride": model_override,
            "refs": refs,
        }

    def resolve_merchant_request(self, *, preset: dict, ref_paths: list[Path]) -> dict:
        """商家端固定走服务端预设：提示词/尺寸/渠道/模型全部来自预设与服务端设置，不接受调用方覆盖。"""
        if not isinstance(preset, dict):
            raise AppError("INVALID_ARGUMENT", "商家端平拍预设无效", 400)
        payload = {
            "presetId": preset.get("id"),
            "presetName": preset.get("name"),
            "prompt": preset.get("prompt"),
            "size": preset.get("size"),
            "channelOverride": "",
            "modelOverride": "",
            "refs": [],
        }
        return self._resolve_request(payload, ref_paths=ref_paths)

    def resolve_merchant_model_request(self, *, preset: dict, ref_paths: list[Path], prompt: str, size: str) -> dict:
        """商家端模特图固定使用服务端预设渠道/模型，Prompt 与 3:4 尺寸由服务端组装。"""
        if not isinstance(preset, dict):
            raise AppError("INVALID_ARGUMENT", "商家端模特预设无效", 400)
        payload = {
            "presetId": preset.get("id"),
            "presetName": preset.get("name"),
            "prompt": prompt,
            "size": size,
            "channelOverride": "",
            "modelOverride": "",
            "refs": [],
        }
        return self._resolve_request(payload, ref_paths=ref_paths)

    # ---------- 提交与调度 ----------
    def submit(self, payload: dict):
        """校验并入队；有空闲并发槽位时立即执行，否则保持 queued 等待自动调度。"""
        request = self._resolve_request(payload)
        job_id = new_id("j")
        now = utc_now()
        job = {
            "id": job_id,
            "status": "queued",
            "message": "排队中…",
            "error": "",
            "createdAt": now,
            "updatedAt": now,
            "result": None,
        }
        entry = {
            "job": job,
            "cancel_requested": False,
            "runner": None,
            "request": request,
            "summary": {
                "presetName": request["presetName"],
                "presetId": request["presetId"],
                "size": request["size"],
                "channelName": request["channelName"],
                "model": request["model"],
                "refCount": len(request["refs"]),
                "promptPreview": request["prompt"][:MAX_SUMMARY_PROMPT],
            },
            "taskSnapshot": {
                "presetId": request["presetId"],
                "presetName": request["presetName"],
                "presetDeleted": request["presetDeleted"],
                "prompt": request["prompt"],
                "size": request["size"],
                "channelOverride": request["explicitChannelOverride"],
                "modelOverride": request["explicitModelOverride"],
                "refs": [
                    {"kind": ref["kind"], "sourceId": ref["sourceId"], "label": ref["label"], "source": ref["source"]}
                    for ref in request["refs"]
                ],
            },
            "submitted_mono": time.monotonic(),
            "started_mono": None,
            "finished_mono": None,
            "dismissed": False,
        }
        self._jobs[job_id] = entry
        self._order.append(job_id)
        self._queue.append(job_id)
        self._trim()
        self._dispatch()
        return self._public(entry)

    def _trim(self) -> None:
        while len(self._order) > MAX_JOBS_KEPT:
            removable = next(
                (
                    job_id
                    for job_id in self._order
                    if job_id in self._jobs and self._jobs[job_id]["job"]["status"] in TERMINAL_STATUSES
                ),
                None,
            )
            if removable is None:
                break
            self._order.remove(removable)
            self._jobs.pop(removable, None)

    def _dispatch(self) -> None:
        """按 FIFO 把排队任务填入空闲并发槽位（上限由设置 maxConcurrentJobs 动态决定，1–4）。"""
        if not self._queue:
            return
        limit = self._concurrency_limit()
        while self._queue and len(self._running) < limit:
            job_id = self._queue.pop(0)
            entry = self._jobs.get(job_id)
            if entry is None or entry["cancel_requested"] or entry["job"]["status"] != "queued":
                continue
            job = entry["job"]
            job["status"] = "preparing"
            job["message"] = "正在准备参考图…"
            job["updatedAt"] = utc_now()
            entry["started_mono"] = time.monotonic()
            self._running.add(job_id)
            entry["runner"] = asyncio.create_task(self._run(entry, entry["request"]))

    def cancel(self, job_id: str) -> dict:
        entry = self._jobs.get(job_id)
        if entry is None:
            raise AppError("JOB_NOT_FOUND", "生成任务不存在", 404)
        job = entry["job"]
        if job["status"] in TERMINAL_STATUSES:
            return self._public(entry)
        entry["cancel_requested"] = True
        if job_id in self._queue:
            self._queue.remove(job_id)
        job["status"] = "cancelled"
        job["message"] = ""
        job["error"] = "已取消。"
        job["updatedAt"] = utc_now()
        entry["finished_mono"] = time.monotonic()
        runner = entry.get("runner")
        if runner is not None and not runner.done():
            runner.cancel()
        return self._public(entry)

    async def shutdown(self) -> None:
        self._queue.clear()
        pending = []
        for entry in self._jobs.values():
            if entry["job"]["status"] in ACTIVE_STATUSES:
                entry["cancel_requested"] = True
                runner = entry.get("runner")
                if runner is not None and not runner.done():
                    runner.cancel()
                    pending.append(runner)
        if pending:
            await asyncio.gather(*pending, return_exceptions=True)
        self._running.clear()

    # ---------- 执行 ----------
    def _persist_success(self, entry: dict, request: dict, raw: bytes, ref_bytes: list[bytes]) -> dict:
        if entry["cancel_requested"]:
            raise asyncio.CancelledError()
        history_id = new_id("h")
        image_meta = self.store.save_image(history_id, raw)
        saved_refs: list[dict] = []
        try:
            for index, (ref, data) in enumerate(zip(request["refs"], ref_bytes), 1):
                snapshot = self.store.save_ref_snapshot(history_id, index, data)
                saved_refs.append(
                    {
                        "kind": ref["kind"],
                        "sourceId": ref["sourceId"],
                        "label": ref["label"],
                        "source": ref["source"],
                        "snapshot": snapshot,
                    }
                )
            item = {
                "id": history_id,
                "sessionId": "",
                "kind": "generated",
                "presetId": request["presetId"],
                "presetName": request["presetName"],
                "presetDeleted": request["presetDeleted"],
                "prompt": request["prompt"],
                "size": request["size"],
                "channelId": request["channel"],
                "channelName": request["channelName"],
                "model": request["model"],
                "explicitChannelOverride": request["explicitChannelOverride"],
                "explicitModelOverride": request["explicitModelOverride"],
                "refs": saved_refs,
                **image_meta,
                "createdAt": utc_now(),
            }
            try:
                return self.history_service.append_item(item)
            except Exception:
                self.store.trash_image([image_meta["file"], image_meta["thumb"]])
                self.store.remove_refs_dir(history_id)
                raise
        except Exception:
            self.store.trash_image([image_meta["file"], image_meta["thumb"]])
            self.store.remove_refs_dir(history_id)
            raise

    def _log_timing(
        self,
        outcome: str,
        entry: dict,
        request: dict,
        *,
        timings: dict[str, float],
        save_ms: float,
        refs: int | None = None,
        code: str = "",
    ) -> None:
        """脱敏阶段耗时日志：queue_ms 排队 / request_ms 上游等待 / download_ms 下载 / save_ms 本地落盘 / total_ms 总耗时。"""
        now = time.monotonic()
        submitted = entry["submitted_mono"]
        started = entry["started_mono"] if entry["started_mono"] is not None else now
        total_ms = max(0.0, (now - submitted) * 1000)
        queue_ms = max(0.0, (started - submitted) * 1000)
        request_ms = float(timings.get("request_ms", 0.0))
        download_ms = float(timings.get("download_ms", 0.0))
        parts = [f"generate {outcome} job={entry['job']['id']}", f"channel={request['channel']}"]
        if outcome == "succeeded":
            parts.append(f"history={entry['job']['result']['historyItem']['id']}")
            if refs is not None:
                parts.append(f"refs={refs}")
        if code:
            parts.append(f"code={code}")
        parts.extend(
            [
                f"queue_ms={queue_ms:.0f}",
                f"request_ms={request_ms:.0f}",
                f"download_ms={download_ms:.0f}",
                f"save_ms={save_ms:.0f}",
                f"total_ms={total_ms:.0f}",
            ]
        )
        self.store.append_log(" ".join(parts))

    async def _run(self, entry: dict, request: dict) -> None:
        job = entry["job"]
        job_id = job["id"]
        timings: dict[str, float] = {"request_ms": 0.0, "download_ms": 0.0}
        save_ms = 0.0
        try:
            ref_images: list[ImageInput] = []
            ref_bytes: list[bytes] = []
            total = 0
            for ref in request["refs"]:
                if entry["cancel_requested"]:
                    raise asyncio.CancelledError()
                data = await asyncio.to_thread(ref["path"].read_bytes)
                if len(data) > MAX_IMAGE_BYTES:
                    raise AppError("IMAGE_TOO_LARGE", f"参考图「{ref['label']}」超过 30 MiB", 413)
                total += len(data)
                if total > MAX_INPUT_TOTAL_BYTES:
                    raise AppError("REFS_TOO_LARGE", "参考图片总大小超过 96 MiB 限制", 413)
                ref_images.append(inspect_image(data))
                ref_bytes.append(data)

            if entry["cancel_requested"]:
                raise asyncio.CancelledError()
            job["status"] = "running"
            job["message"] = "正在生成…"
            job["updatedAt"] = utc_now()

            raw = await self.provider.generate(
                channel=request["channel"],
                endpoint=request["endpoint"],
                api_key=request["apiKey"],
                model=request["model"],
                prompt=request["prompt"],
                size=request["size"],
                images=ref_images,
                timeout=request.get("timeout"),
                timings=timings,
            )
            if entry["cancel_requested"]:
                raise asyncio.CancelledError()

            save_started = time.perf_counter()
            item = await asyncio.to_thread(self._persist_success, entry, request, raw, ref_bytes)
            save_ms = (time.perf_counter() - save_started) * 1000
            # 一旦历史已落盘即视为成功，避免出现「已取消但历史里留下记录」的不一致
            job["status"] = "succeeded"
            job["message"] = "生成完成"
            job["error"] = ""
            job["result"] = {"historyItem": item}
            entry["finished_mono"] = time.monotonic()
            self._log_timing("succeeded", entry, request, timings=timings, save_ms=save_ms, refs=len(ref_images))
        except asyncio.CancelledError:
            job["status"] = "cancelled"
            job["error"] = "已取消。"
            job["message"] = ""
            entry["finished_mono"] = time.monotonic()
            if entry.get("started_mono") is not None:
                self._log_timing("cancelled", entry, request, timings=timings, save_ms=save_ms)
        except ProviderError as exc:
            job["status"] = "failed"
            job["error"] = public_error(exc.message, request.get("apiKey", ""))
            job["message"] = ""
            entry["finished_mono"] = time.monotonic()
            self._log_timing("failed", entry, request, timings=timings, save_ms=save_ms, code=exc.code)
        except AppError as exc:
            job["status"] = "failed"
            job["error"] = public_error(exc.message, request.get("apiKey", ""))
            job["message"] = ""
            entry["finished_mono"] = time.monotonic()
            self._log_timing("failed", entry, request, timings=timings, save_ms=save_ms, code=exc.code)
        except Exception:  # noqa: BLE001
            job["status"] = "failed"
            job["error"] = "生成失败，请检查图片或设置后手动重试。"
            job["message"] = ""
            entry["finished_mono"] = time.monotonic()
            self._log_timing("failed", entry, request, timings=timings, save_ms=save_ms, code="UNEXPECTED")
        finally:
            job["updatedAt"] = utc_now()
            self._running.discard(job_id)
            self._dispatch()
