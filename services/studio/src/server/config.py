"""运行配置：数据目录、静态目录、渠道元数据。"""
from __future__ import annotations

import os
from pathlib import Path

APP_VERSION = "0.1.0"
APP_NAME = "生图工作台"

SRC_DIR = Path(__file__).resolve().parent.parent
PROJECT_DIR = SRC_DIR.parent
STATIC_DIR = SRC_DIR / "static"

# 渠道元数据（只读自草稿箱已验证协议；本项目独立实现，不修改原项目）
CHANNEL_IDS = ["openai_compat", "volcengine", "minimax", "siliconflow"]
CHANNEL_NAMES = {
    "openai_compat": "自定义 OpenAI 兼容",
    "volcengine": "火山方舟",
    "minimax": "MiniMax",
    "siliconflow": "硅基流动",
}
CHANNEL_DEFAULTS = {
    "openai_compat": {"endpoint": "https://api.openai.com/v1", "model": "gpt-image-2"},
    "volcengine": {
        "endpoint": "https://ark.cn-beijing.volces.com/api/v3/images/generations",
        "model": "doubao-seedream-4-0-20260415",
    },
    "minimax": {"endpoint": "https://api.minimax.cn/v1/images/edits", "model": "MiniMax-H3-Image"},
    "siliconflow": {
        "endpoint": "https://api.siliconflow.cn/v1/images/generations",
        "model": "Qwen/Qwen-Image-Edit-2509",
    },
}

DEFAULT_HELPER_ENDPOINT = "https://api.openai.com/v1"
DEFAULT_VISION_ENDPOINT = ""
DEFAULT_VISION_MODEL = ""
DEFAULT_GLOBAL_CHANNEL = "openai_compat"
DEFAULT_GLOBAL_MODEL = "gpt-image-2"
DEFAULT_HELPER_CHANNEL = "openai_compat"
DEFAULT_HELPER_MODEL = "gpt-4o-mini"

# 上传与图片边界（参照草稿箱已验证上限）
MAX_IMAGE_BYTES = 30 * 1024 * 1024
MAX_IMAGE_PIXELS = 36_000_000
THUMB_MAX_SIDE = 360
THUMB_QUALITY = 85
ALLOWED_IMAGE_FORMATS = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}

DEFAULT_PRESET_SIZES = ["1:1", "4:3", "3:4", "16:9", "9:16"]
RATIO_SIZES = {
    "1:1": "2048x2048",
    "4:3": "2048x1536",
    "16:9": "2560x1440",
    "3:4": "1536x2048",
    "9:16": "1440x2560",
}
MAX_CUSTOM_SIZE_LENGTH = 64
MAX_PROMPT_LENGTH = 20000

# 生图请求边界与超时（对齐草稿箱已验证口径）
MAX_REFS = 14
MAX_INPUT_TOTAL_BYTES = 96 * 1024 * 1024
MAX_RESPONSE_JSON_BYTES = 44 * 1024 * 1024
MAX_MINIMAX_REQUEST_BYTES = 64 * 1024 * 1024
GENERATE_TIMEOUT_SECONDS = 180.0
OPENAI_COMPAT_TIMEOUT_SECONDS = 360
OPENAI_TIMEOUT_MIN_SECONDS = 60
OPENAI_TIMEOUT_MAX_SECONDS = 600
MINIMAX_TIMEOUT_SECONDS = 600.0
PROBE_TIMEOUT_SECONDS = 30.0
DOWNLOAD_TIMEOUT_SECONDS = 30.0
MAX_PROBE_BYTES = 1024 * 1024

# 视频抽帧与抽帧包
# 与 card-serve 媒体存储策略保持一致：视频上传上限 18 MiB。
MAX_VIDEO_BYTES = 18 * 1024 * 1024
VIDEO_CHUNK_BYTES = 1024 * 1024
VIDEO_EXTENSIONS = {".mp4", ".mov", ".webm"}
MIN_FRAME_COUNT = 12
MAX_FRAME_COUNT = 30
DEFAULT_FRAME_COUNT = 20
FRAME_THUMB_EDGE = 768
FRAME_THUMB_QUALITY = 78
FRAME_ORIGINAL_QUALITY = 95
FRAME_SESSION_TTL_SECONDS = 24 * 3600
VIDEO_TEMP_TTL_SECONDS = 2 * 3600
VISION_TIMEOUT_SECONDS = 120.0
MAX_FRAME_PACK_NAME_LENGTH = 60
VIDEO_EXTRACT_CONCURRENCY = 2

# 商家端内部接口（card-serve 黑盒调用）
MAX_MERCHANT_REFS = 3
MAX_MERCHANT_FRAME_REFS = 5
MODEL_OUTPUT_SIZE = "3:4"
MAX_MERCHANT_ID_LENGTH = 64
MERCHANT_JOB_TTL_SECONDS = 24 * 3600
# 卡片端可用图片变体（对齐 card-serve PG 手机媒体上传策略）
CARD_IMAGE_MAX_EDGE = 1600
CARD_IMAGE_MAX_BYTES = 300 * 1024

# 轻量并发生成池（超出的新任务排队，有空位自动执行）
DEFAULT_MAX_CONCURRENT_JOBS = 3
MIN_CONCURRENT_JOBS = 1
MAX_CONCURRENT_JOBS = 4


def default_data_dir() -> Path:
    """默认数据目录：%LOCALAPPDATA%\\ShengTuWorkbench，可用 ST_DATA_DIR 覆盖。"""
    override = os.environ.get("ST_DATA_DIR", "").strip()
    if override:
        return Path(override).expanduser().resolve()
    base = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    return (Path(base) / "ShengTuWorkbench").resolve()


def normalize_base_path(value: str | None) -> str:
    """规范化子路径前缀：空为根路径；否则以 / 开头、无末尾 /（如 /admin/studio）。"""
    raw = (value or "").strip()
    if not raw or raw == "/":
        return ""
    if "://" in raw or "?" in raw or "#" in raw or "\\" in raw:
        raise ValueError("ST_BASE_PATH 格式无效")
    segments = [segment for segment in raw.split("/") if segment]
    if not segments or any(segment in (".", "..") for segment in segments):
        raise ValueError("ST_BASE_PATH 格式无效")
    return "/" + "/".join(segments)


def env_base_path() -> str:
    return normalize_base_path(os.environ.get("ST_BASE_PATH", ""))


def env_cloud_mode() -> bool:
    return os.environ.get("ST_CLOUD_MODE", "").strip().lower() in ("1", "true", "yes", "on")


def env_internal_token() -> str:
    return os.environ.get("ST_INTERNAL_TOKEN", "").strip()
