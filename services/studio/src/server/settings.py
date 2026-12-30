"""设置与密钥：settings.json（无明文密钥）与 secrets.json（DPAPI / Fernet 密文，权限 600）。"""
from __future__ import annotations

import base64
import copy
import os
from typing import Any

from .config import (
    CHANNEL_DEFAULTS,
    CHANNEL_IDS,
    CHANNEL_NAMES,
    DEFAULT_GLOBAL_CHANNEL,
    DEFAULT_GLOBAL_MODEL,
    DEFAULT_HELPER_CHANNEL,
    DEFAULT_HELPER_ENDPOINT,
    DEFAULT_HELPER_MODEL,
    DEFAULT_MAX_CONCURRENT_JOBS,
    DEFAULT_VISION_ENDPOINT,
    DEFAULT_VISION_MODEL,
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
VISION_SECRET_KEY = "vision"
SECRET_SCOPES = (*CHANNEL_IDS, VISION_SECRET_KEY)


def default_settings() -> dict:
    return {
        "version": 1,
        "globalChannel": DEFAULT_GLOBAL_CHANNEL,
        "globalModel": DEFAULT_GLOBAL_MODEL,
        "helperChannel": DEFAULT_HELPER_CHANNEL,
        "helperModel": DEFAULT_HELPER_MODEL,
        "helperEndpoint": DEFAULT_HELPER_ENDPOINT,
        "visionEndpoint": DEFAULT_VISION_ENDPOINT,
        "visionModel": DEFAULT_VISION_MODEL,
        "merchantFlatPresetId": "",
        "merchantModelPresetId": "",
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
    if "helperEndpoint" in data:
        _require_text(data["helperEndpoint"], "辅助接口地址", 2048, allow_empty=True)
    if "visionEndpoint" in data:
        _require_text(data["visionEndpoint"], "识图 AI 接口地址", 2048, allow_empty=True)
    if "visionModel" in data:
        _require_text(data["visionModel"], "识图 AI 模型", 256, allow_empty=True)
    if "merchantFlatPresetId" in data:
        _require_text(data["merchantFlatPresetId"], "商家端平拍预设", 128, allow_empty=True)
    if "merchantModelPresetId" in data:
        _require_text(data["merchantModelPresetId"], "商家端模特预设", 128, allow_empty=True)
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
        "helperEndpoint": data.get("helperEndpoint", base["helperEndpoint"]),
        "visionEndpoint": data.get("visionEndpoint", base["visionEndpoint"]),
        "visionModel": data.get("visionModel", base["visionModel"]),
        "merchantFlatPresetId": data.get("merchantFlatPresetId", base["merchantFlatPresetId"]),
        "merchantModelPresetId": data.get("merchantModelPresetId", base["merchantModelPresetId"]),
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
        if "helperEndpoint" in payload:
            candidate["helperEndpoint"] = _require_text(
                payload["helperEndpoint"], "辅助接口地址", 2048, allow_empty=True
            )
        if "visionEndpoint" in payload:
            candidate["visionEndpoint"] = _require_text(
                payload["visionEndpoint"], "识图 AI 接口地址", 2048, allow_empty=True
            )
        if "visionModel" in payload:
            candidate["visionModel"] = _require_text(
                payload["visionModel"], "识图 AI 模型", 256, allow_empty=True
            )
        if "merchantFlatPresetId" in payload:
            candidate["merchantFlatPresetId"] = _require_text(
                payload["merchantFlatPresetId"], "商家端平拍预设", 128, allow_empty=True
            )
        if "merchantModelPresetId" in payload:
            candidate["merchantModelPresetId"] = _require_text(
                payload["merchantModelPresetId"], "商家端模特预设", 128, allow_empty=True
            )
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


# ---------- 跨平台密钥加密：Windows DPAPI / Linux Fernet ----------
SECRET_SCHEMES = ("dpapi", "fernet")


def _dpapi():
    try:
        import win32crypt  # type: ignore
    except Exception:  # pragma: no cover - 仅非 Windows 或缺失 pywin32
        return None
    return win32crypt


def _fernet_module():
    try:
        from cryptography.fernet import Fernet, InvalidToken  # type: ignore
    except Exception:  # pragma: no cover - 未安装 cryptography
        return None, None
    return Fernet, InvalidToken


def secret_backend() -> str | None:
    """当前环境可用的密钥加密后端：Windows 优先 DPAPI，其他平台用 Fernet。"""
    if _dpapi() is not None:
        return "dpapi"
    fernet_cls, _invalid = _fernet_module()
    if fernet_cls is not None:
        return "fernet"
    return None


def is_dpapi_available() -> bool:
    return _dpapi() is not None


def is_secret_storage_available() -> bool:
    return secret_backend() is not None


def _entropy(channel: str) -> bytes:
    return ("ShengTuWorkbench:" + channel).encode("utf-8")


def _fernet():
    fernet_cls, _invalid = _fernet_module()
    if fernet_cls is None:
        raise AppError("SECRET_BACKEND_UNAVAILABLE", "当前环境缺少 cryptography，无法加密保存密钥", 500)
    key = os.environ.get("ST_SECRET_KEY", "").strip()
    if not key:
        raise AppError("SECRET_KEY_MISSING", "未配置 ST_SECRET_KEY，无法加密保存或读取密钥", 500)
    try:
        return fernet_cls(key.encode("ascii"))
    except Exception:
        raise AppError("SECRET_KEY_INVALID", "ST_SECRET_KEY 格式无效（需 Fernet 密钥：32 字节 urlsafe base64）", 500)


def protect_secret(plaintext: str, channel: str, *, backend: str | None = None) -> str:
    chosen = backend or secret_backend()
    if chosen == "dpapi":
        win32crypt = _dpapi()
        if win32crypt is None:
            raise AppError("DPAPI_UNAVAILABLE", "当前环境不支持 Windows DPAPI，无法安全保存密钥", 500)
        encrypted = win32crypt.CryptProtectData(
            plaintext.encode("utf-8"), "ShengTuWorkbench", _entropy(channel), None, None, 0
        )
        return base64.b64encode(encrypted).decode("ascii")
    if chosen == "fernet":
        # Fernet 令牌自带随机 IV 与完整性校验；按渠道派生不同上下文前缀，防止跨渠道混用。
        token = _fernet().encrypt((channel + "\0" + plaintext).encode("utf-8"))
        return token.decode("ascii")
    raise AppError("SECRET_BACKEND_UNAVAILABLE", "当前环境不支持可用的密钥加密后端", 500)


def unprotect_secret(ciphertext: str, channel: str, *, scheme: str = "dpapi") -> str:
    if scheme == "dpapi":
        win32crypt = _dpapi()
        if win32crypt is None:
            raise AppError("DPAPI_UNAVAILABLE", "当前环境不支持 Windows DPAPI，无法读取密钥", 500)
        try:
            _description, raw = win32crypt.CryptUnprotectData(
                base64.b64decode(ciphertext), _entropy(channel), None, None, 0
            )
            return raw.decode("utf-8")
        except Exception:
            raise AppError("SECRET_DECRYPT_FAILED", "密钥解密失败（可能由其他用户保存或密文损坏）", 500)
    if scheme == "fernet":
        fernet_cls, invalid_token = _fernet_module()
        if fernet_cls is None:
            raise AppError("SECRET_BACKEND_UNAVAILABLE", "当前环境缺少 cryptography，无法读取密钥", 500)
        try:
            raw = _fernet().decrypt(ciphertext.encode("ascii")).decode("utf-8")
        except Exception as exc:
            if invalid_token is not None and isinstance(exc, invalid_token):
                raise AppError("SECRET_DECRYPT_FAILED", "密钥解密失败（ST_SECRET_KEY 不匹配或密文损坏）", 500)
            raise AppError("SECRET_DECRYPT_FAILED", "密钥解密失败（密文损坏）", 500)
        prefix = channel + "\0"
        if not raw.startswith(prefix):
            raise AppError("SECRET_DECRYPT_FAILED", "密钥解密失败（渠道不匹配）", 500)
        return raw[len(prefix):]
    raise AppError("SECRET_DECRYPT_FAILED", "密钥加密方案不受支持", 500)


def _entry_scheme(entry: Any, version: int) -> str:
    if isinstance(entry, dict):
        return str(entry.get("scheme") or "")
    return "dpapi" if version == 1 else ""


def validate_secrets(data: Any) -> None:
    if not isinstance(data, dict) or data.get("version") not in (1, 2):
        raise AppError("INVALID_SECRETS", "密钥文件结构无效", 400)
    version = int(data["version"])
    protected = data.get("protected")
    if not isinstance(protected, dict):
        raise AppError("INVALID_SECRETS", "密钥文件结构无效", 400)
    for cid, value in protected.items():
        if cid not in SECRET_SCOPES:
            raise AppError("INVALID_SECRETS", "密钥文件包含无效条目", 400)
        if version == 1:
            if not isinstance(value, str):
                raise AppError("INVALID_SECRETS", "密钥文件条目无效", 400)
        else:
            # v2 新条目为 {scheme,value}；兼容旧版遗留的 DPAPI 明文字符串条目
            if isinstance(value, str):
                continue
            if not isinstance(value, dict) or value.get("scheme") not in SECRET_SCHEMES or not isinstance(value.get("value"), str):
                raise AppError("INVALID_SECRETS", "密钥文件条目无效", 400)


class SecretsService:
    def __init__(self, store: JsonStore):
        self.store = store

    def _load(self) -> dict:
        return self.store.read_document(
            SECRETS_FILE, lambda: {"version": 2, "protected": {}}, validate_secrets
        )

    def _read_entry(self, channel: str, value: Any) -> str:
        if isinstance(value, dict):
            return unprotect_secret(str(value.get("value") or ""), channel, scheme=str(value.get("scheme") or ""))
        # 旧版 secrets.json（v1 或 v2 中遗留的字符串条目）均为 DPAPI 密文
        return unprotect_secret(str(value), channel, scheme="dpapi")

    def has_key(self, channel: str) -> bool:
        if channel not in SECRET_SCOPES:
            return False
        return bool(self._load()["protected"].get(channel))

    def has_keys(self) -> dict[str, bool]:
        protected = self._load()["protected"]
        return {cid: bool(protected.get(cid)) for cid in CHANNEL_IDS}

    def set_key(self, channel: str, api_key: str | None) -> dict[str, bool]:
        if channel not in SECRET_SCOPES:
            raise AppError("INVALID_CHANNEL", "未知密钥范围", 400)
        if api_key is not None and not isinstance(api_key, str):
            raise AppError("INVALID_ARGUMENT", "密钥格式无效", 400)
        key = (api_key or "").strip()
        if len(key) > 8192:
            raise AppError("INVALID_ARGUMENT", "密钥过长", 400)
        data = self._load()
        protected = dict(data.get("protected") or {})
        if key:
            backend = secret_backend()
            if backend is None:
                raise AppError("SECRET_BACKEND_UNAVAILABLE", "当前环境不支持可用的密钥加密后端", 500)
            protected[channel] = {"scheme": backend, "value": protect_secret(key, channel, backend=backend)}
        else:
            protected.pop(channel, None)
        self.store.write_document(
            SECRETS_FILE, {"version": 2, "protected": protected}, validate_secrets, mode=0o600
        )
        return self.has_keys()

    def get_key(self, channel: str) -> str:
        """仅内部使用（后续渠道适配器）；绝不通过 API 返回明文。"""
        if channel not in SECRET_SCOPES:
            raise AppError("INVALID_CHANNEL", "未知密钥范围", 400)
        data = self._load()
        value = data["protected"].get(channel)
        if not value:
            return ""
        return self._read_entry(channel, value)
