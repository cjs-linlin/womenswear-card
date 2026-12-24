"""渠道适配器：4 平台请求构造、2K 尺寸映射/自定义透传、响应解析、探针与错误脱敏。

协议口径只读对齐 Projects/草稿箱 已验证实现（不修改原项目）：
- 自定义 OpenAI 兼容：/images/generations JSON；参考图 /images/edits multipart（单图 image / 多图 image[]）
- 火山方舟：/api/v3/images/generations JSON，image 为 dataURL 或数组
- MiniMax：/v1/images/edits JSON，images:[{image_url}]
- 硅基流动：/v1/images/generations JSON，image/image2...，X-Enable-Watermark: 0
"""
from __future__ import annotations

import asyncio
import base64
import ipaddress
import json
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import unquote, urlsplit, urlunsplit

import httpx

from ..config import (
    CHANNEL_IDS,
    DOWNLOAD_TIMEOUT_SECONDS,
    GENERATE_TIMEOUT_SECONDS,
    MAX_IMAGE_BYTES,
    MAX_INPUT_TOTAL_BYTES,
    MAX_MINIMAX_REQUEST_BYTES,
    MAX_PROBE_BYTES,
    MAX_PROMPT_LENGTH,
    MAX_REFS,
    MAX_RESPONSE_JSON_BYTES,
    MINIMAX_TIMEOUT_SECONDS,
    PROBE_TIMEOUT_SECONDS,
    RATIO_SIZES,
)
from ..errors import AppError
from ..store import validate_image_bytes

PROMPT_MAX_LENGTH = MAX_PROMPT_LENGTH
MODEL_MAX_LENGTH = 256
SIZE_MAX_LENGTH = 64
KEY_MAX_LENGTH = 8192
MAX_ERROR_DETAIL = 65536
OK_CODES = (None, 0, "0", 200, "200", "OK", "ok", "success", "SUCCESS")


class ProviderError(AppError):
    """渠道请求/响应错误（已脱敏，可直接展示给用户）。"""

    def __init__(self, message: str, code: str = "PROVIDER_ERROR", status: int = 502):
        super().__init__(code, message, status)


@dataclass(frozen=True)
class ImageInput:
    data: bytes = field(repr=False)
    mime_type: str
    extension: str
    width: int
    height: int


def inspect_image(data: bytes) -> ImageInput:
    try:
        meta = validate_image_bytes(data)
    except AppError as exc:
        raise ProviderError(exc.message, exc.code, 400)
    extension = meta["ext"]
    mime = "image/jpeg" if extension == "jpg" else "image/" + extension
    return ImageInput(bytes(data), mime, extension, meta["width"], meta["height"])


# ---------- URL 与文本校验 ----------
def _is_loopback(host: str | None) -> bool:
    if not host:
        return False
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def validate_url(value: Any, *, allow_loopback_http: bool = True) -> None:
    if (
        not isinstance(value, str)
        or not value
        or len(value) > 8192
        or any(ord(c) < 33 for c in value)
        or "\\" in value
    ):
        raise ProviderError("API 或图片地址无效。", "INVALID_ENDPOINT", 400)
    try:
        parsed = urlsplit(value)
        scheme = parsed.scheme
        permitted = scheme == "https" or (allow_loopback_http and scheme == "http" and _is_loopback(parsed.hostname))
        if (
            not permitted
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or parsed.fragment
            or parsed.port == 0
        ):
            raise ValueError
    except ValueError:
        raise ProviderError("API 或图片地址须为有效的 HTTPS 地址。", "INVALID_ENDPOINT", 400) from None


def validate_api_key(api_key: Any) -> str:
    if (
        not isinstance(api_key, str)
        or not api_key
        or len(api_key) > KEY_MAX_LENGTH
        or any(ord(c) < 33 or ord(c) > 126 for c in api_key)
    ):
        raise ProviderError("请先在设置中配置有效的 API 密钥。", "KEY_MISSING", 400)
    return api_key


def validate_model(model: Any) -> str:
    if not isinstance(model, str) or not model.strip() or len(model) > MODEL_MAX_LENGTH or any(
        ord(c) < 33 for c in model
    ):
        raise ProviderError("模型 ID 无效（不能为空、含空白或控制字符，且不超过 256 字符）。", "INVALID_MODEL", 400)
    return model


def validate_prompt(prompt: Any) -> str:
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > PROMPT_MAX_LENGTH or "\x00" in prompt:
        raise ProviderError(f"请填写有效的提示词（不超过 {PROMPT_MAX_LENGTH} 字符）。", "INVALID_PROMPT", 400)
    return prompt


def resolve_size(size: Any) -> str:
    """比例键映射为 2K 尺寸；其余自定义字符串原样透传（仅校验非空/长度/控制字符）。"""
    if not isinstance(size, str):
        raise ProviderError("尺寸无效。", "INVALID_SIZE", 400)
    value = size.strip()
    if not value:
        raise ProviderError("尺寸不能为空。", "INVALID_SIZE", 400)
    if len(value) > SIZE_MAX_LENGTH or any(ord(c) < 32 for c in value):
        raise ProviderError("尺寸格式无效（最多 64 字符，不含控制字符）。", "INVALID_SIZE", 400)
    return RATIO_SIZES.get(value, value)


def openai_base_endpoint(endpoint: str) -> str:
    """取 OpenAI 兼容接口的 BASE_URL；裸域名自动补 /v1，显式完整端点原样换算。"""
    value = endpoint.rstrip("/")
    for suffix in ("/images/generations", "/images/edits"):
        if value.endswith(suffix):
            return value[: -len(suffix)].rstrip("/")
    parsed = urlsplit(value)
    if parsed.path in ("", "/"):
        value = urlunsplit((parsed.scheme, parsed.netloc, "/v1", "", ""))
    return value.rstrip("/")


def openai_generations_endpoint(endpoint: str) -> str:
    return openai_base_endpoint(endpoint) + "/images/generations"


def openai_edits_endpoint(endpoint: str) -> str:
    return openai_base_endpoint(endpoint) + "/images/edits"


# ---------- 错误提取与脱敏 ----------
def _response_error(document: Any) -> str:
    """只提取结构化错误字段，不返回原始 HTML 或完整响应。"""
    if not isinstance(document, dict):
        return document if isinstance(document, str) and len(document) <= MAX_ERROR_DETAIL else ""
    error = document.get("error")
    source = error if isinstance(error, dict) else document
    base = document.get("base_resp")
    if isinstance(base, dict) and base.get("status_code"):
        source = {"message": base.get("status_msg"), "code": base.get("status_code")}
    message = error if isinstance(error, str) else source.get("message", source.get("detail"))
    code = source.get("code")
    values = [str(code)] if isinstance(code, (str, int)) and not isinstance(code, bool) else []
    if isinstance(message, str):
        values.append(message)
    if any(len(value) > MAX_ERROR_DETAIL for value in values):
        return "平台返回的错误详情过长。"
    return "：".join(values)


def public_error(message: str, secret: str = "") -> str:
    """密钥及其 URL/Base64 表示在截断前替换；控制字符与尖括号清理为纯文本。"""
    if secret:
        values = {secret}
        if len(secret) <= 8192 and all(33 <= ord(c) <= 126 for c in secret):
            for encoder in (base64.b64encode, base64.urlsafe_b64encode):
                encoded = encoder(secret.encode("ascii")).decode("ascii")
                values.update((encoded, encoded.rstrip("=")))
        for _ in range(3):
            for value in sorted(values, key=len, reverse=True):
                message = message.replace(value, "[已隐藏]")
            decoded = unquote(message)
            if decoded == message:
                break
            message = decoded
        for value in sorted(values, key=len, reverse=True):
            message = message.replace(value, "[已隐藏]")
    message = "".join(" " if unicodedata.category(c).startswith("C") else c for c in message)
    return " ".join(message.split()).replace("<", "‹").replace(">", "›")[:500]


def _extract_detail(raw: bytes) -> str:
    if len(raw) > MAX_ERROR_DETAIL:
        return ""
    try:
        return _response_error(json.loads(raw))
    except (ValueError, TypeError, RecursionError):
        return ""


def _status_message(status: int, *, probe: bool, channel: str, raw: bytes) -> str:
    if channel == "openai_compat" and probe and status in (404, 405):
        return "服务可达，该平台未提供模型列表接口，鉴权未确认。"
    mapping = {
        401: "API 密钥无效或已失效。",
        403: "API 权限不足。",
        429: "请求受限，请稍后手动重试。",
    }
    if status in mapping:
        message = mapping[status]
    elif 300 <= status < 400:
        message = "服务要求重定向，连接已停止。"
    elif probe and status in (404, 405):
        message = "服务地址不存在或不支持检测，鉴权未确认。"
    elif status == 404:
        message = "服务地址不存在或接口路径不正确（HTTP 404）。"
    elif status == 405:
        message = "该服务不支持此操作（HTTP 405）。"
    else:
        message = f"服务请求失败（HTTP {status}）。"
    detail = _extract_detail(raw)
    if detail:
        message += " 平台返回：" + detail
    return message


def _network_error(exc: Exception) -> str:
    if isinstance(exc, (httpx.TimeoutException, asyncio.TimeoutError, TimeoutError)):
        return "请求超时，请稍后手动重试。"
    if isinstance(exc, httpx.ConnectError):
        return "服务拒绝连接，请检查网络或服务地址。"
    if isinstance(exc, httpx.ReadError):
        return "服务提前关闭连接，请稍后重试。"
    return "网络连接失败，请检查网络或服务地址。"


# ---------- 请求体构造 ----------
def _data_url(image: ImageInput) -> str:
    return "data:" + image.mime_type + ";base64," + base64.b64encode(image.data).decode("ascii")


def _validate_images(channel: str, images: list[ImageInput]) -> None:
    if not isinstance(images, list) or len(images) > MAX_REFS:
        raise ProviderError(f"参考图片最多 {MAX_REFS} 张。", "TOO_MANY_REFS", 400)
    total = sum(len(image.data) for image in images)
    if total > MAX_INPUT_TOTAL_BYTES:
        raise ProviderError("参考图片总大小超过限制（96 MiB）。", "REFS_TOO_LARGE", 413)
    for image in images:
        if channel == "openai_compat":
            if image.extension not in ("png", "jpg", "webp"):
                raise ProviderError("该平台参考图片仅支持 PNG、JPEG 或 WEBP。", "UNSUPPORTED_IMAGE_FORMAT", 400)
            continue
        if image.width <= 14 or image.height <= 14 or not (1 / 16 <= image.width / image.height <= 16):
            raise ProviderError("参考图片尺寸或比例不受支持。", "IMAGE_DIMENSIONS_INVALID", 400)
        if channel == "minimax":
            if (
                not 128 <= image.width <= 8192
                or not 128 <= image.height <= 8192
                or not 1 / 4 <= image.width / image.height <= 4
            ):
                raise ProviderError("MiniMax 参考图片须为 128 至 8192 像素且长宽比不超过 4:1。", "IMAGE_DIMENSIONS_INVALID", 400)
            if image.extension not in ("jpg", "png", "webp"):
                raise ProviderError("MiniMax 参考图片仅支持 JPEG、PNG 或 WEBP。", "UNSUPPORTED_IMAGE_FORMAT", 400)


def _prepare_request(
    channel: str,
    *,
    endpoint: str,
    model: str,
    prompt: str,
    size: str,
    images: list[ImageInput],
) -> tuple[str, dict[str, Any]]:
    """返回 (url, request_kwargs)，request_kwargs 可直接传给 httpx。"""
    validate_url(endpoint)
    model = validate_model(model)
    prompt = validate_prompt(prompt)
    size_value = resolve_size(size)
    _validate_images(channel, images)
    headers = {"Accept-Encoding": "identity"}

    if channel == "openai_compat":
        if not images:
            url = openai_generations_endpoint(endpoint)
            payload = {"model": model, "prompt": prompt, "n": 1, "size": size_value}
            return url, {"json": payload}
        url = openai_edits_endpoint(endpoint)
        field_name = "image" if len(images) == 1 else "image[]"
        files = [
            (field_name, (f"image{index}.{image.extension}", image.data, image.mime_type))
            for index, image in enumerate(images, 1)
        ]
        return url, {"data": {"model": model, "prompt": prompt, "n": "1", "size": size_value}, "files": files}

    if channel == "volcengine":
        payload: dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "response_format": "b64_json",
            "watermark": False,
            "size": size_value,
        }
        if images:
            payload["image"] = _data_url(images[0]) if len(images) == 1 else [_data_url(image) for image in images]
        return endpoint, {"content": json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")}

    if channel == "minimax":
        payload = {"model": model, "prompt": prompt, "response_format": "url", "n": 1, "size": size_value}
        if images:
            payload["images"] = [{"image_url": _data_url(image)} for image in images]
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(body) > MAX_MINIMAX_REQUEST_BYTES:
            raise ProviderError("MiniMax 完整请求超过 64MiB 限制，请减少参考图片或文件大小。", "REQUEST_TOO_LARGE", 413)
        headers["X-Enable-Watermark"] = "0"
        return endpoint, {"content": body}

    if channel == "siliconflow":
        payload = {"model": model, "prompt": prompt, "image_size": size_value}
        for index, image in enumerate(images):
            payload["image" if index == 0 else f"image{index + 1}"] = _data_url(image)
        headers["X-Enable-Watermark"] = "0"
        return endpoint, {"content": json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")}

    raise ProviderError("未知渠道。", "INVALID_CHANNEL", 400)


# ---------- 响应解析 ----------
def _parse_generated(raw: bytes, channel: str) -> tuple[str, bytes | str]:
    """返回 ("bytes", data) 或 ("url", url)。"""
    try:
        document = json.loads(raw)
    except (ValueError, TypeError, RecursionError):
        raise ProviderError("服务返回了无效的 JSON。", "INVALID_RESPONSE", 502) from None
    if not isinstance(document, dict):
        raise ProviderError("服务返回内容不完整。", "INVALID_RESPONSE", 502)
    collection = "images" if channel == "siliconflow" else "data"
    base = document.get("base_resp")
    code = document.get("code")
    business_error = (
        bool(document.get("error"))
        or (isinstance(base, dict) and base.get("status_code") not in (None, 0, "0"))
        or (code not in OK_CODES)
        or not isinstance(document.get(collection), list)
    )
    if business_error:
        detail = _response_error(document)
        raise ProviderError("平台返回：" + (detail or "服务返回失败状态。"), "PROVIDER_BUSINESS_ERROR", 502)
    items = document[collection]
    if len(items) != 1 or not isinstance(items[0], dict):
        detail = _response_error(document) if not items else ""
        if detail:
            raise ProviderError("平台返回：" + detail, "PROVIDER_BUSINESS_ERROR", 502)
        raise ProviderError("服务未返回单张图片。", "INVALID_RESPONSE", 502)
    item = items[0]
    if item.get("error"):
        detail = _response_error({"error": item["error"]})
        if detail:
            raise ProviderError("平台返回：" + detail, "PROVIDER_BUSINESS_ERROR", 502)
    if "b64_json" in item:
        value = item["b64_json"]
        if not isinstance(value, str) or len(value) > (MAX_IMAGE_BYTES + 2) // 3 * 4:
            raise ProviderError("返回图片超过安全限制。", "RESPONSE_TOO_LARGE", 502)
        try:
            data = base64.b64decode(value, validate=True)
        except (ValueError, TypeError):
            raise ProviderError("服务返回了无效的图片编码。", "INVALID_RESPONSE", 502) from None
        return "bytes", data
    if isinstance(item.get("url"), str) and item["url"]:
        return "url", item["url"]
    raise ProviderError("服务未返回图片内容。", "INVALID_RESPONSE", 502)


def _parse_models(raw: bytes) -> list[str]:
    try:
        document = json.loads(raw)
    except (ValueError, TypeError, RecursionError):
        raise ProviderError("服务返回了无效的 JSON。", "INVALID_RESPONSE", 502) from None
    if not isinstance(document, dict) or not isinstance(document.get("data"), list):
        raise ProviderError("服务返回内容不完整。", "INVALID_RESPONSE", 502)
    items = document["data"]
    if len(items) > 4096 or any(
        not isinstance(item, dict)
        or not isinstance(item.get("id"), str)
        or not item["id"]
        or len(item["id"]) > 256
        or any(ord(c) < 32 for c in item["id"])
        for item in items
    ):
        raise ProviderError("模型列表无效，鉴权未确认。", "INVALID_RESPONSE", 502)
    return [item["id"] for item in items]


class ProviderClient:
    """异步渠道客户端；可注入 httpx transport（MockTransport）用于离线测试。"""

    def __init__(
        self,
        transport: httpx.AsyncBaseTransport | None = None,
        *,
        generate_timeout: float = GENERATE_TIMEOUT_SECONDS,
        minimax_timeout: float = MINIMAX_TIMEOUT_SECONDS,
        probe_timeout: float = PROBE_TIMEOUT_SECONDS,
        download_timeout: float = DOWNLOAD_TIMEOUT_SECONDS,
        openai_timeout: float | None = None,
    ):
        self.transport = transport
        self.generate_timeout = float(generate_timeout)
        self.openai_timeout = float(openai_timeout) if openai_timeout is not None else None
        self.minimax_timeout = float(minimax_timeout)
        self.probe_timeout = float(probe_timeout)
        self.download_timeout = float(download_timeout)

    def _channel_timeout(self, channel: str, override: float | None = None) -> float:
        """单次生成总超时：显式 override（应用层传入设置值）优先；MiniMax 用独立长超时。"""
        if override is not None:
            return float(override)
        if channel == "minimax":
            return self.minimax_timeout
        if channel == "openai_compat" and self.openai_timeout is not None:
            return self.openai_timeout
        return self.generate_timeout

    def _client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=self.transport, follow_redirects=False, trust_env=False)

    async def _request(
        self,
        method: str,
        url: str,
        *,
        timeout: float,
        limit: int,
        headers: dict[str, str] | None = None,
        **kwargs: Any,
    ) -> tuple[int, bytes]:
        """发送请求并限制响应大小与总超时；redirect 不跟随。"""
        request_headers = dict(headers or {})
        request_headers.setdefault("Accept-Encoding", "identity")
        try:
            async with asyncio.timeout(timeout):
                async with self._client() as client:
                    async with client.stream(
                        method, url, headers=request_headers, timeout=httpx.Timeout(timeout, connect=min(30.0, timeout)), **kwargs
                    ) as response:
                        status = response.status_code
                        chunks: list[bytes] = []
                        total = 0
                        async for chunk in response.aiter_bytes():
                            total += len(chunk)
                            if total > limit:
                                raise ProviderError("服务响应超过安全限制。", "RESPONSE_TOO_LARGE", 502)
                            chunks.append(chunk)
                        return status, b"".join(chunks)
        except ProviderError:
            raise
        except (httpx.TimeoutException, asyncio.TimeoutError, TimeoutError):
            raise ProviderError("请求超时，请稍后手动重试。", "TIMEOUT", 504)
        except httpx.HTTPError as exc:
            raise ProviderError(_network_error(exc), "NETWORK_ERROR", 502)
        except OSError as exc:
            raise ProviderError(_network_error(exc), "NETWORK_ERROR", 502)

    async def generate(
        self,
        *,
        channel: str,
        endpoint: str,
        api_key: str,
        model: str,
        prompt: str,
        size: str,
        images: list[ImageInput] | None = None,
        timeout: float | None = None,
        timings: dict[str, float] | None = None,
    ) -> bytes:
        """生图；timings 传入 dict 时回填 request_ms（上游等待）与 download_ms（url 下载）。"""
        if channel not in CHANNEL_IDS:
            raise ProviderError("未知渠道。", "INVALID_CHANNEL", 400)
        key = validate_api_key(api_key)
        prepared_images = list(images or [])
        url, kwargs = _prepare_request(
            channel, endpoint=endpoint, model=model, prompt=prompt, size=size, images=prepared_images
        )
        headers = {"Authorization": "Bearer " + key}
        if channel == "siliconflow":
            headers["X-Enable-Watermark"] = "0"
        total_timeout = self._channel_timeout(channel, timeout)
        record = timings if timings is not None else {}
        record["request_ms"] = 0.0
        record["download_ms"] = 0.0
        try:
            request_started = time.perf_counter()
            try:
                status, raw = await self._request(
                    "POST", url, timeout=total_timeout, limit=MAX_RESPONSE_JSON_BYTES, headers=headers, **kwargs
                )
            finally:
                record["request_ms"] = round((time.perf_counter() - request_started) * 1000, 1)
            if not 200 <= status < 300:
                message = _status_message(status, probe=False, channel=channel, raw=raw)
                raise ProviderError(message, "PROVIDER_HTTP_ERROR", 502)
            kind, value = _parse_generated(raw, channel)
            if kind == "bytes":
                data = value
            else:
                url_value = str(value)
                if key in url_value:
                    raise ProviderError("返回图片地址无效。", "INVALID_RESPONSE", 502)
                validate_url(url_value)
                download_started = time.perf_counter()
                try:
                    dl_status, data = await self._request(
                        "GET", url_value, timeout=self.download_timeout, limit=MAX_IMAGE_BYTES
                    )
                finally:
                    record["download_ms"] = round((time.perf_counter() - download_started) * 1000, 1)
                if not 200 <= dl_status < 300:
                    raise ProviderError("下载生成图片失败。", "DOWNLOAD_FAILED", 502)
            if key and key.encode("utf-8") in bytes(data):
                raise ProviderError("服务返回的图片内容无效。", "INVALID_RESPONSE", 502)
            image = inspect_image(bytes(data))
            return image.data
        except ProviderError as exc:
            raise ProviderError(public_error(exc.message, key), exc.code, exc.status) from None

    async def probe(self, *, channel: str, endpoint: str, api_key: str) -> dict:
        """非生成式连接检测：GET 同源 /models，绝不触发生成。"""
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "未知渠道", 400)
        key = validate_api_key(api_key)
        validate_url(endpoint)
        parsed = urlsplit(endpoint)
        if channel == "openai_compat":
            base = urlsplit(openai_base_endpoint(endpoint))
            url = urlunsplit((base.scheme, base.netloc, base.path.rstrip("/") + "/models", "", ""))
        else:
            suffixes = ("/images/edits", "/images/generations") if channel == "minimax" else ("/images/generations",)
            suffix = next((ending for ending in suffixes if parsed.path.endswith(ending)), None)
            if suffix is None:
                return {
                    "ok": False,
                    "status": "failed",
                    "message": public_error("该地址不支持无生成检测，鉴权未确认。", key),
                    "models": [],
                }
            path = parsed.path[: -len(suffix)] + "/models"
            url = urlunsplit((parsed.scheme, parsed.netloc, path, "", ""))

        def result(ok: bool, status: str, message: str, models: list[str] | None = None) -> dict:
            return {"ok": ok, "status": status, "message": public_error(message, key), "models": models or []}

        try:
            http_status, raw = await self._request(
                "GET",
                url,
                timeout=self.probe_timeout,
                limit=MAX_PROBE_BYTES,
                headers={"Authorization": "Bearer " + key},
            )
        except ProviderError as exc:
            return result(False, "failed", exc.message)

        if channel == "openai_compat" and http_status in (404, 405):
            return result(True, "reachable_untested", "服务可达，该平台未提供模型列表接口，鉴权未确认。")
        if http_status in (401, 403):
            return result(False, "auth_failed", "API 密钥无效或已失效。" if http_status == 401 else "API 权限不足。")
        if not 200 <= http_status < 300:
            return result(False, "failed", _status_message(http_status, probe=True, channel=channel, raw=raw))
        try:
            models = _parse_models(raw)
        except ProviderError as exc:
            if channel == "openai_compat":
                return result(True, "reachable_untested", "服务可达，该平台未提供模型列表接口，鉴权未确认。")
            return result(False, "failed", exc.message)
        if any(key in model for model in models):
            return result(False, "failed", "模型列表无效，鉴权未确认。")
        return result(True, "ok", f"连接正常，鉴权成功（可用模型 {len(models)} 个）", models)
