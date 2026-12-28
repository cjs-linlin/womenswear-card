"""商家端模特图预设：内置模特人设与场景、Prompt 组装与素材读取。"""
from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from .config import MODEL_OUTPUT_SIZE
from .errors import AppError

MODEL_PRESETS_DIR = Path(__file__).resolve().parent / "assets" / "model-presets"

MODEL_OPTIONS: tuple[dict[str, str], ...] = (
    {
        "id": "m-french",
        "name": "法式温柔",
        "imageFile": "french.jpg",
        "promptHint": "25–30 岁法式温柔气质女模特，自然微卷低盘发，体态修长匀称，神态柔和亲切，自然松弛的商业 Lookbook 站姿，干净淡妆，真实肤质与五官，真实商业服装摄影质感。",
    },
    {
        "id": "m-minimal",
        "name": "极简高冷",
        "imageFile": "minimal.jpg",
        "promptHint": "25 岁左右极简高冷气质女模特，中分长直发，身形高挑匀称，神态冷静克制，自然松弛的商业 Lookbook 站姿，干净淡妆，真实肤质与五官，极简商业摄影质感。",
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
    return file_version(model_image_path(model_id))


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
        "服装参考图中的主款必须严格还原颜色、版型、领口与面料细节，不要改款或混搭参考图中的其他单品。"
        "第一张服装参考图可能是平铺平拍图，请把主款自然呈现为合身上身效果，保持领口、门襟、扣子、图案、颜色与面料纹理一致，"
        "不要虚构平拍图中不存在的装饰或设计，成片中不要保留平拍桌面、衣架或摆拍痕迹。"
        "保留最后一张模特底图的人脸特征、发型、气质与自然松弛的商业 Lookbook 站姿，不要照搬人设图中的原始服装。"
        "根据主款自动协调搭配："
        "若服装参考图为上衣或外套，自然替换上装，下半身保持或搭配风格协调、简约不抢主款风头的基础款高腰裤或半裙；"
        "若服装参考图为裤装或半裙，自然替换下装并搭配简约纯色基础款上衣；"
        "若服装参考图为连衣裙或套装，整体自然上身并呈现完整协调的商业穿搭。"
        "输出 3:4 竖版单张图片，构图保持上半身或七分身自然比例，人物自然松弛，服装清晰，无文字无水印。"
    )
    parts = [part for part in (base, model.get("promptHint", ""), scene.get("prompt", ""), instruction) if part]
    return "\n".join(parts)
