"""商家端模特图预设：内置模特人设与场景、Prompt 组装与素材读取。"""
from __future__ import annotations

from pathlib import Path
from typing import Any

from .config import MODEL_OUTPUT_SIZE
from .errors import AppError

MODEL_PRESETS_DIR = Path(__file__).resolve().parent / "assets" / "model-presets"

MODEL_OPTIONS: tuple[dict[str, str], ...] = (
    {
        "id": "m-commute",
        "name": "通勤简约",
        "imageFile": "commute.jpg",
        "promptHint": "25–30 岁自然气质女模特，利落低马尾或齐肩短发，身形匀称，神态自信放松，站姿自然，干净淡妆，真实肤质与五官。",
    },
    {
        "id": "m-french",
        "name": "法式知性",
        "imageFile": "french.jpg",
        "promptHint": "30 岁左右法式知性女模特，自然微卷长发，体态修长，神态松弛优雅，轻微侧身站姿，自然淡妆，真实商业摄影质感。",
    },
    {
        "id": "m-sweet",
        "name": "清新甜美",
        "imageFile": "sweet.jpg",
        "promptHint": "20–25 岁清新甜美风女模特，柔顺长发，身形纤细匀称，微笑自然有亲和力，站姿轻盈端正，干净淡妆。",
    },
    {
        "id": "m-casual",
        "name": "休闲街头",
        "imageFile": "casual.jpg",
        "promptHint": "25 岁左右休闲街头风女模特，随性中短发，身形匀称，松弛自信，自然站姿，真实生活感淡妆。",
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


def list_model_options() -> dict[str, Any]:
    """公开给商家端的选项：只含展示字段，不含 Prompt/渠道/密钥。"""
    return {
        "models": [{"id": item["id"], "name": item["name"]} for item in MODEL_OPTIONS],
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


def model_image_path(model_id: Any) -> Path:
    option = resolve_model_option(model_id)
    path = MODEL_PRESETS_DIR / option["imageFile"]
    if not path.is_file():
        raise AppError("MODEL_IMAGE_MISSING", "预设模特图片不存在", 500)
    return path


def build_model_prompt(base_prompt: str, model: dict[str, str], scene: dict[str, str], garment_count: int) -> str:
    """组合服装预设、模特人设、场景与多图顺序说明；服装参考图在前，模特人设图固定最后。"""
    base = str(base_prompt or "").strip()
    count = max(1, int(garment_count))
    instruction = (
        f"参考图顺序：前 {count} 张为服装参考图，最后 1 张为模特人设图。"
        "请让模特穿上服装参考图中的服装，保持服装的颜色、版型、材质与细节一致；"
        "只参考模特人设图的人脸、发型、身材、气质与站姿，不要照搬人设图中的原始服装。"
        f"输出 3:4 竖版单张图片，全身或七分身构图，人物完整，服装清晰，无文字无水印。"
    )
    parts = [part for part in (base, model.get("promptHint", ""), scene.get("prompt", ""), instruction) if part]
    return "\n".join(parts)
