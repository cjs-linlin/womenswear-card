"""历史图池与会话：history.json 持久化、导入原图、手动删除、参考图快照。"""
from __future__ import annotations

import copy
from typing import Any

from .config import MAX_IMAGE_BYTES
from .errors import AppError
from .library import LibraryService
from .store import JsonStore, is_valid_id, new_id, utc_now, validate_image_bytes

HISTORY_FILE = "history.json"
MAX_LABEL_LENGTH = 200
MAX_SOURCE_LENGTH = 20
REF_KIND_PREFIX = {"asset": "a-", "history": "h-", "local": "r-"}


def _default_document() -> dict:
    session = {"id": new_id("s"), "name": "会话 1", "createdAt": utc_now()}
    return {"version": 1, "sessions": [session], "currentSessionId": session["id"], "items": []}


def validate_history_document(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise AppError("INVALID_HISTORY", "历史文件结构无效", 400)
    sessions = data.get("sessions")
    if not isinstance(sessions, list) or not sessions:
        raise AppError("INVALID_HISTORY", "会话列表无效", 400)
    session_ids = set()
    for session in sessions:
        if not isinstance(session, dict) or not isinstance(session.get("id"), str) or not session["id"]:
            raise AppError("INVALID_HISTORY", "会话条目无效", 400)
        if session["id"] in session_ids:
            raise AppError("INVALID_HISTORY", "会话 ID 重复", 400)
        session_ids.add(session["id"])
        if not isinstance(session.get("name"), str) or not session["name"].strip():
            raise AppError("INVALID_HISTORY", "会话名称无效", 400)
    if data.get("currentSessionId") not in session_ids:
        raise AppError("INVALID_HISTORY", "当前会话无效", 400)
    items = data.get("items")
    if not isinstance(items, list):
        raise AppError("INVALID_HISTORY", "历史条目无效", 400)
    seen = set()
    for item in items:
        if not isinstance(item, dict):
            raise AppError("INVALID_HISTORY", "历史条目无效", 400)
        item_id = item.get("id")
        if not isinstance(item_id, str) or not item_id.startswith("h-") or item_id in seen:
            raise AppError("INVALID_HISTORY", "历史 ID 无效或重复", 400)
        seen.add(item_id)
        if item.get("sessionId") not in session_ids:
            raise AppError("INVALID_HISTORY", "历史条目所属会话不存在", 400)
        if item.get("kind") not in ("generated", "imported"):
            raise AppError("INVALID_HISTORY", "历史条目类型无效", 400)
        for field in ("presetName", "prompt", "size", "file", "thumb", "createdAt"):
            if not isinstance(item.get(field), str):
                raise AppError("INVALID_HISTORY", "历史条目字段无效", 400)
        for field in ("width", "height"):
            if not isinstance(item.get(field), int):
                raise AppError("INVALID_HISTORY", "历史条目尺寸无效", 400)
        refs = item.get("refs")
        if not isinstance(refs, list):
            raise AppError("INVALID_HISTORY", "历史参考图记录无效", 400)
        for ref in refs:
            if not isinstance(ref, dict) or ref.get("kind") not in REF_KIND_PREFIX:
                raise AppError("INVALID_HISTORY", "历史参考图条目无效", 400)
            if not isinstance(ref.get("sourceId"), str) or not isinstance(ref.get("label"), str):
                raise AppError("INVALID_HISTORY", "历史参考图条目无效", 400)
            snapshot = ref.get("snapshot")
            if snapshot is not None and not isinstance(snapshot, str):
                raise AppError("INVALID_HISTORY", "历史参考图快照无效", 400)


class HistoryService:
    def __init__(self, store: JsonStore, library: LibraryService, base_path: str = ""):
        self.store = store
        self.library = library
        self.base_path = base_path.rstrip("/")

    def _load(self) -> dict:
        document = self.store.read_document(HISTORY_FILE, _default_document, validate_history_document)
        if not (self.store.json_dir / HISTORY_FILE).exists():
            self.store.write_document(HISTORY_FILE, document, validate_history_document)
        return document

    def _save(self, document: dict) -> dict:
        self.store.write_document(HISTORY_FILE, document, validate_history_document)
        return document

    # ---------- 查询 ----------
    def _decorate_ref(self, item_id: str, index: int, ref: dict, asset_ids: set[str], history_ids: set[str]) -> dict:
        decorated = copy.deepcopy(ref)
        kind = ref.get("kind")
        source_id = ref.get("sourceId", "")
        missing = False
        if kind == "asset":
            missing = source_id not in asset_ids
        elif kind == "history":
            missing = source_id not in history_ids
        elif kind == "local":
            missing = not self._local_ref_exists(source_id)
        decorated["missing"] = bool(missing)
        snapshot = ref.get("snapshot")
        decorated["snapshotUrl"] = (
            f"{self.base_path}/api/history-refs/{item_id}/{index}" if snapshot else ""
        )
        return decorated

    def _local_ref_exists(self, ref_id: str) -> bool:
        if not is_valid_id(ref_id):
            return False
        originals = self.store.originals_dir
        return any(originals.glob(ref_id + ".*"))

    def _decorate_item(self, item: dict, asset_ids: set[str], history_ids: set[str]) -> dict:
        decorated = copy.deepcopy(item)
        refs = item.get("refs") or []
        decorated["refs"] = [
            self._decorate_ref(item["id"], index, ref, asset_ids, history_ids) for index, ref in enumerate(refs)
        ]
        return decorated

    def _decorate_all(self, document: dict) -> list[dict]:
        asset_ids = {a["id"] for a in self.library.list_assets()}
        history_ids = {item["id"] for item in document["items"]}
        return [self._decorate_item(item, asset_ids, history_ids) for item in document["items"]]

    def snapshot_state(self) -> dict:
        document = self._load()
        return {
            "sessions": copy.deepcopy(document["sessions"]),
            "currentSessionId": document["currentSessionId"],
            "history": self._decorate_all(document),
        }

    def list_items(self) -> list[dict]:
        return self._decorate_all(self._load())

    def get_item(self, item_id: str) -> dict:
        document = self._load()
        for item in document["items"]:
            if item["id"] == item_id:
                asset_ids = {a["id"] for a in self.library.list_assets()}
                history_ids = {entry["id"] for entry in document["items"]}
                return self._decorate_item(item, asset_ids, history_ids)
        raise AppError("HISTORY_NOT_FOUND", "历史记录不存在", 404)

    # ---------- 会话 ----------
    def create_session(self) -> dict:
        # 读-改-写整段持有存储串行锁（RLock），避免与并发生成的历史追加交错
        with self.store.lock:
            document = self._load()
            existing_names = {s["name"] for s in document["sessions"]}
            number = len(document["sessions"]) + 1
            while f"会话 {number}" in existing_names:
                number += 1
            session = {"id": new_id("s"), "name": f"会话 {number}", "createdAt": utc_now()}
            document["sessions"].append(session)
            document["currentSessionId"] = session["id"]
            self._save(document)
            return copy.deepcopy(session)

    # ---------- 写入与删除 ----------
    def append_item(self, item: dict, session_id: str | None = None) -> dict:
        """并发生成可同时落盘：读-改-写整段在 store.lock 内串行，防止并发追加丢条目。"""
        with self.store.lock:
            document = self._load()
            session_ids = {s["id"] for s in document["sessions"]}
            if session_id is None:
                session_id = document["currentSessionId"]
            if session_id not in session_ids:
                session_id = document["currentSessionId"]
            stored = copy.deepcopy(item)
            stored["sessionId"] = session_id
            document["items"].insert(0, stored)
            self._save(document)
            asset_ids = {a["id"] for a in self.library.list_assets()}
            history_ids = {entry["id"] for entry in document["items"]}
            return self._decorate_item(stored, asset_ids, history_ids)

    def create_imported(self, data: bytes) -> dict:
        if not isinstance(data, (bytes, bytearray)) or not data:
            raise AppError("INVALID_IMAGE", "请选择有效的图片文件", 400)
        if len(data) > MAX_IMAGE_BYTES:
            raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
        raw = bytes(data)
        meta = validate_image_bytes(raw)
        item_id = new_id("h")
        image_meta = self.store.save_image(item_id, raw)
        item = {
            "id": item_id,
            "sessionId": "",
            "kind": "imported",
            "presetId": None,
            "presetName": "导入原图",
            "presetDeleted": False,
            "prompt": "",
            "size": f"{meta['width']} × {meta['height']}",
            "channelId": "",
            "channelName": "—",
            "model": "—",
            "explicitChannelOverride": "",
            "explicitModelOverride": "",
            "refs": [],
            **image_meta,
            "createdAt": utc_now(),
        }
        try:
            return self.append_item(item)
        except Exception:
            self.store.trash_image([image_meta["file"], image_meta["thumb"]])
            raise

    def delete_item(self, item_id: str) -> dict:
        with self.store.lock:
            document = self._load()
            target = next((item for item in document["items"] if item["id"] == item_id), None)
            if target is None:
                raise AppError("HISTORY_NOT_FOUND", "历史记录不存在", 404)
            document["items"] = [item for item in document["items"] if item["id"] != item_id]
            self._save(document)
        self.store.trash_image([target.get("file", ""), target.get("thumb", "")])
        self.store.remove_refs_dir(item_id)
        return {"deleted": item_id}

    # ---------- 文件响应 ----------
    def original_response_info(self, item_id: str) -> tuple[object, str]:
        """历史成片原图路径（供 AI 识图与内部只读接口使用）。"""
        document = self._load()
        target = next((item for item in document["items"] if item["id"] == item_id), None)
        if target is None:
            raise AppError("HISTORY_NOT_FOUND", "历史记录不存在", 404)
        path = self.store.image_path(target["file"])
        if not path.is_file():
            raise AppError("HISTORY_FILE_MISSING", "历史图片文件不存在", 404)
        media_type = target.get("mediaType") or "image/png"
        return path, media_type

    def image_response_info(self, item_id: str, thumb: bool) -> tuple[object, str]:
        document = self._load()
        target = next((item for item in document["items"] if item["id"] == item_id), None)
        if target is None:
            raise AppError("HISTORY_NOT_FOUND", "历史记录不存在", 404)
        relative = target["thumb"] if thumb else target["file"]
        path = self.store.image_path(relative)
        if not path.is_file():
            raise AppError("HISTORY_FILE_MISSING", "历史图片文件不存在", 404)
        media_type = "image/jpeg" if thumb else target.get("mediaType") or "image/png"
        return path, media_type

    def ref_response_info(self, history_id: str, index: int) -> tuple[object, str]:
        document = self._load()
        target = next((item for item in document["items"] if item["id"] == history_id), None)
        if target is None:
            raise AppError("HISTORY_NOT_FOUND", "历史记录不存在", 404)
        refs = target.get("refs") or []
        if index < 0 or index >= len(refs):
            raise AppError("HISTORY_REF_NOT_FOUND", "参考图快照不存在", 404)
        snapshot = refs[index].get("snapshot")
        if not snapshot:
            raise AppError("HISTORY_REF_NOT_FOUND", "参考图快照不存在", 404)
        path = self.store.image_path(snapshot)
        if not path.is_file():
            raise AppError("HISTORY_REF_NOT_FOUND", "参考图快照不存在", 404)
        return path, "image/jpeg"
