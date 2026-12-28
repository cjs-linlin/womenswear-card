"""卡片端可用图片变体：最长边不超过 1600px、体积不超过 300 KiB 的 JPEG。

card-serve 的手机端媒体上传策略要求图片 ≤300 KiB 且最长边 ≤1600px；
Studio 生成的原始 PNG 往往超过该限制，因此内部接口按需生成并缓存 card 变体。
"""
from __future__ import annotations

import io

from PIL import Image

from .config import CARD_IMAGE_MAX_BYTES, CARD_IMAGE_MAX_EDGE
from .errors import AppError


def _flatten_to_rgb(image: Image.Image) -> Image.Image:
    if image.mode == "RGB":
        return image.copy()
    if image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info):
        rgba = image.convert("RGBA")
        background = Image.new("RGB", rgba.size, (255, 255, 255))
        background.paste(rgba, mask=rgba.getchannel("A"))
        return background
    return image.convert("RGB")


def make_card_jpeg(
    source: bytes | Image.Image,
    *,
    max_edge: int = CARD_IMAGE_MAX_EDGE,
    max_bytes: int = CARD_IMAGE_MAX_BYTES,
) -> bytes:
    """转成最长边 <= max_edge 且体积 <= max_bytes 的 JPEG（适应高细节图逐级压缩）。"""
    if isinstance(source, Image.Image):
        image = source
    else:
        if not source:
            raise AppError("INVALID_IMAGE", "图片不能为空", 400)
        try:
            with Image.open(io.BytesIO(bytes(source))) as opened:
                opened.load()
                image = opened.copy()
        except Exception:
            raise AppError("INVALID_IMAGE", "不是有效的图片文件", 400)
    base = _flatten_to_rgb(image)
    edge = max(64, int(max_edge))
    while edge >= 256:
        resized = base.copy()
        resized.thumbnail((edge, edge), Image.LANCZOS)
        for quality in (84, 80, 76, 72, 68, 64, 60, 56, 52, 48, 44, 40, 36, 32):
            buffer = io.BytesIO()
            resized.save(buffer, format="JPEG", quality=quality, optimize=True)
            data = buffer.getvalue()
            if len(data) <= max_bytes:
                return data
        edge = int(edge * 0.85)
    # 极端噪点图：返回最后一次编码结果前再做一次兜底校验，避免静默超限。
    resized = base.copy()
    resized.thumbnail((256, 256), Image.LANCZOS)
    buffer = io.BytesIO()
    resized.save(buffer, format="JPEG", quality=28, optimize=True)
    data = buffer.getvalue()
    if len(data) > max_bytes:
        raise AppError("IMAGE_TOO_LARGE", "图片无法压缩到卡片大小限制内", 413)
    return data
