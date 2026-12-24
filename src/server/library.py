"""资产库服务：分类、不可变资产、上传校验与缩略图。"""
from __future__ import annotations

import copy
from typing import Any

from .config import MAX_IMAGE_BYTES
from .errors import AppError
from .store import JsonStore, new_id, utc_now, validate_image_bytes

LIBRARY_FILE = "library.json"
DEFAULT_CATEGORIES = ["模特资产", "背景/场景", "风格参考"]
MAX_CATEGORY_LENGTH = 20
MAX_ASSET_NAME_LENGTH = 40


def _default_document() -> dict:
    return {"version": 1, "categories": list(DEFAULT_CATEGORIES), "assets": []}


def validate_library_document(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise AppError("INVALID_LIBRARY", "资产库文件结构无效", 400)
    categories = data.get("categories")
    if not isinstance(categories, list) or any(
        not isinstance(c, str) or not c.strip() or len(c) > MAX_CATEGORY_LENGTH for c in categories
    ):
        raise AppError("INVALID_LIBRARY", "资产库分类无效", 400)
    if len(set(categories)) != len(categories):
        raise AppError("INVALID_LIBRARY", "资产库分类重复", 400)
    assets = data.get("assets")
    if not isinstance(assets, list):
        raise AppError("INVALID_LIBRARY", "资产库条目无效", 400)
    seen = set()
    for asset in assets:
        if not isinstance(asset, dict):
            raise AppError("INVALID_LIBRARY", "资产条目无效", 400)
        asset_id = asset.get("id")
        if not isinstance(asset_id, str) or not asset_id or asset_id in seen:
            raise AppError("INVALID_LIBRARY", "资产 ID 无效或重复", 400)
        seen.add(asset_id)
        if not isinstance(asset.get("name"), str) or not asset["name"].strip():
            raise AppError("INVALID_LIBRARY", "资产名称无效", 400)
        if asset.get("category") not in categories:
            raise AppError("INVALID_LIBRARY", "资产分类不存在", 400)
        for field in ("file", "thumb"):
            if not isinstance(asset.get(field), str) or not asset[field]:
                raise AppError("INVALID_LIBRARY", "资产文件路径无效", 400)


def _clean_name(value: Any, label: str, max_length: int) -> str:
    if not isinstance(value, str) or not value.strip():
        raise AppError("INVALID_ARGUMENT", f"{label}不能为空", 400)
    name = value.strip()
    if len(name) > max_length:
        raise AppError("INVALID_ARGUMENT", f"{label}不能超过 {max_length} 字", 400)
    return name


class LibraryService:
    def __init__(self, store: JsonStore):
        self.store = store

    def _load(self) -> dict:
        document = self.store.read_document(LIBRARY_FILE, _default_document, validate_library_document)
        if not (self.store.json_dir / LIBRARY_FILE).exists():
            self.store.write_document(LIBRARY_FILE, document, validate_library_document)
        return document

    def _save(self, document: dict) -> dict:
        self.store.write_document(LIBRARY_FILE, document, validate_library_document)
        return document

    def list_categories(self) -> list[str]:
        return list(self._load()["categories"])

    def list_assets(self) -> list[dict]:
        return copy.deepcopy(self._load()["assets"])

    def get_asset(self, asset_id: str) -> dict:
        for asset in self._load()["assets"]:
            if asset["id"] == asset_id:
                return copy.deepcopy(asset)
        raise AppError("ASSET_NOT_FOUND", "资产不存在", 404)

    # ---------- 分类 ----------
    def create_category(self, name: Any) -> list[str]:
        cleaned = _clean_name(name, "分类名称", MAX_CATEGORY_LENGTH)
        document = self._load()
        if cleaned in document["categories"]:
            raise AppError("CATEGORY_EXISTS", "已存在同名分类", 409)
        document["categories"].append(cleaned)
        self._save(document)
        return list(document["categories"])

    def rename_category(self, old_name: str, new_name: Any) -> list[str]:
        cleaned = _clean_name(new_name, "分类名称", MAX_CATEGORY_LENGTH)
        document = self._load()
        if old_name not in document["categories"]:
            raise AppError("CATEGORY_NOT_FOUND", "分类不存在", 404)
        if cleaned != old_name and cleaned in document["categories"]:
            raise AppError("CATEGORY_EXISTS", "已存在同名分类", 409)
        document["categories"] = [cleaned if c == old_name else c for c in document["categories"]]
        for asset in document["assets"]:
            if asset["category"] == old_name:
                asset["category"] = cleaned
        self._save(document)
        return list(document["categories"])

    def delete_category(self, name: str) -> list[str]:
        document = self._load()
        if name not in document["categories"]:
            raise AppError("CATEGORY_NOT_FOUND", "分类不存在", 404)
        if len(document["categories"]) <= 1:
            raise AppError("CATEGORY_MIN_ONE", "至少保留 1 个分类，不能删除最后一个分类", 409)
        if any(asset["category"] == name for asset in document["assets"]):
            raise AppError("CATEGORY_IN_USE", "该分类下还有资产，请先移动或删除", 409)
        document["categories"] = [c for c in document["categories"] if c != name]
        self._save(document)
        return list(document["categories"])

    # ---------- 资产 ----------
    def upload_asset(self, *, filename: str, name: Any, category: str, data: bytes) -> dict:
        if not isinstance(data, (bytes, bytearray)) or not data:
            raise AppError("INVALID_IMAGE", "请选择有效的图片文件", 400)
        if len(data) > MAX_IMAGE_BYTES:
            raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
        meta = validate_image_bytes(bytes(data))
        document = self._load()
        if category not in document["categories"]:
            raise AppError("CATEGORY_NOT_FOUND", "资产分类不存在", 400)
        default_name = (filename or "未命名素材").rsplit(".", 1)[0].strip() or "未命名素材"
        cleaned_name = _clean_name(name if name is not None and str(name).strip() else default_name, "资产名称", MAX_ASSET_NAME_LENGTH)
        asset_id = new_id("a")
        image_meta = self.store.save_image(asset_id, bytes(data))
        asset = {
            "id": asset_id,
            "name": cleaned_name,
            "category": category,
            **image_meta,
            "createdAt": utc_now(),
            "updatedAt": utc_now(),
        }
        document["assets"].insert(0, asset)
        try:
            self._save(document)
        except Exception:
            self.store.trash_image([asset["file"], asset["thumb"]])
            raise
        return copy.deepcopy(asset)

    def update_asset(self, asset_id: str, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise AppError("INVALID_ARGUMENT", "资产请求无效", 400)
        document = self._load()
        for index, asset in enumerate(document["assets"]):
            if asset["id"] != asset_id:
                continue
            updated = copy.deepcopy(asset)
            if "name" in payload:
                updated["name"] = _clean_name(payload["name"], "资产名称", MAX_ASSET_NAME_LENGTH)
            if "category" in payload:
                category = payload["category"]
                if category not in document["categories"]:
                    raise AppError("CATEGORY_NOT_FOUND", "资产分类不存在", 400)
                updated["category"] = category
            updated["updatedAt"] = utc_now()
            document["assets"][index] = updated
            self._save(document)
            return copy.deepcopy(updated)
        raise AppError("ASSET_NOT_FOUND", "资产不存在", 404)

    def delete_asset(self, asset_id: str) -> dict:
        document = self._load()
        target = next((a for a in document["assets"] if a["id"] == asset_id), None)
        if target is None:
            raise AppError("ASSET_NOT_FOUND", "资产不存在", 404)
        document["assets"] = [a for a in document["assets"] if a["id"] != asset_id]
        self._save(document)
        self.store.trash_image([target.get("file", ""), target.get("thumb", "")])
        return {"deleted": asset_id}

    def image_response_info(self, asset_id: str, thumb: bool) -> tuple[object, str]:
        asset = self.get_asset(asset_id)
        relative = asset["thumb"] if thumb else asset["file"]
        path = self.store.image_path(relative)
        if not path.is_file():
            raise AppError("ASSET_FILE_MISSING", "资产文件不存在", 404)
        media_type = "image/jpeg" if thumb or asset.get("mediaType") == "image/jpeg" else asset.get("mediaType", "application/octet-stream")
        return path, media_type
