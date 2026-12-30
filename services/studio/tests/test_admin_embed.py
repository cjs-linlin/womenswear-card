"""云端内嵌改造测试：子路径、内部令牌鉴权、iframe 安全头、跨平台密钥与两个内部接口。"""
from __future__ import annotations

import json
import os
import uuid
from datetime import datetime, timezone

import httpx
import pytest
from fastapi.testclient import TestClient

from conftest import TEST_TOKEN, jpeg_bytes, png_bytes
from server import settings as settings_mod
from server.app import create_app
from server.config import normalize_base_path
from server.errors import AppError
from server.prompt_ai import PromptAiClient, build_chat_endpoint, parse_name_content, prepare_image_data_url
from server.settings import SecretsService, SettingsService, default_settings, is_dpapi_available, protect_secret, validate_settings
from server.store import JsonStore

CLOUD_TOKEN = "cloud-internal-token-0123456789"
BASE = "/admin/studio"


def _client(app):
    return TestClient(app)


def _seed_generated(app, *, color=(190, 150, 120)):
    history_id = "h-" + uuid.uuid4().hex
    image_meta = app.state.store.save_image(history_id, png_bytes(80, 60, color=color))
    item = {
        "id": history_id,
        "sessionId": "",
        "kind": "generated",
        "presetId": "p-flat",
        "presetName": "平拍图",
        "presetDeleted": False,
        "prompt": "生成正面平拍图",
        "size": "1:1",
        "channelId": "openai_compat",
        "channelName": "自定义 OpenAI 兼容",
        "model": "gpt-image-2",
        "explicitChannelOverride": "",
        "explicitModelOverride": "",
        "refs": [],
        **image_meta,
        "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    return app.state.history_service.append_item(item)


def test_normalize_base_path():
    assert normalize_base_path("") == ""
    assert normalize_base_path("/") == ""
    assert normalize_base_path("/admin/studio/") == "/admin/studio"
    assert normalize_base_path("admin/studio") == "/admin/studio"
    for bad in ("https://x/admin", "/admin/../x", "/a?b=1", "/a\\b"):
        with pytest.raises(ValueError):
            normalize_base_path(bad)


def test_cloud_mode_requires_internal_token(tmp_path):
    with pytest.raises(RuntimeError):
        create_app(data_dir=tmp_path, cloud_mode=True, internal_token="")
    with pytest.raises(RuntimeError):
        create_app(data_dir=tmp_path, cloud_mode=True, internal_token="too-short")


def test_cloud_base_path_auth_and_headers(tmp_path):
    app = create_app(data_dir=tmp_path, cloud_mode=True, internal_token=CLOUD_TOKEN, base_path="/admin/studio/")
    with _client(app) as client:
        auth = {"X-Studio-Internal-Token": CLOUD_TOKEN}
        # 公开探活（按 base path）
        assert client.get(BASE + "/healthz").status_code == 200
        assert client.get(BASE + "/healthz", headers={"X-Studio-Internal-Token": "wrong"}).status_code == 200
        # 其余路径无令牌一律 401（页面 / 静态 / API）
        for path in (BASE + "/", BASE + "/static/tokens.css", BASE + "/static/js/app.js", BASE + "/api/state",
                     BASE + "/api/images/history/h-" + "0" * 32, "/healthz"):
            assert client.get(path).status_code == 401, path
        assert client.get(BASE + "/api/state", headers={"X-Studio-Internal-Token": "wrong"}).status_code == 401

        # 带令牌：页面与静态资源可用，且不注入页面令牌、不下发 Cookie
        page = client.get(BASE + "/", headers=auth)
        assert page.status_code == 200
        assert '__ST_BASE_PATH__ = "/admin/studio";' in page.text
        assert '__ST_TOKEN__ = "";' in page.text
        assert "st_session" not in page.cookies
        assert "set-cookie" not in {k.lower() for k in page.headers.keys()}
        assert "frame-ancestors 'self'" in page.headers.get("content-security-policy", "")
        assert "x-frame-options" not in {k.lower() for k in page.headers.keys()}
        assert page.headers.get("x-content-type-options") == "nosniff"
        assert client.get(BASE + "/static/js/app.js", headers=auth).status_code == 200
        assert client.get(BASE + "/static/js/api.js", headers=auth).status_code == 200

        # base 无尾斜杠重定向到带斜杠
        redirect = client.get(BASE, headers=auth, follow_redirects=False)
        assert redirect.status_code == 307 and redirect.headers["location"] == BASE + "/"

        # 状态：云端模式、数据目录不暴露、密钥后端信息
        state = client.get(BASE + "/api/state", headers=auth).json()
        assert state["cloudMode"] is True and state["basePath"] == BASE and state["dataDir"] == ""
        assert "secretsAvailable" in state and "secretBackend" in state

        # 云端不限制本机 Origin（由前置 card-serve 决定来源）
        assert client.get(BASE + "/api/state", headers={**auth, "Origin": "https://card.zisen.work"}).status_code == 200
        # Cookie 不能替代内部令牌
        assert client.get(BASE + "/api/state", headers={"Cookie": "st_session=" + TEST_TOKEN}).status_code == 401
        # 云端不支持打开服务器数据目录
        denied = client.post(BASE + "/api/data/open-directory", headers=auth)
        assert denied.status_code == 403 and denied.json()["error"]["code"] == "CLOUD_MODE_UNSUPPORTED"


def test_local_mode_unchanged_and_frame_header(tmp_path):
    app = create_app(data_dir=tmp_path, token=TEST_TOKEN, base_path="")
    with _client(app) as client:
        page = client.get("/")
        assert page.status_code == 200
        assert f'window.__ST_TOKEN__ = "{TEST_TOKEN}";' in page.text
        assert '__ST_BASE_PATH__ = "";' in page.text
        assert "st_session" in page.cookies
        assert "frame-ancestors 'self'" in page.headers.get("content-security-policy", "")
        client.cookies.clear()
        assert client.get("/static/tokens.css", headers={"X-ST-Token": TEST_TOKEN}).status_code == 200
        assert client.get("/api/state").status_code == 401
        assert client.get("/api/state", headers={"X-ST-Token": TEST_TOKEN}).status_code == 200


def test_helper_endpoint_setting_default_and_persist(tmp_path):
    store = JsonStore(tmp_path)
    service = SettingsService(store)
    assert service.get()["helperEndpoint"] == "https://api.openai.com/v1"
    assert default_settings()["helperEndpoint"] == "https://api.openai.com/v1"
    updated = service.update({"helperEndpoint": "https://helper.example.com/v1"})
    assert updated["helperEndpoint"] == "https://helper.example.com/v1"
    assert SettingsService(JsonStore(tmp_path)).get()["helperEndpoint"] == "https://helper.example.com/v1"
    # 旧版 settings.json 缺少 helperEndpoint 时读取补默认值
    legacy = default_settings()
    legacy.pop("helperEndpoint")
    validate_settings(legacy)
    store.write_document("settings.json", legacy, validate_settings)
    assert SettingsService(JsonStore(tmp_path)).get()["helperEndpoint"] == "https://api.openai.com/v1"
    with pytest.raises(AppError) as excinfo:
        service.update({"helperEndpoint": "x" * 2049})
    assert excinfo.value.code == "INVALID_ARGUMENT"


def test_fernet_secret_backend_roundtrip_permissions_and_errors(tmp_path, monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setattr(settings_mod, "_dpapi", lambda: None)
    key = Fernet.generate_key().decode()
    monkeypatch.setenv("ST_SECRET_KEY", key)
    directory = tmp_path / "data"
    store = JsonStore(directory)
    secrets = SecretsService(store)
    assert settings_mod.secret_backend() == "fernet"
    assert settings_mod.is_secret_storage_available() is True
    assert secrets.has_key("volcengine") is False

    secrets.set_key("volcengine", "ark-secret-123456")
    path = store.json_dir / "secrets.json"
    raw = path.read_text(encoding="utf-8")
    assert "ark-secret-123456" not in raw
    payload = json.loads(raw)
    entry = payload["protected"]["volcengine"]
    assert payload["version"] == 2 and entry["scheme"] == "fernet" and entry["value"] != "ark-secret-123456"
    if os.name != "nt":
        assert path.stat().st_mode & 0o777 == 0o600

    reopened = SecretsService(JsonStore(directory))
    assert reopened.has_key("volcengine") is True
    assert reopened.get_key("volcengine") == "ark-secret-123456"
    assert reopened.has_keys()["volcengine"] is True

    # 换主密钥后无法解密
    monkeypatch.setenv("ST_SECRET_KEY", Fernet.generate_key().decode())
    with pytest.raises(AppError) as excinfo:
        reopened.get_key("volcengine")
    assert excinfo.value.code == "SECRET_DECRYPT_FAILED"

    # 未配置主密钥时拒绝保存，且不落盘明文
    monkeypatch.delenv("ST_SECRET_KEY", raising=False)
    fresh = SecretsService(JsonStore(tmp_path / "fresh"))
    with pytest.raises(AppError) as excinfo:
        fresh.set_key("openai_compat", "sk-must-not-save")
    assert excinfo.value.code == "SECRET_KEY_MISSING"
    assert not (tmp_path / "fresh" / "data" / "secrets.json").exists()


@pytest.mark.skipif(not is_dpapi_available(), reason="需要 Windows DPAPI（win32crypt）")
def test_legacy_v1_dpapi_secrets_file_still_reads(tmp_path):
    store = JsonStore(tmp_path)
    cipher = protect_secret("sk-legacy-dpapi-key", "openai_compat")
    store.write_document(
        "secrets.json",
        {"version": 1, "protected": {"openai_compat": cipher}},
        settings_mod.validate_secrets,
    )
    secrets = SecretsService(JsonStore(tmp_path))
    assert secrets.get_key("openai_compat") == "sk-legacy-dpapi-key"
    # 在 v1 文件上再写入新 Key：旧条目保留并可读，新条目为 v2 结构
    secrets.set_key("volcengine", "ark-new-v2-key")
    assert secrets.get_key("openai_compat") == "sk-legacy-dpapi-key"
    assert secrets.get_key("volcengine") == "ark-new-v2-key"
    payload = json.loads((store.json_dir / "secrets.json").read_text(encoding="utf-8"))
    assert payload["version"] == 2 and payload["protected"]["volcengine"]["scheme"] == "dpapi"


def test_ai_garment_name_api_local_and_cloud(tmp_path, monkeypatch):
    from cryptography.fernet import Fernet
    # Linux/容器环境无 DPAPI 时使用 Fernet（Windows 仍优先 DPAPI）
    monkeypatch.setenv("ST_SECRET_KEY", Fernet.generate_key().decode())
    captured: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append({"url": str(request.url), "auth": request.headers.get("authorization"), "body": body})
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"name": "V 领绞花针织开衫", "sellingPoint": "细腻绞花肌理，温柔显瘦"}'}}]},
        )

    transport = httpx.MockTransport(handler)
    app = create_app(
        data_dir=tmp_path / "local" / "data",
        token=TEST_TOKEN,
        prompt_ai_client=PromptAiClient(transport),
    )
    with _client(app) as client:
        headers = {"X-ST-Token": TEST_TOKEN}
        assert client.put(
            "/api/settings",
            headers=headers,
            json={"helperEndpoint": "https://helper.example.com/v1", "helperModel": "gpt-4o-mini", "helperChannel": "openai_compat"},
        ).status_code == 200
        assert client.put(
            "/api/secrets", headers=headers, json={"channel": "openai_compat", "apiKey": "sk-helper-test-secret-123"}
        ).status_code == 200

        item = _seed_generated(app)
        # JSON 引用历史成片
        response = client.post("/api/ai/garment-name", headers=headers, json={"historyId": item["id"]})
        assert response.status_code == 200, response.text
        body = response.json()
        assert body["ok"] is True and body["name"] == "V 领绞花针织开衫" and body["sellingPoint"] == "细腻绞花肌理，温柔显瘦"
        assert isinstance(body["elapsedMs"], int)
        assert captured[-1]["url"] == "https://helper.example.com/v1/chat/completions"
        assert captured[-1]["auth"] == "Bearer sk-helper-test-secret-123"
        sent = captured[-1]["body"]
        assert sent["model"] == "gpt-4o-mini"
        assert sent["response_format"] == {"type": "json_object"}
        image_part = sent["messages"][0]["content"][1]
        assert image_part["type"] == "image_url"
        assert image_part["image_url"]["url"].startswith("data:image/jpeg;base64,")

        # multipart 上传
        response = client.post(
            "/api/ai/garment-name",
            headers=headers,
            files={"file": ("garment.png", png_bytes(64, 48), "image/png")},
        )
        assert response.status_code == 200, response.text
        assert response.json()["name"] == "V 领绞花针织开衫"

        # 错误输入
        assert client.post("/api/ai/garment-name", headers=headers, json={}).status_code == 400
        assert client.post("/api/ai/garment-name", headers=headers, json={"historyId": "bad"}).status_code == 400
        assert client.post("/api/ai/garment-name", headers=headers, json={"historyId": "h-" + "0" * 32}).status_code == 404
        assert client.post("/api/ai/garment-name", headers={**headers, "Content-Type": "text/plain"}, content=b"x").status_code == 400
        bad_image = client.post(
            "/api/ai/garment-name",
            headers=headers,
            files={"file": ("bad.png", b"not-an-image", "image/png")},
        )
        assert bad_image.status_code == 400

        # 未配置辅助 Key → 400 KEY_MISSING
        client.put("/api/secrets", headers=headers, json={"channel": "openai_compat", "apiKey": ""})
        no_key = client.post("/api/ai/garment-name", headers=headers, files={"file": ("a.png", png_bytes(), "image/png")})
        assert no_key.status_code == 400 and no_key.json()["error"]["code"] == "KEY_MISSING"

        # 日志不含 Key
        log = (app.state.store.logs_dir / "app.log").read_text(encoding="utf-8")
        assert "sk-helper-test-secret-123" not in log

    # 云端：无内部令牌 401，带令牌可调用
    cloud_app = create_app(
        data_dir=tmp_path / "cloud" / "data",
        cloud_mode=True,
        internal_token=CLOUD_TOKEN,
        base_path=BASE,
        prompt_ai_client=PromptAiClient(transport),
    )
    with _client(cloud_app) as client:
        auth = {"X-Studio-Internal-Token": CLOUD_TOKEN}
        assert client.put(BASE + "/api/settings", headers=auth, json={"helperEndpoint": "https://helper.example.com/v1", "helperModel": "m"}).status_code == 200
        assert client.put(BASE + "/api/secrets", headers=auth, json={"channel": "openai_compat", "apiKey": "sk-cloud-helper"}).status_code == 200
        assert client.post(BASE + "/api/ai/garment-name", files={"file": ("a.png", png_bytes(), "image/png")}).status_code == 401
        ok = client.post(BASE + "/api/ai/garment-name", headers=auth, files={"file": ("a.png", png_bytes(), "image/png")})
        assert ok.status_code == 200 and ok.json()["name"] == "V 领绞花针织开衫"


def test_prompt_ai_unit_validation():
    assert build_chat_endpoint("https://api.example.com/v1/") == "https://api.example.com/v1/chat/completions"
    assert build_chat_endpoint("https://api.example.com/v1/chat/completions") == "https://api.example.com/v1/chat/completions"
    for bad in ("", "ftp://x/v1", "not a url"):
        with pytest.raises(AppError):
            build_chat_endpoint(bad)
    assert parse_name_content('```json\n{"name":"百褶半裙","sellingPoint":"垂坠显瘦"}\n```') == {"name": "百褶半裙", "sellingPoint": "垂坠显瘦"}
    assert parse_name_content('{"garment_name":"针织开衫","selling_point":"柔软亲肤"}')["sellingPoint"] == "柔软亲肤"
    with pytest.raises(AppError):
        parse_name_content('{"name":"只有名称"}')
    with pytest.raises(AppError):
        parse_name_content("plain text")
    url = prepare_image_data_url(png_bytes(2048, 1024), max_edge=1024)
    assert url.startswith("data:image/jpeg;base64,")
    import base64
    from io import BytesIO
    from PIL import Image
    with Image.open(BytesIO(base64.b64decode(url.split(",", 1)[1]))) as im:
        assert im.size == (1024, 512) and im.format == "JPEG"
    with pytest.raises(AppError):
        prepare_image_data_url(b"not an image")


def test_internal_outputs_list_and_image_read_cloud(tmp_path):
    app = create_app(data_dir=tmp_path, cloud_mode=True, internal_token=CLOUD_TOKEN, base_path=BASE)
    generated = _seed_generated(app, color=(200, 100, 50))
    imported = app.state.history_service.create_imported(jpeg_bytes(120, 90))
    with _client(app) as client:
        auth = {"X-Studio-Internal-Token": CLOUD_TOKEN}
        assert client.get(BASE + "/api/internal/outputs").status_code == 401

        all_resp = client.get(BASE + "/api/internal/outputs?kind=all&limit=10&offset=0", headers=auth)
        assert all_resp.status_code == 200, all_resp.text
        body = all_resp.json()
        assert body["ok"] is True and body["total"] == 2 and body["kind"] == "all"
        kinds = {item["kind"] for item in body["items"]}
        assert kinds == {"generated", "imported"}
        by_kind = {item["kind"]: item for item in body["items"]}
        gen = by_kind["generated"]
        assert gen["id"] == generated["id"] and gen["presetName"] == "平拍图"
        assert gen["width"] == 80 and gen["height"] == 60 and gen["byteLength"] > 0 and gen["sha256"]
        assert gen["imageUrl"] == BASE + f"/api/internal/outputs/{generated['id']}/image"
        assert gen["thumbUrl"] == BASE + f"/api/internal/outputs/{generated['id']}/image?variant=thumb"
        assert by_kind["imported"]["id"] == imported["id"] and by_kind["imported"]["presetName"] == "导入原图"

        # kind 过滤与分页
        only_generated = client.get(BASE + "/api/internal/outputs?kind=generated", headers=auth).json()
        assert only_generated["total"] == 1 and only_generated["items"][0]["id"] == generated["id"]
        page = client.get(BASE + "/api/internal/outputs?kind=all&limit=1&offset=1", headers=auth).json()
        assert page["total"] == 2 and page["limit"] == 1 and page["offset"] == 1 and len(page["items"]) == 1
        for bad in ("kind=nope", "limit=0", "offset=-1"):
            assert client.get(BASE + "/api/internal/outputs?" + bad, headers=auth).status_code == 400, bad

        # 原图与缩略图读取
        original = client.get(gen["imageUrl"], headers=auth)
        assert original.status_code == 200 and original.headers["content-type"] == "image/png"
        assert original.content.startswith(b"\x89PNG")
        thumb = client.get(BASE + f"/api/internal/outputs/{generated['id']}/image?variant=thumb", headers=auth)
        assert thumb.status_code == 200 and thumb.headers["content-type"] == "image/jpeg"
        assert client.get(BASE + f"/api/internal/outputs/{generated['id']}/image?variant=big", headers=auth).status_code == 400
        assert client.get(BASE + "/api/internal/outputs/h-" + "0" * 32 + "/image", headers=auth).status_code == 404
        assert client.get(gen["imageUrl"]).status_code == 401


def test_frontend_relative_assets_and_base_path_injection():
    from pathlib import Path
    root = Path(__file__).resolve().parents[1]
    html = (root / "src" / "static" / "index.html").read_text(encoding="utf-8")
    assert 'href="./static/tokens.css"' in html and 'href="./static/styles.css"' in html
    assert 'src="./static/js/app.js"' in html
    assert "__ST_BASE_PATH_VALUE__" in html
    api_js = (root / "src" / "static" / "js" / "api.js").read_text(encoding="utf-8")
    assert "__ST_BASE_PATH__" in api_js and "withBase(" in api_js
