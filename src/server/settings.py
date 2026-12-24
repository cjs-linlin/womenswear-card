"""设置与密钥：settings.json（无明文密钥）与 secrets.json（Windows DPAPI 密文）。"""
from __future__ import annotations

import base64
import copy
from typing import Any

from .config import (
    CHANNEL_DEFAULTS,
    CHANNEL_IDS,
    CHANNEL_NAMES,
    DEFAULT_GLOBAL_CHANNEL,
    DEFAULT_GLOBAL_MODEL,
    DEFAULT_HELPER_CHANNEL,
    DEFAULT_HELPER_MODEL,
    DEFAULT_MAX_CONCURRENT_JOBS,
    MAX_CONCURRENT_JOBS,
    MIN_CONCURRENT_JOBS,
    OPENAI_COMPAT_TIMEOUT_SECONDS,
    OPENAI_TIMEOUT_MAX_SECONDS,
    OPENAI_TIMEOUT_MIN_SECONDS,
)
from .errors import AppError
from .store import JsonStore

SETTINGS_FILE = "settings.json"
SECRETS_FILE = "secrets.json"


def default_settings() -> dict:
    return {
        "version": 1,
        "globalChannel": DEFAULT_GLOBAL_CHANNEL,
        "globalModel": DEFAULT_GLOBAL_MODEL,
        "helperChannel": DEFAULT_HELPER_CHANNEL,
        "helperModel": DEFAULT_HELPER_MODEL,
        "maxConcurrentJobs": DEFAULT_MAX_CONCURRENT_JOBS,
        "openaiTimeoutSeconds": OPENAI_COMPAT_TIMEOUT_SECONDS,
        "channels": {cid: copy.deepcopy(CHANNEL_DEFAULTS[cid]) for cid in CHANNEL_IDS},
    }


def _require_int_range(value: Any, label: str, minimum: int, maximum: int) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or not (minimum <= value <= maximum):
        raise AppError("INVALID_ARGUMENT", f"{label}需为 {minimum}–{maximum} 的整数", 400)
    return value


def _require_text(value: Any, label: str, max_length: int, allow_empty: bool = False) -> str:
    if not isinstance(value, str):
        raise AppError("INVALID_ARGUMENT", f"{label}无效", 400)
    text = value.strip()
    if not allow_empty and not text:
        raise AppError("INVALID_ARGUMENT", f"{label}不能为空", 400)
    if len(text) > max_length:
        raise AppError("INVALID_ARGUMENT", f"{label}过长（最多 {max_length} 字符）", 400)
    return text


def _require_channel(value: Any, label: str) -> str:
    if value not in CHANNEL_IDS:
        raise AppError("INVALID_CHANNEL", f"{label}无效", 400)
    return value


def validate_settings(data: Any) -> None:
    if not isinstance(data, dict):
        raise AppError("INVALID_SETTINGS", "设置文件结构无效", 400)
    if data.get("version") != 1:
        raise AppError("INVALID_SETTINGS", "设置文件版本不受支持", 400)
    _require_channel(data.get("globalChannel"), "默认渠道")
    _require_channel(data.get("helperChannel"), "辅助渠道")
    _require_text(data.get("globalModel"), "默认模型", 256, allow_empty=True)
    _require_text(data.get("helperModel"), "辅助模型", 256, allow_empty=True)
    # 兼容旧版 settings.json：字段缺失时由 _normalize_settings 补默认值；存在时必须在合法范围内
    if "maxConcurrentJobs" in data:
        _require_int_range(data["maxConcurrentJobs"], "并发生成上限", MIN_CONCURRENT_JOBS, MAX_CONCURRENT_JOBS)
    if "openaiTimeoutSeconds" in data:
        _require_int_range(
            data["openaiTimeoutSeconds"], "自定义 OpenAI 兼容生图超时", OPENAI_TIMEOUT_MIN_SECONDS, OPENAI_TIMEOUT_MAX_SECONDS
        )
    channels = data.get("channels")
    if not isinstance(channels, dict) or set(channels.keys()) != set(CHANNEL_IDS):
        raise AppError("INVALID_SETTINGS", "渠道配置不完整", 400)
    for cid in CHANNEL_IDS:
        entry = channels[cid]
        if not isinstance(entry, dict):
            raise AppError("INVALID_SETTINGS", "渠道配置结构无效", 400)
        _require_text(entry.get("endpoint"), f"{CHANNEL_NAMES[cid]} 地址", 2048, allow_empty=True)
        _require_text(entry.get("model"), f"{CHANNEL_NAMES[cid]} 模型", 256, allow_empty=True)


def _normalize_settings(data: dict) -> dict:
    """合并默认值并去除未知字段，保持固定形状。"""
    base = default_settings()
    result = {
        "version": 1,
        "globalChannel": data.get("globalChannel", base["globalChannel"]),
        "globalModel": data.get("globalModel", base["globalModel"]),
        "helperChannel": data.get("helperChannel", base["helperChannel"]),
        "helperModel": data.get("helperModel", base["helperModel"]),
        "maxConcurrentJobs": data.get("maxConcurrentJobs", base["maxConcurrentJobs"]),
        "openaiTimeoutSeconds": data.get("openaiTimeoutSeconds", base["openaiTimeoutSeconds"]),
        "channels": {},
    }
    incoming = data.get("channels") or {}
    for cid in CHANNEL_IDS:
        entry = incoming.get(cid) or {}
        result["channels"][cid] = {
            "endpoint": entry.get("endpoint", base["channels"][cid]["endpoint"]),
            "model": entry.get("model", base["channels"][cid]["model"]),
        }
    return result


class SettingsService:
    def __init__(self, store: JsonStore):
        self.store = store

    def get(self) -> dict:
        data = self.store.read_document(SETTINGS_FILE, default_settings, validate_settings)
        normalized = _normalize_settings(data)
        if normalized != data:
            # 旧版本/缺字段：只在内存中补全；下次保存时落盘
            return normalized
        return data

    def update(self, payload: dict) -> dict:
        if not isinstance(payload, dict):
            raise AppError("INVALID_ARGUMENT", "设置请求无效", 400)
        current = self.get()
        candidate = copy.deepcopy(current)
        for field in ("globalChannel", "helperChannel"):
            if field in payload:
                candidate[field] = _require_channel(payload[field], "渠道")
        if "globalModel" in payload:
            candidate["globalModel"] = _require_text(payload["globalModel"], "默认模型", 256, allow_empty=True)
        if "helperModel" in payload:
            candidate["helperModel"] = _require_text(payload["helperModel"], "辅助模型", 256, allow_empty=True)
        if "maxConcurrentJobs" in payload:
            candidate["maxConcurrentJobs"] = _require_int_range(
                payload["maxConcurrentJobs"], "并发生成上限", MIN_CONCURRENT_JOBS, MAX_CONCURRENT_JOBS
            )
        if "openaiTimeoutSeconds" in payload:
            candidate["openaiTimeoutSeconds"] = _require_int_range(
                payload["openaiTimeoutSeconds"],
                "自定义 OpenAI 兼容生图超时",
                OPENAI_TIMEOUT_MIN_SECONDS,
                OPENAI_TIMEOUT_MAX_SECONDS,
            )
        if "channels" in payload:
            incoming = payload["channels"]
            if not isinstance(incoming, dict):
                raise AppError("INVALID_ARGUMENT", "渠道配置无效", 400)
            for cid, entry in incoming.items():
                if cid not in CHANNEL_IDS:
                    raise AppError("INVALID_CHANNEL", "未知渠道", 400)
                if not isinstance(entry, dict):
                    raise AppError("INVALID_ARGUMENT", "渠道配置无效", 400)
                if "endpoint" in entry:
                    candidate["channels"][cid]["endpoint"] = _require_text(
                        entry["endpoint"], "接口地址", 2048, allow_empty=True
                    )
                if "model" in entry:
                    candidate["channels"][cid]["model"] = _require_text(
                        entry["model"], "模型 ID", 256, allow_empty=True
                    )
        validate_settings(candidate)
        self.store.write_document(SETTINGS_FILE, candidate, validate_settings)
        return candidate


# ---------- Windows DPAPI ----------
def _dpapi():
    try:
        import win32crypt  # type: ignore
    except Exception:  # pragma: no cover - 仅非 Windows 或缺失 pywin32
        return None
    return win32crypt


def _entropy(channel: str) -> bytes:
    return ("ShengTuWorkbench:" + channel).encode("utf-8")


def is_dpapi_available() -> bool:
    return _dpapi() is not None


def protect_secret(plaintext: str, channel: str) -> str:
    win32crypt = _dpapi()
    if win32crypt is None:
        raise AppError("DPAPI_UNAVAILABLE", "当前环境不支持 Windows DPAPI，无法安全保存密钥", 500)
    encrypted = win32crypt.CryptProtectData(
        plaintext.encode("utf-8"), "ShengTuWorkbench", _entropy(channel), None, None, 0
    )
    return base64.b64encode(encrypted).decode("ascii")


def unprotect_secret(ciphertext: str, channel: str) -> str:
    win32crypt = _dpapi()
    if win32crypt is None:
        raise AppError("DPAPI_UNAVAILABLE", "当前环境不支持 Windows DPAPI，无法读取密钥", 500)
    try:
        _description, raw = win32crypt.CryptUnprotectData(
            base64.b64decode(ciphertext), _entropy(channel), None, None, 0
        )
    except Exception:
        raise AppError("SECRET_DECRYPT_FAILED", "密钥解密失败（可能由其他用户保存或密文损坏）", 500)
    return raw.decode("utf-8")


def validate_secrets(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") != 1:
        raise AppError("INVALID_SECRETS", "密钥文件结构无效", 400)
    protected = data.get("protected")
    if not isinstance(protected, dict):
        raise AppError("INVALID_SECRETS", "密钥文件结构无效", 400)
    for cid, value in protected.items():
        if cid not in CHANNEL_IDS or not isinstance(value, str):
            raise AppError("INVALID_SECRETS", "密钥文件包含无效条目", 400)


class SecretsService:
    def __init__(self, store: JsonStore):
        self.store = store

    def _load(self) -> dict:
        return self.store.read_document(
            SECRETS_FILE, lambda: {"version": 1, "protected": {}}, validate_secrets
        )

    def has_key(self, channel: str) -> bool:
        if channel not in CHANNEL_IDS:
            return False
        return bool(self._load()["protected"].get(channel))

    def has_keys(self) -> dict[str, bool]:
        protected = self._load()["protected"]
        return {cid: bool(protected.get(cid)) for cid in CHANNEL_IDS}

    def set_key(self, channel: str, api_key: str | None) -> dict[str, bool]:
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "未知渠道", 400)
        if api_key is not None and not isinstance(api_key, str):
            raise AppError("INVALID_ARGUMENT", "密钥格式无效", 400)
        key = (api_key or "").strip()
        if len(key) > 8192:
            raise AppError("INVALID_ARGUMENT", "密钥过长", 400)
        data = self._load()
        protected = dict(data.get("protected") or {})
        if key:
            protected[channel] = protect_secret(key, channel)
        else:
            protected.pop(channel, None)
        self.store.write_document(SECRETS_FILE, {"version": 1, "protected": protected}, validate_secrets)
        return self.has_keys()

    def get_key(self, channel: str) -> str:
        """仅内部使用（后续渠道适配器）；绝不通过 API 返回明文。"""
        if channel not in CHANNEL_IDS:
            raise AppError("INVALID_CHANNEL", "未知渠道", 400)
        ciphertext = self._load()["protected"].get(channel)
        if not ciphertext:
            return ""
        return unprotect_secret(ciphertext, channel)
