"""商家端模特图预设：内置模特人设与场景、Prompt 组装、姿势轮询与素材读取。"""
from __future__ import annotations

import hashlib
import random
import re
import threading
from pathlib import Path
from typing import Any

from .config import MODEL_OUTPUT_SIZE
from .errors import AppError

MODEL_PRESETS_DIR = Path(__file__).resolve().parent / "assets" / "model-presets"
POSE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

MODEL_OPTIONS: tuple[dict[str, str], ...] = (
    {
        "id": "m-french",
        "name": "法式温柔",
        "promptHint": "25–30 岁法式温柔气质女模特，自然微卷低盘发，体态修长匀称，神态柔和亲切，自然上镜的商业 Lookbook 姿态，干净淡妆，真实肤质与五官，真实商业服装摄影质感。",
    },
    {
        "id": "m-minimal",
        "name": "极简高冷",
        "promptHint": "25 岁左右极简高冷气质女模特，中分长直发，身形高挑匀称，神态冷静克制，自然上镜的商业 Lookbook 姿态，干净淡妆，真实肤质与五官，极简商业摄影质感。",
    },
)

SCENES: tuple[dict[str, str], ...] = (
    {
        "id": "studio",
        "name": "纯色棚拍",
        "prompt": "纯色无缝棚拍背景（浅灰或米白），柔和均匀棚拍布光，人物与服装清晰，无道具无杂物，商业服装摄影质感。",
    },
    {
        "id": "interior",
        "name": "极简室内",
        "prompt": "极简现代室内空间，浅色墙面与简洁家具，柔和自然窗光，背景干净不抢主体，生活方式商业摄影质感。",
    },
    {
        "id": "street",
        "name": "自然街拍",
        "prompt": "自然户外街拍环境，城市街道与建筑外立面柔和虚化背景，自然日光，真实街拍氛围，背景简洁突出人物与服装。",
    },
)

DEFAULT_MODEL_ID = MODEL_OPTIONS[0]["id"]
DEFAULT_SCENE_ID = SCENES[0]["id"]

_MODEL_BY_ID = {item["id"]: item for item in MODEL_OPTIONS}
_SCENE_BY_ID = {item["id"]: item for item in SCENES}


def file_version(path: Path) -> str:
    """预设图片内容哈希（短版），用于手机端缩略图 URL 防缓存。"""
    return hashlib.sha256(path.read_bytes()).hexdigest()[:16]


def model_image_version(model_id: Any) -> str:
    return file_version(model_cover_path(model_id))


def list_model_options() -> dict[str, Any]:
    """公开给商家端的选项：只含展示字段，不含 Prompt/渠道/密钥。"""
    return {
        "models": [
            {
                "id": item["id"],
                "name": item["name"],
                "imageVersion": model_image_version(item["id"]),
            }
            for item in MODEL_OPTIONS
        ],
        "scenes": [{"id": item["id"], "name": item["name"]} for item in SCENES],
        "defaultModelId": DEFAULT_MODEL_ID,
        "defaultSceneId": DEFAULT_SCENE_ID,
        "size": MODEL_OUTPUT_SIZE,
    }


def resolve_model_option(model_id: Any) -> dict[str, str]:
    key = model_id.strip() if isinstance(model_id, str) else ""
    if not key:
        key = DEFAULT_MODEL_ID
    option = _MODEL_BY_ID.get(key)
    if option is None:
        raise AppError("INVALID_MODEL_OPTION", "请选择有效的模特。", 400)
    return dict(option)


def resolve_scene(scene_id: Any) -> dict[str, str]:
    key = scene_id.strip() if isinstance(scene_id, str) else ""
    if not key:
        key = DEFAULT_SCENE_ID
    scene = _SCENE_BY_ID.get(key)
    if scene is None:
        raise AppError("INVALID_SCENE", "请选择有效的场景。", 400)
    return dict(scene)


def model_preset_dir(model_id: Any) -> Path:
    option = resolve_model_option(model_id)
    return MODEL_PRESETS_DIR / option["id"]


def model_cover_path(model_id: Any) -> Path:
    path = model_preset_dir(model_id) / "cover.jpg"
    if not path.is_file():
        raise AppError("MODEL_IMAGE_MISSING", "预设模特封面图片不存在", 500)
    return path


def model_image_path(model_id: Any) -> Path:
    """兼容旧调用名称：返回模特卡片封面图。"""
    return model_cover_path(model_id)


def model_pose_ids(model_id: Any) -> list[str]:
    option = resolve_model_option(model_id)
    directory = model_preset_dir(option["id"]) / "poses"
    if not directory.is_dir():
        raise AppError("MODEL_IMAGE_MISSING", "预设模特姿势图片不存在", 500)
    ids = sorted(
        path.stem
        for path in directory.iterdir()
        if path.is_file() and path.suffix.lower() in (".jpg", ".jpeg") and POSE_ID_RE.match(path.stem)
    )
    if not ids:
        raise AppError("MODEL_IMAGE_MISSING", "预设模特姿势图片不存在", 500)
    return ids


def model_pose_path(model_id: Any, pose_id: Any) -> Path:
    option = resolve_model_option(model_id)
    key = pose_id.strip() if isinstance(pose_id, str) else ""
    if not key or not POSE_ID_RE.match(key):
        raise AppError("MODEL_IMAGE_MISSING", "预设模特姿势图片不存在", 500)
    directory = model_preset_dir(option["id"]) / "poses"
    for path in sorted(directory.glob(f"{key}.*")):
        if path.is_file() and path.suffix.lower() in (".jpg", ".jpeg"):
            return path
    raise AppError("MODEL_IMAGE_MISSING", "预设模特姿势图片不存在", 500)


def validate_exclude_pose_id(value: Any) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise AppError("INVALID_ARGUMENT", "excludePoseId 无效", 400)
    cleaned = value.strip()
    if not cleaned:
        return ""
    if not POSE_ID_RE.match(cleaned):
        raise AppError("INVALID_ARGUMENT", "excludePoseId 无效", 400)
    return cleaned


class PoseSelector:
    """按模特洗牌轮询姿势：每轮随机顺序、防连续重复，并支持 excludePoseId。"""

    def __init__(self, random_source: Any = None):
        self._lock = threading.Lock()
        self._states: dict[str, dict[str, Any]] = {}
        self._rng = random_source or random

    def _shuffle(self, ids: list[str]) -> list[str]:
        shuffled = list(ids)
        self._rng.shuffle(shuffled)
        return shuffled

    def pick(self, model_id: Any, exclude_pose_id: Any = None) -> str:
        option = resolve_model_option(model_id)
        mid = option["id"]
        exclude = validate_exclude_pose_id(exclude_pose_id)
        ids = model_pose_ids(mid)
        with self._lock:
            state = self._states.get(mid)
            if state is None:
                state = {"deck": [], "last": None}
                self._states[mid] = state
            valid = set(ids)
            deck = [item for item in state["deck"] if item in valid]
            last = state["last"] if state["last"] in valid else None
            chosen: str | None = None
            for _attempt in range(2):
                for index, candidate in enumerate(deck):
                    if candidate == last or candidate == exclude:
                        continue
                    chosen = deck.pop(index)
                    break
                if chosen is not None:
                    break
                deck = self._shuffle(ids)
                if len(deck) > 1 and deck[0] == last:
                    swap_index = 1 if len(deck) == 2 else self._rng.randrange(1, len(deck))
                    deck[0], deck[swap_index] = deck[swap_index], deck[0]
            if chosen is None:
                if len(ids) == 1:
                    chosen = ids[0]
                    if chosen in deck:
                        deck.remove(chosen)
                else:
                    fallback = [item for item in ids if item != last and item != exclude]
                    if not fallback:
                        fallback = [item for item in ids if item != last] or list(ids)
                    chosen = fallback[0]
                    if chosen in deck:
                        deck.remove(chosen)
            state["deck"] = deck
            state["last"] = chosen
            return chosen


def build_model_prompt(base_prompt: str, model: dict[str, str], scene: dict[str, str], garment_count: int) -> str:
    """组合服装预设、模特人设、场景与多图顺序说明；服装参考图在前，模特姿势参考图固定最后。"""
    base = str(base_prompt or "").strip()
    count = max(1, int(garment_count))
    instruction = (
        f"参考图顺序：前 {count} 张为服装参考图，最后 1 张为模特人设图。"
        "服装参考图中的主款必须严格还原颜色、版型、领口与面料细节，不要改款或混搭参考图中的其他单品。"
        "第一张服装参考图可能是平铺平拍图，请把主款自然呈现为合身上身效果，保持领口、门襟、扣子、图案、颜色与面料纹理一致，"
        "不要虚构平拍图中不存在的装饰或设计，成片中不要保留平拍桌面、衣架或摆拍痕迹。"
        "保留最后一张参考图的人脸、发型、气质与姿态动作，不要照搬人设图中的原始服装。"
        "根据主款自动协调搭配："
        "若服装参考图为上衣或外套，自然替换上装，下半身保持或搭配风格协调、简约不抢主款风头的基础款高腰裤或半裙；"
        "若服装参考图为裤装或半裙，自然替换下装并搭配简约纯色基础款上衣；"
        "若服装参考图为连衣裙或套装，整体自然上身并呈现完整协调的商业穿搭。"
        "输出 3:4 竖版单张图片，构图保持上半身或七分身自然比例，人物自然松弛，服装清晰，无文字无水印。"
    )
    parts = [part for part in (base, model.get("promptHint", ""), scene.get("prompt", ""), instruction) if part]
    return "\n".join(parts)
