"""视频抽帧会话（临时）与抽帧包（持久化）：落盘、图片读取、AI 结果记录、填入参考图与过期清理。"""
from __future__ import annotations

import copy
import json
import shutil
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from . import frames as frames_mod
from .card_images import make_card_jpeg
from .config import (
    FRAME_SESSION_TTL_SECONDS,
    MAX_FRAME_PACK_NAME_LENGTH,
    VIDEO_TEMP_TTL_SECONDS,
)
from .errors import AppError
from .store import JsonStore, atomic_write_bytes, is_valid_id, new_id, utc_now

PACKS_FILE = "frame-packs.json"
MAX_PACK_FRAMES = 30


def _default_pack_document() -> dict:
    return {"version": 1, "packs": []}


def validate_pack_document(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise AppError("INVALID_FRAME_PACKS", "抽帧包文件结构无效", 400)
    packs = data.get("packs")
    if not isinstance(packs, list):
        raise AppError("INVALID_FRAME_PACKS", "抽帧包条目无效", 400)
    seen: set[str] = set()
    for pack in packs:
        if not isinstance(pack, dict):
            raise AppError("INVALID_FRAME_PACKS", "抽帧包条目无效", 400)
        pack_id = pack.get("id")
        if not isinstance(pack_id, str) or not pack_id or pack_id in seen:
            raise AppError("INVALID_FRAME_PACKS", "抽帧包 ID 无效或重复", 400)
        seen.add(pack_id)
        if not isinstance(pack.get("name"), str) or not pack["name"].strip():
            raise AppError("INVALID_FRAME_PACKS", "抽帧包名称无效", 400)
        frames = pack.get("frames")
        if not isinstance(frames, list) or not frames:
            raise AppError("INVALID_FRAME_PACKS", "抽帧包帧列表无效", 400)
        for frame in frames:
            if not isinstance(frame, dict):
                raise AppError("INVALID_FRAME_PACKS", "抽帧包帧条目无效", 400)
            for field in ("file", "thumb"):
                if not isinstance(frame.get(field), str) or not frame[field]:
                    raise AppError("INVALID_FRAME_PACKS", "抽帧包帧文件路径无效", 400)


def _clean_pack_name(value: Any, fallback: str) -> str:
    raw = value.strip() if isinstance(value, str) else ""
    name = raw or fallback
    return name[:MAX_FRAME_PACK_NAME_LENGTH]


def _default_pack_name(filename: str) -> str:
    stem = Path(filename or "视频").stem.strip() or "视频"
    stamp = time.strftime("%m%d-%H%M")
    return f"{stem[:32]} · 抽帧包 {stamp}"


class FramePackService:
    def __init__(self, store: JsonStore, *, base_path: str = ""):
        self.store = store
        self.base_path = base_path
        self.lock = threading.RLock()
        self.tmp_dir = self.store.data_dir / "tmp"
        self.sessions_dir = self.tmp_dir / "frame-sessions"
        self.packs_dir = self.store.data_dir / "frame-packs"
        for directory in (self.tmp_dir, self.sessions_dir, self.packs_dir):
            directory.mkdir(parents=True, exist_ok=True)

    # ---------- 路径与校验 ----------
    def create_upload_path(self, extension: str) -> Path:
        self.tmp_dir.mkdir(parents=True, exist_ok=True)
        return self.tmp_dir / f"video-{uuid.uuid4().hex}{extension}"

    def _session_dir(self, session_id: str) -> Path:
        if not is_valid_id(session_id) or not session_id.startswith("vf-"):
            raise AppError("FRAME_SESSION_NOT_FOUND", "抽帧会话不存在或已过期", 404)
        return self.sessions_dir / session_id

    def _pack_dir(self, pack_id: str) -> Path:
        if not is_valid_id(pack_id) or not pack_id.startswith("fp-"):
            raise AppError("FRAME_PACK_NOT_FOUND", "抽帧包不存在", 404)
        return self.packs_dir / pack_id

    def _session_url(self, session_id: str, frame_index: int, variant: str) -> str:
        return self.base_path + f"/api/video-frames/sessions/{session_id}/frames/{frame_index}?variant={variant}"

    def _pack_url(self, pack_id: str, frame_index: int, variant: str) -> str:
        return self.base_path + f"/api/frame-packs/{pack_id}/frames/{frame_index}?variant={variant}"

    # ---------- 临时会话 ----------
    def _session_file(self, session_id: str) -> Path:
        return self._session_dir(session_id) / "session.json"

    def _write_session(self, document: dict) -> None:
        session_dir = self._session_dir(document["id"])
        atomic_write_bytes(session_dir / "session.json", json.dumps(document, ensure_ascii=False, indent=2).encode("utf-8"))

    def _load_session(self, session_id: str) -> dict:
        path = self._session_file(session_id)
        if not path.is_file():
            raise AppError("FRAME_SESSION_NOT_FOUND", "抽帧会话不存在或已过期，请重新上传视频", 404)
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            raise AppError("FRAME_SESSION_NOT_FOUND", "抽帧会话已损坏，请重新上传视频", 404)
        if not isinstance(data, dict) or data.get("id") != session_id or not isinstance(data.get("frames"), list):
            raise AppError("FRAME_SESSION_NOT_FOUND", "抽帧会话无效，请重新上传视频", 404)
        return data

    def _public_session(self, document: dict) -> dict:
        session_id = document["id"]
        frames = []
        for frame in document["frames"]:
            frames.append(
                {
                    "index": frame["index"],
                    "timeSec": frame.get("timeSec", 0),
                    "frameNumber": frame.get("frameNumber", 0),
                    "width": frame.get("width", 0),
                    "height": frame.get("height", 0),
                    "sharpness": frame.get("sharpness", 0),
                    "segment": frame.get("segment", frame["index"]),
                    "thumbUrl": self._session_url(session_id, frame["index"], "thumb"),
                    "originalUrl": self._session_url(session_id, frame["index"], "original"),
                }
            )
        return {
            "id": session_id,
            "createdAt": document.get("createdAt", ""),
            "filename": document.get("filename", ""),
            "video": copy.deepcopy(document.get("video") or {}),
            "targetFrames": document.get("targetFrames", len(frames)),
            "frames": frames,
            "aiPick": copy.deepcopy(document.get("aiPick")),
        }

    def extract_session(self, video_path: Path, *, filename: str, target_frames: int) -> dict:
        session_id = new_id("vf")
        session_dir = self._session_dir(session_id)
        session_dir.mkdir(parents=True, exist_ok=True)
        safe_filename = Path(filename or "video.mp4").name[:120] or "video.mp4"
        try:
            video_meta, frames_meta = frames_mod.extract_frames(video_path, session_dir, target_frames)
        except Exception:
            shutil.rmtree(session_dir, ignore_errors=True)
            raise
        finally:
            try:
                Path(video_path).unlink(missing_ok=True)
            except OSError:
                pass
        document = {
            "version": 1,
            "id": session_id,
            "createdAt": utc_now(),
            "filename": safe_filename,
            "video": video_meta,
            "targetFrames": int(target_frames),
            "frames": frames_meta,
            "aiPick": None,
        }
        self._write_session(document)
        return self._public_session(document)

    def get_session(self, session_id: str) -> dict:
        return self._public_session(self._load_session(session_id))

    def session_frame_path(self, session_id: str, frame_index: int, variant: str) -> Path:
        if variant not in ("original", "thumb", "card"):
            raise AppError("INVALID_ARGUMENT", "variant 仅支持 original、thumb 或 card", 400)
        document = self._load_session(session_id)
        if not isinstance(frame_index, int) or frame_index < 0 or frame_index >= len(document["frames"]):
            raise AppError("FRAME_NOT_FOUND", "抽帧不存在", 404)
        frames_dir = self._session_dir(session_id) / "frames"
        suffix = "card" if variant == "card" else ("original" if variant == "original" else "thumb")
        path = frames_dir / f"{frame_index}-{suffix}.jpg"
        if not path.is_file() and variant == "card":
            original = frames_dir / f"{frame_index}-original.jpg"
            if not original.is_file():
                raise AppError("FRAME_NOT_FOUND", "抽帧文件不存在", 404)
            atomic_write_bytes(path, make_card_jpeg(original.read_bytes()))
        if not path.is_file():
            raise AppError("FRAME_NOT_FOUND", "抽帧文件不存在", 404)
        return path

    def session_thumb_bytes(self, session_id: str, frame_index: int) -> bytes:
        return self.session_frame_path(session_id, frame_index, "thumb").read_bytes()

    def record_ai_pick(
        self,
        session_id: str,
        *,
        picks: list[dict[str, Any]],
        garment_prompt: str,
        elapsed_ms: int,
        model: str,
    ) -> dict:
        with self.lock:
            document = self._load_session(session_id)
            frame_count = len(document["frames"])
            normalized: list[dict[str, Any]] = []
            seen: set[int] = set()
            for item in picks or []:
                if not isinstance(item, dict):
                    continue
                index = item.get("index")
                if isinstance(index, bool) or not isinstance(index, int):
                    continue
                if index < 0 or index >= frame_count or index in seen:
                    continue
                seen.add(index)
                category = item.get("category") if isinstance(item.get("category"), str) else ""
                reason = item.get("reason") if isinstance(item.get("reason"), str) else ""
                normalized.append(
                    {"index": index, "category": category.strip()[:12], "reason": reason.strip()[:200]}
                )
                if len(normalized) >= 6:
                    break
            if not normalized:
                raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型未返回有效的帧编号", 502)
            document["aiPick"] = {
                "picks": normalized,
                "garmentPrompt": (garment_prompt or "")[:2000],
                "elapsedMs": int(elapsed_ms or 0),
                "model": model or "",
                "pickedAt": utc_now(),
            }
            self._write_session(document)
            return self._public_session(document)

    # ---------- 抽帧包 ----------
    def _load_document(self) -> dict:
        return self.store.read_document(PACKS_FILE, _default_pack_document, validate_pack_document)

    def _save_document(self, document: dict) -> None:
        self.store.write_document(PACKS_FILE, document, validate_pack_document)

    def _decorate_pack(self, pack: dict) -> dict:
        public = copy.deepcopy(pack)
        pack_id = public["id"]
        for frame in public.get("frames", []):
            index = frame["index"]
            frame["thumbUrl"] = self._pack_url(pack_id, index, "thumb")
            frame["originalUrl"] = self._pack_url(pack_id, index, "original")
        frames = public.get("frames", [])
        public["frameCount"] = len(frames)
        public["coverThumbUrl"] = frames[0]["thumbUrl"] if frames else ""
        return public

    def list_packs(self) -> list[dict]:
        with self.lock:
            document = self._load_document()
            return [self._decorate_pack(pack) for pack in document["packs"]]

    def get_pack(self, pack_id: str) -> dict:
        with self.lock:
            document = self._load_document()
            for pack in document["packs"]:
                if pack["id"] == pack_id:
                    return self._decorate_pack(pack)
        raise AppError("FRAME_PACK_NOT_FOUND", "抽帧包不存在", 404)

    def save_pack(self, payload: Any) -> dict:
        if not isinstance(payload, dict):
            raise AppError("INVALID_ARGUMENT", "抽帧包请求无效", 400)
        session_id = payload.get("sessionId")
        if not isinstance(session_id, str) or not session_id.strip():
            raise AppError("INVALID_ARGUMENT", "缺少 sessionId", 400)
        session_id = session_id.strip()
        with self.lock:
            session = self._load_session(session_id)
            session_frames = session["frames"]
            frame_count = len(session_frames)
            raw_selected = payload.get("selectedIndices")
            if raw_selected is None:
                ai_pick = session.get("aiPick") or {}
                raw_selected = [item["index"] for item in ai_pick.get("picks") or []]
            if not isinstance(raw_selected, list):
                raise AppError("INVALID_ARGUMENT", "selectedIndices 需为数组", 400)
            selected: list[int] = []
            for value in raw_selected:
                if isinstance(value, bool) or not isinstance(value, int):
                    raise AppError("INVALID_ARGUMENT", "selectedIndices 包含无效帧编号", 400)
                if value < 0 or value >= frame_count:
                    raise AppError("INVALID_ARGUMENT", "selectedIndices 超出抽帧范围", 400)
                if value not in selected:
                    selected.append(value)
            if not selected:
                raise AppError("INVALID_ARGUMENT", "请至少勾选 1 帧再保存", 400)
            if len(selected) > MAX_PACK_FRAMES:
                raise AppError("INVALID_ARGUMENT", f"单个抽帧包最多保存 {MAX_PACK_FRAMES} 帧", 400)

            fallback_name = _default_pack_name(session.get("filename", "视频"))
            name = _clean_pack_name(payload.get("name"), fallback_name)
            garment_prompt = payload.get("garmentPrompt")
            if not isinstance(garment_prompt, str) or not garment_prompt.strip():
                ai_pick = session.get("aiPick") or {}
                garment_prompt = ai_pick.get("garmentPrompt") if isinstance(ai_pick.get("garmentPrompt"), str) else ""
            garment_prompt = (garment_prompt or "").strip()[:2000]

            picks_by_index: dict[int, dict[str, Any]] = {}
            for item in (session.get("aiPick") or {}).get("picks") or []:
                if isinstance(item, dict) and isinstance(item.get("index"), int):
                    picks_by_index[item["index"]] = item

            pack_id = new_id("fp")
            pack_dir = self._pack_dir(pack_id)
            frames_dir = pack_dir / "frames"
            frames_dir.mkdir(parents=True, exist_ok=True)
            session_dir = self._session_dir(session_id)
            pack_frames: list[dict[str, Any]] = []
            try:
                for new_index, source_index in enumerate(selected):
                    source_meta = session_frames[source_index]
                    source_original = session_dir / "frames" / f"{source_index}-original.jpg"
                    source_thumb = session_dir / "frames" / f"{source_index}-thumb.jpg"
                    if not source_original.is_file() or not source_thumb.is_file():
                        raise AppError("FRAME_NOT_FOUND", "抽帧文件不存在，请重新抽帧", 404)
                    shutil.copyfile(source_original, frames_dir / f"{new_index}-original.jpg")
                    shutil.copyfile(source_thumb, frames_dir / f"{new_index}-thumb.jpg")
                    pick = picks_by_index.get(source_index) or {}
                    pack_frames.append(
                        {
                            "index": new_index,
                            "sourceIndex": source_index,
                            "timeSec": source_meta.get("timeSec", 0),
                            "width": source_meta.get("width", 0),
                            "height": source_meta.get("height", 0),
                            "category": pick.get("category", ""),
                            "reason": pick.get("reason", ""),
                            "file": f"frame-packs/{pack_id}/frames/{new_index}-original.jpg",
                            "thumb": f"frame-packs/{pack_id}/frames/{new_index}-thumb.jpg",
                            "mediaType": "image/jpeg",
                        }
                    )
                now = utc_now()
                pack = {
                    "id": pack_id,
                    "name": name,
                    "createdAt": now,
                    "updatedAt": now,
                    "garmentPrompt": garment_prompt,
                    "video": copy.deepcopy(session.get("video") or {}),
                    "sourceSessionId": session_id,
                    "selectedIndices": selected,
                    "frames": pack_frames,
                }
                document = self._load_document()
                document["packs"].insert(0, pack)
                self._save_document(document)
            except Exception:
                shutil.rmtree(pack_dir, ignore_errors=True)
                raise
            return self._decorate_pack(pack)

    def delete_pack(self, pack_id: str) -> dict:
        with self.lock:
            self._pack_dir(pack_id)
            document = self._load_document()
            target = next((pack for pack in document["packs"] if pack["id"] == pack_id), None)
            if target is None:
                raise AppError("FRAME_PACK_NOT_FOUND", "抽帧包不存在", 404)
            document["packs"] = [pack for pack in document["packs"] if pack["id"] != pack_id]
            self._save_document(document)
            folder = self.packs_dir / pack_id
            if folder.is_dir():
                try:
                    target_dir = self.store.trash_dir / f"{pack_id}-{uuid.uuid4().hex[:8]}"
                    shutil.move(str(folder), str(target_dir))
                except OSError:
                    shutil.rmtree(folder, ignore_errors=True)
            return {"deleted": pack_id}

    def pack_frame_path(self, pack_id: str, frame_index: int, variant: str) -> Path:
        if variant not in ("original", "thumb"):
            raise AppError("INVALID_ARGUMENT", "variant 仅支持 original 或 thumb", 400)
        pack = self.get_pack(pack_id)
        frames = pack["frames"]
        if not isinstance(frame_index, int) or frame_index < 0 or frame_index >= len(frames):
            raise AppError("FRAME_NOT_FOUND", "抽帧不存在", 404)
        relative = frames[frame_index]["file"] if variant == "original" else frames[frame_index]["thumb"]
        path = self.store.image_path(relative)
        if not path.is_file():
            raise AppError("FRAME_NOT_FOUND", "抽帧文件不存在", 404)
        return path

    def to_refs(self, pack_id: str, indices: Any = None) -> list[dict]:
        pack = self.get_pack(pack_id)
        frames = pack["frames"]
        if indices is None:
            selected = list(range(len(frames)))
        else:
            if not isinstance(indices, list):
                raise AppError("INVALID_ARGUMENT", "indices 需为数组", 400)
            selected = []
            for value in indices:
                if isinstance(value, bool) or not isinstance(value, int):
                    raise AppError("INVALID_ARGUMENT", "indices 包含无效帧编号", 400)
                if value < 0 or value >= len(frames):
                    raise AppError("INVALID_ARGUMENT", "indices 超出抽帧包范围", 400)
                if value not in selected:
                    selected.append(value)
            if not selected:
                raise AppError("INVALID_ARGUMENT", "请至少选择 1 帧", 400)
        created: list[dict] = []
        saved_files: list[str] = []
        try:
            for index in selected:
                frame = frames[index]
                path = self.store.image_path(frame["file"])
                if not path.is_file():
                    raise AppError("FRAME_NOT_FOUND", "抽帧文件不存在", 404)
                data = path.read_bytes()
                ref_id = new_id("r")
                meta = self.store.save_image(ref_id, data)
                saved_files.extend([meta["file"], meta["thumb"]])
                label = f"{pack['name']} · 帧{int(frame.get('sourceIndex', index)) + 1}"
                created.append(
                    {
                        "id": ref_id,
                        "kind": "local",
                        "sourceId": ref_id,
                        "label": label[:40],
                        "source": "抽帧包",
                        "width": meta["width"],
                        "height": meta["height"],
                        "thumbUrl": self.base_path + f"/api/thumbs/refs/{ref_id}",
                        "imageUrl": self.base_path + f"/api/images/refs/{ref_id}",
                    }
                )
        except Exception:
            self.store.trash_image(saved_files)
            raise
        return created

    # ---------- 临时文件清理 ----------
    def cleanup_expired(self, now: float | None = None) -> int:
        current = time.time() if now is None else float(now)
        removed = 0
        with self.lock:
            cutoff = current - FRAME_SESSION_TTL_SECONDS
            if self.sessions_dir.is_dir():
                for entry in list(self.sessions_dir.iterdir()):
                    if not entry.is_dir():
                        continue
                    try:
                        stamp = (entry / "session.json").stat().st_mtime if (entry / "session.json").exists() else entry.stat().st_mtime
                        if stamp < cutoff:
                            shutil.rmtree(entry, ignore_errors=True)
                            removed += 1
                    except OSError:
                        continue
            video_cutoff = current - VIDEO_TEMP_TTL_SECONDS
            if self.tmp_dir.is_dir():
                for entry in list(self.tmp_dir.iterdir()):
                    if not entry.is_file() or not entry.name.startswith("video-"):
                        continue
                    try:
                        if entry.stat().st_mtime < video_cutoff:
                            entry.unlink()
                            removed += 1
                    except OSError:
                        continue
        return removed
