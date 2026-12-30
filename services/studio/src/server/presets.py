"""预设服务：内置 5 个默认预设，支持自定义增删改与自定义尺寸透传字段。"""
from __future__ import annotations

import copy
from typing import Any

from .config import CHANNEL_IDS, MAX_CUSTOM_SIZE_LENGTH
from .errors import AppError
from .store import JsonStore, new_id, utc_now

PRESETS_FILE = "presets.json"
MAX_PROMPT_LENGTH = 20000
MAX_NAME_LENGTH = 30


def default_presets() -> list[dict]:
    now = utc_now()
    base = {"channelOverride": "", "modelOverride": "", "createdAt": now, "updatedAt": now}
    return [
        {
            "id": "p-flat",
            "name": "平拍图",
            "size": "4:3",
            "prompt": "电商产品平拍图，产品居中摆放在干净的浅灰/白色背景上，柔和均匀的棚拍光，真实材质与细节清晰，正面微俯拍，画面留白，无文字无水印。",
            **base,
        },
        {
            "id": "p-detail",
            "name": "细节近景拼图",
            "size": "4:3",
            "prompt": "产品细节近景拼图，4 格布局展示材质纹理、做工走线、局部放大与使用细节，统一柔和光线，高清锐利，画面干净，无文字无水印。",
            **base,
            "channelOverride": "volcengine",
            "modelOverride": "doubao-seedream-4-0",
        },
        {
            "id": "p-model",
            "name": "模特上身图",
            "size": "3:4",
            "prompt": "真实模特上身展示，自然站姿，全身或七分身构图，服装贴合身形，光影自然，背景简洁不抢主体，商业摄影质感，无文字无水印。",
            **base,
        },
        {
            "id": "p-long",
            "name": "特点讲解长图",
            "size": "9:16",
            "prompt": "竖版产品特点讲解长图，从上到下依次展示核心卖点区域：主图、卖点特写、使用场景与总结，留出清晰标题与短文案位置，排版规整，商业海报质感。",
            **base,
        },
        {
            "id": "p-free",
            "name": "自由出图",
            "size": "1:1",
            "prompt": "",
            **base,
        },
    ]


def _default_document() -> dict:
    return {"version": 1, "presets": default_presets()}


def validate_presets_document(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise AppError("INVALID_PRESETS", "预设文件结构无效", 400)
    presets = data.get("presets")
    if not isinstance(presets, list):
        raise AppError("INVALID_PRESETS", "预设文件结构无效", 400)
    seen_ids = set()
    for item in presets:
        if not isinstance(item, dict):
            raise AppError("INVALID_PRESETS", "预设条目无效", 400)
        _validate_fields(item)
        preset_id = item.get("id")
        if not isinstance(preset_id, str) or not preset_id or preset_id in seen_ids:
            raise AppError("INVALID_PRESETS", "预设 ID 无效或重复", 400)
        seen_ids.add(preset_id)


def _validate_fields(item: dict) -> None:
    name = item.get("name")
    if not isinstance(name, str) or not name.strip() or len(name.strip()) > MAX_NAME_LENGTH:
        raise AppError("INVALID_PRESET_NAME", f"预设名称不能为空且不超过 {MAX_NAME_LENGTH} 字", 400)
    prompt = item.get("prompt")
    if not isinstance(prompt, str) or len(prompt) > MAX_PROMPT_LENGTH:
        raise AppError("INVALID_PRESET_PROMPT", f"提示词必须为文本且不超过 {MAX_PROMPT_LENGTH} 字符", 400)
    size = item.get("size")
    if not isinstance(size, str) or not size.strip() or len(size) > MAX_CUSTOM_SIZE_LENGTH:
        raise AppError("INVALID_PRESET_SIZE", f"尺寸不能为空且不超过 {MAX_CUSTOM_SIZE_LENGTH} 字符", 400)
    channel = item.get("channelOverride", "")
    if channel not in ("", *CHANNEL_IDS):
        raise AppError("INVALID_CHANNEL", "预设默认渠道无效", 400)
    model = item.get("modelOverride", "")
    if not isinstance(model, str) or len(model) > 256:
        raise AppError("INVALID_PRESET_MODEL", "预设默认模型无效", 400)


def _clean_payload(payload: dict, existing: dict | None = None) -> dict:
    if not isinstance(payload, dict):
        raise AppError("INVALID_ARGUMENT", "预设请求无效", 400)
    source = dict(existing or {})
    for field in ("name", "prompt", "size", "channelOverride", "modelOverride"):
        if field in payload:
            source[field] = payload[field]
    source.setdefault("name", "")
    source.setdefault("prompt", "")
    source.setdefault("size", "4:3")
    source.setdefault("channelOverride", "")
    source.setdefault("modelOverride", "")
    cleaned = {
        "name": source["name"].strip() if isinstance(source["name"], str) else source["name"],
        "prompt": source["prompt"] if isinstance(source["prompt"], str) else source["prompt"],
        "size": source["size"].strip() if isinstance(source["size"], str) else source["size"],
        "channelOverride": source["channelOverride"] if isinstance(source["channelOverride"], str) else source["channelOverride"],
        "modelOverride": source["modelOverride"].strip() if isinstance(source["modelOverride"], str) else source["modelOverride"],
    }
    _validate_fields(cleaned)
    return cleaned


class PresetService:
    def __init__(self, store: JsonStore):
        self.store = store

    def _load(self) -> dict:
        document = self.store.read_document(PRESETS_FILE, _default_document, validate_presets_document)
        # 首次使用（文件不存在）时写入种子预设，确保持久化与后续备份可用
        path = self.store.json_dir / PRESETS_FILE
        if not path.exists():
            self.store.write_document(PRESETS_FILE, document, validate_presets_document)
        return document

    def list(self) -> list[dict]:
        return copy.deepcopy(self._load()["presets"])

    def get(self, preset_id: str) -> dict:
        for item in self._load()["presets"]:
            if item["id"] == preset_id:
                return copy.deepcopy(item)
        raise AppError("PRESET_NOT_FOUND", "预设不存在", 404)

    def create(self, payload: dict) -> dict:
        document = self._load()
        cleaned = _clean_payload(payload)
        now = utc_now()
        preset = {"id": new_id("p"), **cleaned, "createdAt": now, "updatedAt": now}
        document["presets"].append(preset)
        self.store.write_document(PRESETS_FILE, document, validate_presets_document)
        return copy.deepcopy(preset)

    def update(self, preset_id: str, payload: dict) -> dict:
        document = self._load()
        for index, existing in enumerate(document["presets"]):
            if existing["id"] == preset_id:
                cleaned = _clean_payload(payload, existing)
                updated = {**existing, **cleaned, "updatedAt": utc_now()}
                document["presets"][index] = updated
                self.store.write_document(PRESETS_FILE, document, validate_presets_document)
                return copy.deepcopy(updated)
        raise AppError("PRESET_NOT_FOUND", "预设不存在", 404)

    def delete(self, preset_id: str) -> dict:
        document = self._load()
        remaining = [item for item in document["presets"] if item["id"] != preset_id]
        if len(remaining) == len(document["presets"]):
            raise AppError("PRESET_NOT_FOUND", "预设不存在", 404)
        document["presets"] = remaining
        self.store.write_document(PRESETS_FILE, document, validate_presets_document)
        return {"deleted": preset_id}
