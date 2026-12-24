"""提示词/识图辅助模型客户端：OpenAI 兼容 /chat/completions（供 AI 写名称等能力复用）。"""
from __future__ import annotations

import base64
import io
import json
import re
import time
from typing import Any
from urllib.parse import urlparse

import httpx
from PIL import Image

from .errors import AppError

NAME_PROMPT = (
    "你是服装商品文案助手。请观察这张服装成片，提炼最适合上架/名片展示的款式信息。\n"
    "要求：\n"
    "1. name：简洁款式名称，不超过 12 个汉字，直接说品类与核心特征（如「V 领绞花针织开衫」），"
    "不要包含品牌名、尺码、价格、促销词、标点或多余形容词。\n"
    "2. sellingPoint：一句话卖点，不超过 30 个汉字，客观描述版型、面料或设计细节，不夸大、不使用绝对化用语。\n"
    "仅返回一个 JSON 对象，包含 name 与 sellingPoint 两个字符串字段（严格 json 输出）。"
)
MAX_NAME_IMAGE_BYTES = 30 * 1024 * 1024
MAX_NAME_EDGE = 1024
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
_FENCE_RE = re.compile(r"```(?:json)?\s*(.+?)\s*```", re.S | re.I)


def build_chat_endpoint(endpoint: str) -> str:
    raw = (endpoint or "").strip()
    if not raw:
        raise AppError("HELPER_ENDPOINT_MISSING", "请先在设置中填写辅助接口地址（OpenAI 兼容）", 400)
    parsed = urlparse(raw)
    if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username or parsed.password:
        raise AppError("HELPER_ENDPOINT_INVALID", "辅助接口地址格式无效", 400)
    path = parsed.path.rstrip("/")
    if path.endswith("/chat/completions"):
        return raw.rstrip("/")
    return raw.rstrip("/") + "/chat/completions"


def prepare_image_data_url(image_bytes: bytes, *, max_edge: int = MAX_NAME_EDGE) -> str:
    if not image_bytes:
        raise AppError("INVALID_IMAGE", "图片不能为空", 400)
    if len(image_bytes) > MAX_NAME_IMAGE_BYTES:
        raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
    try:
        with Image.open(io.BytesIO(image_bytes)) as image:
            image.load()
            if image.mode != "RGB":
                image = image.convert("RGB")
            width, height = image.size
            scale = min(1.0, float(max_edge) / max(width, height)) if width and height else 1.0
            if scale < 1.0:
                image = image.resize((max(1, round(width * scale)), max(1, round(height * scale))), Image.LANCZOS)
            buffer = io.BytesIO()
            image.save(buffer, format="JPEG", quality=85)
    except Exception:
        raise AppError("INVALID_IMAGE", "不是有效的图片文件", 400)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def build_name_payload(model: str, data_url: str) -> dict[str, Any]:
    return {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": NAME_PROMPT},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            }
        ],
        "response_format": {"type": "json_object"},
        "max_tokens": 512,
        "temperature": 0.2,
        "stream": False,
    }


def _extract_json_text(content: str) -> str:
    text = (content or "").strip()
    match = _FENCE_RE.search(text)
    if match:
        return match.group(1).strip()
    start, end = text.find("{"), text.rfind("}")
    if start != -1 and end > start:
        return text[start:end + 1]
    return text


def parse_name_content(content: str) -> dict[str, str]:
    try:
        data = json.loads(_extract_json_text(content))
    except Exception:
        raise AppError("PROMPT_AI_PARSE_FAILED", "辅助模型返回内容无法解析为 JSON", 502)
    if not isinstance(data, dict):
        raise AppError("PROMPT_AI_PARSE_FAILED", "辅助模型返回的 JSON 不是对象", 502)

    def _pick(*keys: str) -> str:
        for key in keys:
            value = data.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
        return ""

    name = _pick("name", "garment_name", "garmentName", "title", "款式名称", "款式名")
    selling_point = _pick("sellingPoint", "selling_point", "sellingpoint", "point", "一句话卖点", "卖点")
    if not name:
        raise AppError("PROMPT_AI_PARSE_FAILED", "辅助模型未返回款式名称（name）", 502)
    if not selling_point:
        raise AppError("PROMPT_AI_PARSE_FAILED", "辅助模型未返回一句话卖点（sellingPoint）", 502)
    return {"name": name[:60], "sellingPoint": selling_point[:200]}


def _upstream_message(response: httpx.Response) -> str:
    try:
        payload = response.json()
    except Exception:
        return f"辅助模型接口返回 HTTP {response.status_code}"
    if isinstance(payload, dict):
        error = payload.get("error")
        if isinstance(error, dict) and isinstance(error.get("message"), str) and error["message"].strip():
            return error["message"].strip()[:300]
        if isinstance(payload.get("message"), str) and payload["message"].strip():
            return payload["message"].strip()[:300]
    return f"辅助模型接口返回 HTTP {response.status_code}"


class PromptAiClient:
    """OpenAI 兼容 /chat/completions 客户端；可注入 httpx transport 供测试。"""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self.transport = transport

    async def garment_name(
        self,
        *,
        endpoint: str,
        api_key: str,
        model: str,
        image_bytes: bytes,
        timeout: float = 90.0,
    ) -> dict[str, Any]:
        if not isinstance(model, str) or not model.strip():
            raise AppError("HELPER_MODEL_MISSING", "请先在设置中填写辅助模型 ID", 400)
        if not isinstance(api_key, str) or not api_key.strip():
            raise AppError("KEY_MISSING", "请先配置辅助渠道的 API Key", 400)
        url = build_chat_endpoint(endpoint)
        data_url = prepare_image_data_url(image_bytes)
        payload = build_name_payload(model.strip(), data_url)
        headers = {"Authorization": "Bearer " + api_key.strip(), "Content-Type": "application/json"}
        started = time.perf_counter()
        try:
            async with httpx.AsyncClient(
                transport=self.transport, follow_redirects=False, trust_env=False
            ) as client:
                response = await client.post(
                    url, json=payload, headers=headers,
                    timeout=httpx.Timeout(timeout, connect=min(30.0, timeout)),
                )
        except httpx.TimeoutException:
            raise AppError("PROMPT_AI_TIMEOUT", f"辅助模型请求超时（>{int(timeout)}s）", 504)
        except httpx.HTTPError as exc:
            raise AppError("PROMPT_AI_UNREACHABLE", f"无法连接辅助模型接口：{type(exc).__name__}", 502)
        elapsed_ms = int((time.perf_counter() - started) * 1000)
        if response.status_code < 200 or response.status_code >= 300:
            raise AppError("PROMPT_AI_FAILED", _upstream_message(response), 502)
        raw = response.content
        if len(raw) > MAX_RESPONSE_BYTES:
            raise AppError("PROMPT_AI_FAILED", "辅助模型响应过大", 502)
        try:
            body = response.json()
        except Exception:
            raise AppError("PROMPT_AI_FAILED", "辅助模型返回的不是合法 JSON", 502)
        choices = body.get("choices") if isinstance(body, dict) else None
        if not isinstance(choices, list) or not choices or not isinstance(choices[0], dict):
            raise AppError("PROMPT_AI_FAILED", "辅助模型响应缺少 choices", 502)
        message = choices[0].get("message")
        content = message.get("content") if isinstance(message, dict) else None
        if not isinstance(content, str) or not content.strip():
            raise AppError("PROMPT_AI_FAILED", "辅助模型返回内容为空", 502)
        parsed = parse_name_content(content)
        return {"name": parsed["name"], "sellingPoint": parsed["sellingPoint"], "elapsedMs": elapsed_ms}
