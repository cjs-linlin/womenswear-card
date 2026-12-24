"""T05/T06 测试：预设与分类 CRUD、资产上传/缩略图/改名/分类/删除。"""
from __future__ import annotations

import hashlib
from pathlib import Path

from fastapi.testclient import TestClient

from conftest import TEST_TOKEN, jpeg_bytes, png_bytes
from server.app import create_app


def test_default_state(client):
    state = client.get("/api/state").json()
    assert len(state["presets"]) == 5
    assert [p["name"] for p in state["presets"]] == ["平拍图", "细节近景拼图", "模特上身图", "特点讲解长图", "自由出图"]
    detail = next(p for p in state["presets"] if p["name"] == "细节近景拼图")
    assert detail["channelOverride"] == "volcengine"
    assert detail["modelOverride"] == "doubao-seedream-4-0"
    assert state["categories"] == ["模特资产", "背景/场景", "风格参考"]
    assert state["assets"] == []
    assert state["history"] == []
    assert state["settings"]["globalChannel"] == "openai_compat"
    assert state["dataDir"]


def test_preset_crud_with_custom_size(client):
    created = client.post(
        "/api/presets",
        json={"name": "白底精修", "prompt": "白底精修提示词", "size": "3000x2000", "channelOverride": "", "modelOverride": ""},
    )
    assert created.status_code == 200
    preset = created.json()["preset"]
    assert preset["size"] == "3000x2000"  # 自定义尺寸原样保留
    preset_id = preset["id"]

    updated = client.put(f"/api/presets/{preset_id}", json={"name": "白底精修图", "size": "2:1 自定义"})
    assert updated.status_code == 200
    assert updated.json()["preset"]["name"] == "白底精修图"
    assert updated.json()["preset"]["size"] == "2:1 自定义"
    assert updated.json()["preset"]["prompt"] == "白底精修提示词"  # 未提交字段保留

    presets = client.get("/api/presets").json()["presets"]
    assert len(presets) == 6
    assert any(p["id"] == preset_id for p in presets)

    deleted = client.delete(f"/api/presets/{preset_id}")
    assert deleted.status_code == 200
    assert len(client.get("/api/presets").json()["presets"]) == 5


def test_preset_validation_errors(client):
    cases = [
        {"name": "", "prompt": "", "size": "1:1"},
        {"name": "x" * 31, "prompt": "", "size": "1:1"},
        {"name": "ok", "prompt": "p", "size": ""},
        {"name": "ok", "prompt": "p", "size": "x" * 65},
        {"name": "ok", "prompt": "p", "size": "1:1", "channelOverride": "bad"},
        {"name": "ok", "prompt": "p", "size": "1:1", "modelOverride": "m" * 257},
    ]
    for payload in cases:
        response = client.post("/api/presets", json=payload)
        assert response.status_code == 400, payload
        assert response.json()["error"]["code"]
    missing = client.put("/api/presets/p-does-not-exist", json={"name": "x"})
    assert missing.status_code == 404


def test_presets_persist_across_restart(tmp_data_dir):
    app1 = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda p: None)
    with TestClient(app1) as c1:
        c1.headers.update({"X-ST-Token": TEST_TOKEN})
        c1.post("/api/presets", json={"name": "持久化预设", "prompt": "p", "size": "2048x2048"})
    app2 = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda p: None)
    with TestClient(app2) as c2:
        c2.headers.update({"X-ST-Token": TEST_TOKEN})
        names = [p["name"] for p in c2.get("/api/state").json()["presets"]]
        assert "持久化预设" in names


def test_categories_crud_and_slash_name(client):
    created = client.post("/api/categories", json={"name": "产品/细节"})
    assert created.status_code == 200
    assert "产品/细节" in created.json()["categories"]

    duplicate = client.post("/api/categories", json={"name": "产品/细节"})
    assert duplicate.status_code == 409

    renamed = client.post("/api/categories/rename", json={"oldName": "产品/细节", "newName": "产品细节"})
    assert renamed.status_code == 200
    assert "产品细节" in renamed.json()["categories"]
    assert "产品/细节" not in renamed.json()["categories"]

    deleted = client.post("/api/categories/delete", json={"name": "产品细节"})
    assert deleted.status_code == 200
    assert "产品细节" not in deleted.json()["categories"]


def test_category_rename_moves_assets_and_delete_blocked(client):
    uploaded = client.post(
        "/api/assets",
        data={"name": "模特 A", "category": "模特资产"},
        files={"file": ("model-a.png", png_bytes(), "image/png")},
    )
    assert uploaded.status_code == 200
    asset = uploaded.json()["asset"]

    blocked = client.post("/api/categories/delete", json={"name": "模特资产"})
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "CATEGORY_IN_USE"

    renamed = client.post("/api/categories/rename", json={"oldName": "模特资产", "newName": "模特"})
    assert renamed.status_code == 200
    assets = renamed.json()["assets"]
    assert assets[0]["category"] == "模特"
    assert asset["id"] == assets[0]["id"]


def test_asset_upload_image_serving_and_persistence(client, tmp_data_dir):
    raw = png_bytes(320, 200)
    response = client.post(
        "/api/assets",
        data={"name": "模特 B · 半身", "category": "模特资产"},
        files={"file": ("model-b.png", raw, "image/png")},
    )
    assert response.status_code == 200
    asset = response.json()["asset"]
    assert asset["name"] == "模特 B · 半身"
    assert asset["category"] == "模特资产"
    assert (asset["width"], asset["height"]) == (320, 200)
    assert asset["sha256"] == hashlib.sha256(raw).hexdigest()

    state = client.get("/api/state").json()
    assert len(state["assets"]) == 1

    original = client.get(f"/api/images/assets/{asset['id']}")
    assert original.status_code == 200
    assert original.content == raw
    assert original.headers["cache-control"].startswith("public")

    thumb = client.get(f"/api/thumbs/assets/{asset['id']}")
    assert thumb.status_code == 200
    assert thumb.headers["content-type"].startswith("image/jpeg")
    assert thumb.content[:2] == b"\xff\xd8"  # JPEG 魔数，缩略图独立生成

    # 重启后数据与图片文件仍在
    app2 = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda p: None)
    with TestClient(app2) as c2:
        c2.headers.update({"X-ST-Token": TEST_TOKEN})
        persisted = c2.get("/api/state").json()["assets"]
        assert len(persisted) == 1
        assert persisted[0]["id"] == asset["id"]
        assert c2.get(f"/api/images/assets/{asset['id']}").content == raw


def test_asset_jpeg_upload_and_default_name(client):
    response = client.post(
        "/api/assets",
        data={"name": "", "category": "背景/场景"},
        files={"file": ("studio shot.jpg", jpeg_bytes(), "image/jpeg")},
    )
    assert response.status_code == 200
    asset = response.json()["asset"]
    assert asset["name"] == "studio shot"
    assert asset["mediaType"] == "image/jpeg"


def test_asset_update_and_delete_moves_to_trash(client, app):
    uploaded = client.post(
        "/api/assets",
        data={"name": "待整理", "category": "模特资产"},
        files={"file": ("tmp.png", png_bytes(), "image/png")},
    ).json()["asset"]
    asset_id = uploaded["id"]
    original_path = app.state.store.data_dir / uploaded["file"]

    updated = client.patch(f"/api/assets/{asset_id}", json={"name": "街拍模特 A", "category": "风格参考"})
    assert updated.status_code == 200
    assert updated.json()["asset"]["name"] == "街拍模特 A"
    assert updated.json()["asset"]["category"] == "风格参考"
    bad = client.patch(f"/api/assets/{asset_id}", json={"category": "不存在"})
    assert bad.status_code == 400

    deleted = client.delete(f"/api/assets/{asset_id}")
    assert deleted.status_code == 200
    assert client.get("/api/state").json()["assets"] == []
    assert not original_path.exists()
    trashed = list(app.state.store.trash_dir.iterdir())
    assert any(asset_id in path.name for path in trashed)
    assert client.get(f"/api/images/assets/{asset_id}").status_code == 404


def test_asset_upload_rejections(client):
    not_image = client.post(
        "/api/assets",
        data={"name": "坏文件", "category": "模特资产"},
        files={"file": ("notes.txt", b"hello", "text/plain")},
    )
    assert not_image.status_code == 400
    assert not_image.json()["error"]["code"] == "INVALID_IMAGE"

    bad_category = client.post(
        "/api/assets",
        data={"name": "坏分类", "category": "不存在分类"},
        files={"file": ("a.png", png_bytes(), "image/png")},
    )
    assert bad_category.status_code == 400
    assert bad_category.json()["error"]["code"] == "CATEGORY_NOT_FOUND"

    long_name = client.post(
        "/api/assets",
        data={"name": "名" * 41, "category": "模特资产"},
        files={"file": ("a.png", png_bytes(), "image/png")},
    )
    assert long_name.status_code == 400
    # 失败请求不留下资产记录与文件
    assert client.get("/api/state").json()["assets"] == []


def test_image_endpoint_auth_via_cookie(raw_client):
    # 直接访问图片（无令牌）被拒绝
    assert raw_client.get("/api/images/assets/a-" + "0" * 32).status_code == 401
    # 打开首页后获得同源 HttpOnly 会话 Cookie，<img> 即可加载
    index = raw_client.get("/")
    assert index.status_code == 200
    assert f'window.__ST_TOKEN__ = "{TEST_TOKEN}";' in index.text
    assert "__ST_TOKEN_VALUE__" not in index.text
    cookie = raw_client.cookies.get("st_session")
    assert cookie == TEST_TOKEN
    # 用 Cookie 访问 API（GET）成功
    state = raw_client.get("/api/state")
    assert state.status_code == 200
