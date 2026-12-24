"""T04 测试：设置读写、DPAPI 密钥（不回显/不进日志）、数据目录入口。"""
from __future__ import annotations

import json

import pytest

from server.errors import AppError
from server.settings import (
    SecretsService,
    SettingsService,
    default_settings,
    is_dpapi_available,
    protect_secret,
    unprotect_secret,
    validate_settings,
)
from server.store import JsonStore

pytestmark = pytest.mark.skipif(not is_dpapi_available(), reason="需要 Windows DPAPI（win32crypt）")

SECRET = "sk-test-super-secret-value-123456"


def test_default_settings_shape():
    settings = default_settings()
    validate_settings(settings)
    assert settings["globalChannel"] == "openai_compat"
    assert settings["maxConcurrentJobs"] == 3
    assert settings["openaiTimeoutSeconds"] == 360
    assert set(settings["channels"].keys()) == {"openai_compat", "volcengine", "minimax", "siliconflow"}


def test_concurrency_and_timeout_settings_validation_and_persistence(tmp_path):
    store = JsonStore(tmp_path)
    service = SettingsService(store)
    # 边界值合法并可持久化
    updated = service.update({"maxConcurrentJobs": 1, "openaiTimeoutSeconds": 60})
    assert updated["maxConcurrentJobs"] == 1 and updated["openaiTimeoutSeconds"] == 60
    updated = service.update({"maxConcurrentJobs": 4, "openaiTimeoutSeconds": 600})
    reopened = SettingsService(JsonStore(tmp_path)).get()
    assert reopened["maxConcurrentJobs"] == 4 and reopened["openaiTimeoutSeconds"] == 600
    # 越界 / 非整数 / bool 均拒绝
    for bad in (0, 5, -1, "3", 2.5, True, None):
        with pytest.raises(AppError) as excinfo:
            service.update({"maxConcurrentJobs": bad})
        assert excinfo.value.code == "INVALID_ARGUMENT", bad
    for bad in (59, 601, "360", 360.5, False):
        with pytest.raises(AppError) as excinfo:
            service.update({"openaiTimeoutSeconds": bad})
        assert excinfo.value.code == "INVALID_ARGUMENT", bad
    # 旧版 settings.json（缺少新字段）读取时自动补默认值
    legacy = default_settings()
    legacy.pop("maxConcurrentJobs")
    legacy.pop("openaiTimeoutSeconds")
    validate_settings(legacy)  # 缺失字段不报错
    store.write_document("settings.json", legacy, validate_settings)
    loaded = SettingsService(JsonStore(tmp_path)).get()
    assert loaded["maxConcurrentJobs"] == 3 and loaded["openaiTimeoutSeconds"] == 360
    # 落盘的旧文件被破坏性数值仍会被校验拒绝
    broken = default_settings()
    broken["maxConcurrentJobs"] = 9
    with pytest.raises(AppError):
        validate_settings(broken)


def test_dpapi_roundtrip_and_wrong_channel_entropy():
    cipher = protect_secret(SECRET, "openai_compat")
    assert SECRET not in cipher
    assert unprotect_secret(cipher, "openai_compat") == SECRET
    with pytest.raises(AppError) as excinfo:
        unprotect_secret(cipher, "volcengine")
    assert excinfo.value.code == "SECRET_DECRYPT_FAILED"


def test_secrets_file_never_contains_plaintext(tmp_path):
    store = JsonStore(tmp_path)
    secrets = SecretsService(store)
    assert secrets.has_key("openai_compat") is False
    secrets.set_key("openai_compat", SECRET)
    raw = (store.json_dir / "secrets.json").read_text(encoding="utf-8")
    assert SECRET not in raw
    payload = json.loads(raw)
    assert set(payload["protected"].keys()) == {"openai_compat"}
    assert payload["protected"]["openai_compat"] != SECRET
    # 重新创建服务（模拟重启）仍可解密
    reopened = SecretsService(JsonStore(tmp_path))
    assert reopened.has_key("openai_compat") is True
    assert reopened.get_key("openai_compat") == SECRET
    # 清空密钥
    reopened.set_key("openai_compat", "")
    assert reopened.has_key("openai_compat") is False


def test_settings_service_update_and_persist(tmp_path):
    store = JsonStore(tmp_path)
    service = SettingsService(store)
    updated = service.update(
        {
            "globalChannel": "volcengine",
            "globalModel": "custom-model-x",
            "channels": {"openai_compat": {"endpoint": "https://relay.example.com/v1", "model": "tt-image-2.6"}},
        }
    )
    assert updated["globalChannel"] == "volcengine"
    assert updated["channels"]["openai_compat"]["model"] == "tt-image-2.6"
    reopened = SettingsService(JsonStore(tmp_path)).get()
    assert reopened["globalChannel"] == "volcengine"
    assert reopened["channels"]["openai_compat"]["endpoint"] == "https://relay.example.com/v1"
    with pytest.raises(AppError) as excinfo:
        service.update({"globalChannel": "unknown"})
    assert excinfo.value.code == "INVALID_CHANNEL"


def test_state_hides_secrets(client, app):
    response = client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": SECRET})
    assert response.status_code == 200
    assert response.json() == {"hasKey": {"openai_compat": True, "volcengine": False, "minimax": False, "siliconflow": False}}
    state = client.get("/api/state").json()
    assert state["settings"]["hasKey"]["openai_compat"] is True
    text = json.dumps(state, ensure_ascii=False)
    assert SECRET not in text
    assert "protected" not in text
    log = (app.state.store.logs_dir / "app.log").read_text(encoding="utf-8")
    assert SECRET not in log


def test_settings_api_and_open_data_directory(client, app, opened_paths, tmp_data_dir):
    response = client.put(
        "/api/settings",
        json={"globalChannel": "minimax", "helperModel": "deepseek-chat", "maxConcurrentJobs": 2, "openaiTimeoutSeconds": 420},
    )
    assert response.status_code == 200
    data = response.json()["settings"]
    assert data["globalChannel"] == "minimax"
    assert data["helperModel"] == "deepseek-chat"
    assert data["maxConcurrentJobs"] == 2
    assert data["openaiTimeoutSeconds"] == 420
    # /api/state 的 settings 同样暴露这两个配置项
    state_settings = client.get("/api/state").json()["settings"]
    assert state_settings["maxConcurrentJobs"] == 2 and state_settings["openaiTimeoutSeconds"] == 420
    bad = client.put("/api/settings", json={"maxConcurrentJobs": 5})
    assert bad.status_code == 400
    bad = client.put("/api/settings", json={"openaiTimeoutSeconds": 600.5})
    assert bad.status_code == 400

    opened = client.post("/api/data/open-directory")
    assert opened.status_code == 200
    body = opened.json()
    assert body["opened"] is True
    assert body["path"] == str(tmp_data_dir)
    assert opened_paths == [str(tmp_data_dir)]


def test_open_directory_failure_reported(app, client):
    def broken(_path):
        raise OSError("no explorer")

    app.state.open_directory = broken
    response = client.post("/api/data/open-directory")
    assert response.status_code == 500
    assert response.json()["error"]["code"] == "OPEN_DIRECTORY_FAILED"


def test_auth_required(raw_client):
    assert raw_client.get("/api/health").status_code == 200
    assert raw_client.get("/api/state").status_code == 401
    bad = raw_client.get("/api/state", headers={"X-ST-Token": "wrong-token"})
    assert bad.status_code == 401
    cross = raw_client.get("/api/state", headers={"X-ST-Token": "test-session-token-0123456789", "Origin": "https://evil.example"})
    assert cross.status_code == 403
