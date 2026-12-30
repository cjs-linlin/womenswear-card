"""提示词/识图辅助模型客户端：OpenAI 兼容 /chat/completions（AI 写名称、视频抽帧挑图）。"""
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

from .config import MAX_PROBE_BYTES, PROBE_TIMEOUT_SECONDS, VISION_TIMEOUT_SECONDS
from .errors import AppError

NAME_PROMPT_RULES = (
    "你是服装商品文案助手。请观察这张服装成片，提炼最适合上架/名片展示的款式信息。\n"
    "要求：\n"
    "1. name：简洁款式名称，不超过 12 个汉字，直接说品类与核心特征（如「V 领绞花针织开衫」），"
    "不要包含品牌名、尺码、价格、促销词、标点或多余形容词。\n"
    "2. sellingPoint：一句话卖点，不超过 30 个汉字，客观描述版型、面料或设计细节，不夸大、不使用绝对化用语。\n"
    "3. tags：2~4 个简短中文标签，每个 2~8 个汉字，概括品类、版型、面料或风格（如「针织」「V领」「温柔风」）。\n"
)
NAME_PROMPT_JSON_SUFFIX = "仅返回一个 JSON 对象，包含 name 与 sellingPoint 两个字符串字段和 tags 字符串数组（严格 json 输出）。"
NAME_PROMPT = NAME_PROMPT_RULES + NAME_PROMPT_JSON_SUFFIX
NAME_CATEGORY_MIN_CONFIDENCE = 0.6
MAX_NAME_CATEGORIES = 100
MAX_CATEGORY_ID_LENGTH = 128
MAX_CATEGORY_NAME_LENGTH = 60

FRAME_CATEGORIES = ("正面全景", "背面全景", "面料纹理", "工艺细节")
_CATEGORY_ALIASES = (
    ("正面", "正面全景"),
    ("背面", "背面全景"),
    ("面料", "面料纹理"),
    ("材质", "面料纹理"),
    ("纹理", "面料纹理"),
    ("细节", "工艺细节"),
    ("工艺", "工艺细节"),
    ("做工", "工艺细节"),
)

VISION_PICK_PROMPT = (
    "你是服装视频抽帧选图助手。下面按顺序给出同一段服装视频的若干编号抽帧（图1…图N），"
    "请挑选最适合作为服装商品生图参考的 5~6 张，优先兼顾正面、背面、面料与工艺细节，画面需清晰、完整、少遮挡。\n"
    "要求：\n"
    "1. picks：数组，每项包含 index（1 起的图编号，必须对应给出的帧）、category（只能是以下四类之一："
    + " / ".join(FRAME_CATEGORIES)
    + "）、reason（不超过 30 个汉字的简短理由）。\n"
    "2. garmentPrompt：基于画面客观描述视频中的服装（品类、版型、领型/袖型、颜色、面料质感、图案或工艺细节），"
    "用于后续生图提示词；不要包含品牌名、尺码、价格、促销词，不要编造画面中看不到的元素，不超过 200 字。\n"
    "仅返回一个 JSON 对象，结构为 {\"picks\": [...], \"garmentPrompt\": \"...\"}（严格 json 输出）。"
)

MAX_NAME_IMAGE_BYTES = 30 * 1024 * 1024
MAX_NAME_EDGE = 1024
MAX_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_PICK_FRAMES = 30
MAX_PICK_RESULTS = 6
# 推理型模型（如 deepseek-flash）的 completion_tokens 包含 reasoning_content；
# 20 帧挑图实测思考过程占用约 1.5k~2k tokens，原 1600 会在输出 JSON 前耗尽预算。
PICK_MAX_TOKENS = 4096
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


def build_models_endpoint(endpoint: str) -> str:
    """由 OpenAI 兼容对话接口地址推导同源 /models 探针地址（不触发生成或计费）。"""
    chat_url = build_chat_endpoint(endpoint)
    parsed = urlparse(chat_url)
    path = parsed.path.rstrip("/")
    if path.endswith("/chat/completions"):
        path = path[: -len("/chat/completions")]
    return f"{parsed.scheme}://{parsed.netloc}{path.rstrip('/')}/models"


def _redact_secret(message: str, secret: str) -> str:
    text = str(message or "")
    if secret:
        text = text.replace(secret, "[已隐藏]")
    return text[:300]


def _parse_probe_models(raw: bytes) -> list[str]:
    try:
        document = json.loads(raw)
    except Exception:
        raise ValueError("invalid json") from None
    if not isinstance(document, dict) or not isinstance(document.get("data"), list):
        raise ValueError("invalid shape")
    items = document["data"]
    if len(items) > 4096:
        raise ValueError("too many models")
    models: list[str] = []
    for item in items:
        if (
            not isinstance(item, dict)
            or not isinstance(item.get("id"), str)
            or not item["id"]
            or len(item["id"]) > 256
        ):
            raise ValueError("invalid model")
        models.append(item["id"])
    return models


def prepare_image_data_url(image_bytes: bytes, *, max_edge: int = MAX_NAME_EDGE, quality: int = 85) -> str:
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
            image.save(buffer, format="JPEG", quality=int(quality))
    except Exception:
        raise AppError("INVALID_IMAGE", "不是有效的图片文件", 400)
    return "data:image/jpeg;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def _thumb_data_url(image_bytes: bytes) -> str:
    """视频抽帧压缩图已是长边 768px 的 JPEG（质量 78），直接编码避免二次压缩。"""
    if not image_bytes:
        raise AppError("INVALID_IMAGE", "抽帧图片不能为空", 400)
    if len(image_bytes) > MAX_NAME_IMAGE_BYTES:
        raise AppError("IMAGE_TOO_LARGE", "抽帧图片过大", 413)
    return "data:image/jpeg;base64," + base64.b64encode(image_bytes).decode("ascii")


def parse_garment_categories(value: Any) -> list[dict[str, str]] | None:
    """解析商家现有分类列表（JSON 字符串或数组）；未提供返回 None。"""
    if value is None:
        return None
    parsed: Any = value
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return []
        try:
            parsed = json.loads(text)
        except Exception:
            raise AppError("INVALID_ARGUMENT", "categories 格式无效，需为 JSON 数组", 400)
    if not isinstance(parsed, list):
        raise AppError("INVALID_ARGUMENT", "categories 需为数组", 400)
    if len(parsed) > MAX_NAME_CATEGORIES:
        raise AppError("INVALID_ARGUMENT", f"categories 最多 {MAX_NAME_CATEGORIES} 个", 400)
    categories: list[dict[str, str]] = []
    seen: set[str] = set()
    for item in parsed:
        if not isinstance(item, dict):
            raise AppError("INVALID_ARGUMENT", "categories 条目需包含 id 和 name", 400)
        raw_id = item.get("id")
        raw_name = item.get("name")
        if not isinstance(raw_id, str) or not isinstance(raw_name, str):
            raise AppError("INVALID_ARGUMENT", "categories 条目需包含 id 和 name", 400)
        category_id = raw_id.strip()
        category_name = raw_name.strip()
        if (
            not category_id
            or len(category_id) > MAX_CATEGORY_ID_LENGTH
            or not category_name
            or len(category_name) > MAX_CATEGORY_NAME_LENGTH
            or category_id in seen
        ):
            raise AppError("INVALID_ARGUMENT", "categories 条目无效或重复", 400)
        seen.add(category_id)
        categories.append({"id": category_id, "name": category_name})
    return categories


def build_name_prompt(categories: list[dict[str, str]] | None = None) -> str:
    if categories is None:
        return NAME_PROMPT
    listing = json.dumps(categories, ensure_ascii=False, separators=(",", ":"))
    return (
        NAME_PROMPT_RULES
        + "4. categoryId：从下方现有分类列表中选择最匹配的分类 id；若无法确定或无合适分类，返回 null，不要编造新分类。\n"
        + f"5. categoryConfidence：0~1 之间的小数，表示分类匹配置信度；低于 {NAME_CATEGORY_MIN_CONFIDENCE} 时 categoryId 必须返回 null。\n"
        + f"现有分类列表（JSON）：{listing}\n"
        + "仅返回一个 JSON 对象，包含 name、sellingPoint、tags、categoryId、categoryConfidence 字段（严格 json 输出）。"
    )


def build_name_payload(
    model: str,
    data_url: str,
    *,
    categories: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    return {
        "model": model,
        "messages": [
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": build_name_prompt(categories)},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            }
        ],
        "response_format": {"type": "json_object"},
        "max_tokens": 512,
        "temperature": 0.2,
        "stream": False,
    }


def build_pick_payload(model: str, frames: list[dict[str, Any]]) -> dict[str, Any]:
    content: list[dict[str, Any]] = [{"type": "text", "text": VISION_PICK_PROMPT}]
    for frame in frames:
        number = int(frame["index"]) + 1
        time_sec = float(frame.get("timeSec") or 0.0)
        content.append({"type": "text", "text": f"图{number}（时间 {time_sec:.1f} 秒）"})
        content.append(
            {"type": "image_url", "image_url": {"url": _thumb_data_url(bytes(frame.get("image") or b""))}}
        )
    return {
        "model": model,
        "messages": [{"role": "user", "content": content}],
        "response_format": {"type": "json_object"},
        "max_tokens": PICK_MAX_TOKENS,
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


def _normalize_tags(value: Any, name: str, selling_point: str) -> list[str]:
    tags: list[str] = []
    raw_items: list[Any]
    if isinstance(value, list):
        raw_items = value
    elif isinstance(value, str):
        raw_items = re.split(r"[,，、;；\s]+", value)
    else:
        raw_items = []
    for item in raw_items:
        if not isinstance(item, str):
            continue
        tag = item.strip().lstrip("#").strip()
        if not tag:
            continue
        tag = tag[:12]
        if tag not in tags:
            tags.append(tag)
        if len(tags) >= 4:
            break
    if len(tags) < 2:
        candidates = []
        if name:
            candidates.append(name.strip()[:6])
        if selling_point:
            candidates.extend(
                clause[:8] for clause in re.split(r"[，,。；;、\s]+", selling_point) if 2 <= len(clause) <= 8
            )
        candidates.extend(["服装", "款式"])
        for candidate in candidates:
            if candidate and candidate not in tags:
                tags.append(candidate)
            if len(tags) >= 2:
                break
    return tags[:4]


def _parse_confidence(value: Any) -> float:
    if isinstance(value, bool):
        return 0.0
    if isinstance(value, (int, float)):
        number = float(value)
    elif isinstance(value, str):
        try:
            number = float(value.strip().rstrip("%")) / (100.0 if value.strip().endswith("%") else 1.0)
        except ValueError:
            return 0.0
    else:
        return 0.0
    if number != number:  # NaN
        return 0.0
    return max(0.0, min(1.0, round(number, 4)))


def parse_name_content(
    content: str,
    *,
    include_tags: bool = False,
    categories: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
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
    result: dict[str, Any] = {"name": name[:60], "sellingPoint": selling_point[:200]}
    if include_tags:
        tags_value = None
        for key in ("tags", "tag", "labels", "labels_cn", "标签"):
            if key in data:
                tags_value = data[key]
                break
        result["tags"] = _normalize_tags(tags_value, result["name"], result["sellingPoint"])
    if categories is not None:
        allowed = {item["id"]: item["name"] for item in categories}
        raw_category = _pick("categoryId", "category_id", "category", "分类id", "分类")
        raw_confidence = data.get("categoryConfidence")
        if raw_confidence is None:
            raw_confidence = data.get("category_confidence")
        confidence = _parse_confidence(raw_confidence)
        category_id: str | None = None
        if raw_category:
            candidate = raw_category.strip().lstrip("#").strip()
            if candidate in allowed:
                category_id = candidate
            else:
                matching = [cid for cid, cname in allowed.items() if cname == candidate]
                if len(matching) == 1:
                    category_id = matching[0]
        if category_id is not None and confidence < NAME_CATEGORY_MIN_CONFIDENCE:
            category_id = None
        result["categoryId"] = category_id
        result["categoryName"] = allowed.get(category_id, "") if category_id else ""
        result["categoryConfidence"] = confidence
    return result


def _normalize_category(value: Any) -> str:
    raw = value.strip() if isinstance(value, str) else ""
    if not raw:
        return "工艺细节"
    for target in FRAME_CATEGORIES:
        if raw == target or target in raw:
            return target
    for alias, target in _CATEGORY_ALIASES:
        if alias in raw:
            return target
    return raw[:12]


def _parse_index(value: Any) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, str):
        digits = re.findall(r"\d+", value)
        if len(digits) == 1:
            return int(digits[0])
    return None


def parse_pick_content(content: str, frame_count: int) -> dict[str, Any]:
    try:
        data = json.loads(_extract_json_text(content))
    except Exception:
        raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型返回内容无法解析为 JSON", 502)
    if not isinstance(data, dict):
        raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型返回的 JSON 不是对象", 502)
    raw_picks = None
    for key in ("picks", "selected", "selections", "frames", "选择", "选中"):
        if isinstance(data.get(key), list):
            raw_picks = data[key]
            break
    if not isinstance(raw_picks, list):
        raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型未返回 picks 数组", 502)
    picks: list[dict[str, Any]] = []
    seen: set[int] = set()
    for item in raw_picks:
        if not isinstance(item, dict):
            continue
        raw_index = None
        for key in ("index", "frame", "frameIndex", "number", "id", "编号", "序号"):
            if key in item:
                raw_index = item[key]
                break
        number = _parse_index(raw_index)
        if number is None:
            continue
        # 约定模型使用 1 起编号
        if number < 1 or number > frame_count:
            continue
        index = number - 1
        if index in seen:
            continue
        seen.add(index)
        category = _normalize_category(item.get("category") or item.get("type") or item.get("类别"))
        reason = item.get("reason") or item.get("why") or item.get("理由") or ""
        reason = reason.strip() if isinstance(reason, str) else ""
        picks.append({"index": index, "category": category, "reason": reason[:200]})
        if len(picks) >= MAX_PICK_RESULTS:
            break
    if not picks:
        raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型未返回有效的帧编号（1–" + str(frame_count) + "）", 502)
    garment_prompt = ""
    for key in ("garmentPrompt", "garment_prompt", "garmentDescription", "garment_description", "prompt", "服装描述"):
        value = data.get(key)
        if isinstance(value, str) and value.strip():
            garment_prompt = value.strip()
            break
    if not garment_prompt:
        raise AppError("PROMPT_AI_PARSE_FAILED", "识图模型未返回服装描述（garmentPrompt）", 502)
    return {"picks": picks, "garmentPrompt": garment_prompt[:2000]}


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

    async def _post_chat(
        self,
        *,
        endpoint: str,
        api_key: str,
        model: str,
        payload: dict[str, Any],
        timeout: float,
    ) -> tuple[str, int]:
        url = build_chat_endpoint(endpoint)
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
        return content, elapsed_ms

    async def probe(self, *, endpoint: str, api_key: str, timeout: float = PROBE_TIMEOUT_SECONDS) -> dict[str, Any]:
        """非生成式连接检测：GET 同源 /models，绝不触发对话、生成或计费。"""
        key = api_key.strip() if isinstance(api_key, str) else ""
        if not key:
            raise AppError("KEY_MISSING", "请先配置识图 / 文案 AI 的 API Key", 400)
        url = build_models_endpoint(endpoint)

        def result(ok: bool, status: str, message: str, models: list[str] | None = None) -> dict[str, Any]:
            return {"ok": ok, "status": status, "message": _redact_secret(message, key), "models": models or []}

        try:
            async with httpx.AsyncClient(
                transport=self.transport, follow_redirects=False, trust_env=False
            ) as client:
                response = await client.get(
                    url,
                    headers={"Authorization": "Bearer " + key},
                    timeout=httpx.Timeout(timeout, connect=min(30.0, timeout)),
                )
        except httpx.TimeoutException:
            return result(False, "failed", "连接超时，请检查接口地址或网络。")
        except httpx.HTTPError as exc:
            return result(False, "failed", f"无法连接识图模型接口：{type(exc).__name__}")
        status_code = response.status_code
        if status_code in (404, 405):
            return result(True, "reachable_untested", "服务可达，该平台未提供模型列表接口，鉴权未确认。")
        if status_code in (401, 403):
            return result(False, "auth_failed", "API 密钥无效或已失效。" if status_code == 401 else "API 权限不足。")
        if not 200 <= status_code < 300:
            return result(False, "failed", _upstream_message(response))
        raw = response.content
        if len(raw) > MAX_PROBE_BYTES:
            return result(False, "failed", "模型列表响应过大。")
        try:
            models = _parse_probe_models(raw)
        except ValueError:
            return result(True, "reachable_untested", "服务可达，模型列表不可解析，鉴权未确认。")
        if any(key in model for model in models):
            return result(False, "failed", "模型列表无效，鉴权未确认。")
        return result(True, "ok", f"连接正常，鉴权成功（可用模型 {len(models)} 个）", models)

    async def garment_name(
        self,
        *,
        endpoint: str,
        api_key: str,
        model: str,
        image_bytes: bytes,
        timeout: float = 90.0,
        categories: list[dict[str, str]] | None = None,
    ) -> dict[str, Any]:
        if not isinstance(model, str) or not model.strip():
            raise AppError("HELPER_MODEL_MISSING", "请先在设置中填写辅助模型 ID", 400)
        if not isinstance(api_key, str) or not api_key.strip():
            raise AppError("KEY_MISSING", "请先配置辅助渠道的 API Key", 400)
        data_url = prepare_image_data_url(image_bytes)
        payload = build_name_payload(model.strip(), data_url, categories=categories)
        content, elapsed_ms = await self._post_chat(
            endpoint=endpoint, api_key=api_key, model=model, payload=payload, timeout=timeout
        )
        parsed = parse_name_content(content, include_tags=True, categories=categories)
        result: dict[str, Any] = {
            "name": parsed["name"],
            "sellingPoint": parsed["sellingPoint"],
            "tags": parsed["tags"],
            "elapsedMs": elapsed_ms,
        }
        if categories is not None:
            result["categoryId"] = parsed["categoryId"]
            result["categoryName"] = parsed["categoryName"]
            result["categoryConfidence"] = parsed["categoryConfidence"]
        return result

    async def pick_frames(
        self,
        *,
        endpoint: str,
        api_key: str,
        model: str,
        frames: list[dict[str, Any]],
        timeout: float = VISION_TIMEOUT_SECONDS,
    ) -> dict[str, Any]:
        if not frames:
            raise AppError("NO_FRAMES", "没有可用的抽帧", 400)
        if len(frames) > MAX_PICK_FRAMES:
            raise AppError("INVALID_ARGUMENT", f"一次最多发送 {MAX_PICK_FRAMES} 帧", 400)
        if not isinstance(model, str) or not model.strip():
            raise AppError("HELPER_MODEL_MISSING", "请先在设置中填写识图 / 文案 AI 的模型 ID", 400)
        if not isinstance(api_key, str) or not api_key.strip():
            raise AppError("KEY_MISSING", "请先配置识图 / 文案 AI 的 API Key", 400)
        payload = build_pick_payload(model.strip(), frames)
        content, elapsed_ms = await self._post_chat(
            endpoint=endpoint, api_key=api_key, model=model, payload=payload, timeout=timeout
        )
        parsed = parse_pick_content(content, len(frames))
        return {**parsed, "elapsedMs": elapsed_ms}
