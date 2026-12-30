"""视频抽帧 / AI 挑图 / 抽帧包 / 独立识图 AI 配置测试。"""
from __future__ import annotations

import base64
import inspect
import io
import json
import os
import time

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from conftest import TEST_TOKEN, png_bytes
from server import settings as settings_mod
from server.app import create_app
from server.config import FRAME_THUMB_EDGE, FRAME_THUMB_QUALITY, MAX_VIDEO_BYTES, VISION_TIMEOUT_SECONDS
from server.prompt_ai import (
    FRAME_CATEGORIES,
    NAME_CATEGORY_MIN_CONFIDENCE,
    PICK_MAX_TOKENS,
    PromptAiClient,
    build_models_endpoint,
    parse_garment_categories,
    parse_name_content,
    parse_pick_content,
)

CLOUD_TOKEN = "cloud-internal-token-0123456789"
BASE = "/admin/studio"
VISION_KEY = "sk-vision-test-secret-0123456789"


@pytest.fixture(autouse=True)
def _fernet_secret_env(monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setattr(settings_mod, "_dpapi", lambda: None)
    monkeypatch.setenv("ST_SECRET_KEY", Fernet.generate_key().decode())


@pytest.fixture(scope="module")
def test_video_bytes(tmp_path_factory) -> bytes:
    """生成 24 帧（10fps，960×540）测试视频：偶数帧模糊、奇数帧清晰，便于验证清晰度选帧。"""
    path = tmp_path_factory.mktemp("video") / "test.mp4"
    width, height = 960, 540
    sharp = np.full((height, width, 3), 150, dtype=np.uint8)
    sharp[::8, :, :] = 40
    sharp[:, ::8, :] = 40
    sharp[::16, :, 0] = 240
    sharp[:, ::16, 2] = 240
    blurred = cv2.GaussianBlur(sharp, (21, 21), 0)
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 10.0, (width, height))
    assert writer.isOpened()
    for index in range(24):
        frame = sharp if index % 2 == 1 else blurred
        writer.write(frame)
    writer.release()
    data = path.read_bytes()
    assert len(data) > 1000
    return data


def make_client(tmp_path, *, transport=None, cloud=False):
    app = create_app(
        data_dir=tmp_path / ("cloud-data" if cloud else "local-data"),
        token=TEST_TOKEN,
        cloud_mode=cloud,
        internal_token=CLOUD_TOKEN if cloud else None,
        base_path=BASE if cloud else "",
        prompt_ai_client=PromptAiClient(transport) if transport is not None else None,
    )
    client = TestClient(app)
    headers = {"X-Studio-Internal-Token": CLOUD_TOKEN} if cloud else {"X-ST-Token": TEST_TOKEN}
    client.headers.update(headers)
    return app, client


def extract_video(client, video_bytes: bytes, *, prefix="", target=12, filename="test.mp4"):
    return client.post(
        f"{prefix}/api/video-frames/extract?targetFrames={target}&filename={filename}",
        headers={"Content-Type": "video/mp4"},
        content=video_bytes,
    )


def make_pick_transport(captured: list[dict], *, content: str | None = None):
    default_content = json.dumps(
        {
            "picks": [
                {"index": 1, "category": "正面", "reason": "正面完整清晰"},
                {"index": 3, "category": "背面全景", "reason": "背面版型完整"},
                {"index": 5, "category": "面料纹理", "reason": "纹理清晰"},
                {"index": 7, "category": "工艺细节", "reason": "工艺细节清楚"},
                {"index": 9, "category": "正面全景", "reason": "正面光影均匀"},
                {"index": 11, "category": "细节", "reason": "细节可辨"},
                {"index": 13, "category": "面料", "reason": "超过六张应截断"},
            ],
            "garmentPrompt": "米白色针织开衫，圆领长袖，绞花纹理，版型宽松。",
        },
        ensure_ascii=False,
    )

    def handler(request: httpx.Request) -> httpx.Response:
        payload = json.loads(request.content.decode("utf-8"))
        captured.append({"url": str(request.url), "auth": request.headers.get("authorization"), "body": payload})
        return httpx.Response(200, json={"choices": [{"message": {"content": content or default_content}}]})

    return httpx.MockTransport(handler)


def test_vision_settings_and_secret_never_exposed(tmp_path):
    app, client = make_client(tmp_path)
    with client:
        settings = client.get("/api/settings").json()
        assert settings["visionEndpoint"] == "" and settings["visionModel"] == ""
        assert settings["hasVisionApiKey"] is False

        updated = client.put(
            "/api/settings",
            json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-model-1"},
        )
        assert updated.status_code == 200, updated.text
        data = updated.json()["settings"]
        assert data["visionEndpoint"] == "https://vision.example.com/v1"
        assert data["visionModel"] == "vision-model-1"
        assert data["hasVisionApiKey"] is False

        saved = client.put("/api/vision/key", json={"apiKey": VISION_KEY})
        assert saved.status_code == 200
        assert saved.json() == {"hasVisionApiKey": True}

        state = client.get("/api/state").json()
        assert state["settings"]["hasVisionApiKey"] is True
        assert state["settings"]["visionModel"] == "vision-model-1"
        text = json.dumps(state, ensure_ascii=False)
        assert VISION_KEY not in text
        raw_secrets = (tmp_path / "local-data" / "data" / "secrets.json").read_text(encoding="utf-8")
        assert VISION_KEY not in raw_secrets
        payload = json.loads(raw_secrets)
        assert payload["protected"]["vision"]["scheme"] == "fernet"
        log = (tmp_path / "local-data" / "logs" / "app.log").read_text(encoding="utf-8")
        assert VISION_KEY not in log

        cleared = client.put("/api/vision/key", json={"apiKey": ""})
        assert cleared.status_code == 200 and cleared.json() == {"hasVisionApiKey": False}
        assert client.get("/api/settings").json()["hasVisionApiKey"] is False
        # 独立密钥不影响旧渠道密钥集合
        assert client.put("/api/secrets", json={"channel": "vision", "apiKey": "x"}).status_code == 400
        assert client.get("/api/settings").json()["hasVisionApiKey"] is False


def test_garment_name_uses_vision_config_and_returns_tags(tmp_path):
    captured: list[dict] = []
    response_text = '```json\n{"name":"绞花开衫","sellingPoint":"细密绞花，柔软显瘦","tags":["针织","开衫","温柔风","V领","多余第九个"]}\n```'

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append({"url": str(request.url), "auth": request.headers.get("authorization"), "body": body})
        return httpx.Response(200, json={"choices": [{"message": {"content": response_text}}]})

    _app, client = make_client(tmp_path, transport=httpx.MockTransport(handler))
    with client:
        assert client.put(
            "/api/settings",
            json={
                "visionEndpoint": "https://vision.example.com/v1",
                "visionModel": "vision-v1",
                "helperEndpoint": "https://helper.example.com/v1",
                "helperModel": "helper-v1",
            },
        ).status_code == 200
        assert client.put("/api/vision/key", json={"apiKey": VISION_KEY}).status_code == 200
        assert client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": "sk-helper-key"}).status_code == 200
        resp = client.post("/api/ai/garment-name", files={"file": ("garment.png", png_bytes(), "image/png")})
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["ok"] is True and body["name"] == "绞花开衫"
        assert body["sellingPoint"] == "细密绞花，柔软显瘦"
        assert body["tags"] == ["针织", "开衫", "温柔风", "V领"]
        assert captured[-1]["url"] == "https://vision.example.com/v1/chat/completions"
        assert captured[-1]["auth"] == "Bearer " + VISION_KEY
        assert captured[-1]["body"]["model"] == "vision-v1"
        assert "tags" in captured[-1]["body"]["messages"][0]["content"][0]["text"]

        # 只配置了部分识图字段时给出明确 400，不悄悄回退
        client.put("/api/settings", json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": ""})
        partial = client.post("/api/ai/garment-name", files={"file": ("garment.png", png_bytes(), "image/png")})
        assert partial.status_code == 400 and partial.json()["error"]["code"] == "VISION_MODEL_MISSING"
        client.put("/api/settings", json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-v1"})
        client.put("/api/vision/key", json={"apiKey": ""})
        missing_key = client.post("/api/ai/garment-name", files={"file": ("garment.png", png_bytes(), "image/png")})
        assert missing_key.status_code == 400 and missing_key.json()["error"]["code"] == "KEY_MISSING"
        assert VISION_KEY not in (tmp_path / "local-data" / "logs" / "app.log").read_text(encoding="utf-8")


def test_garment_name_categories_match_and_low_confidence_fallback(tmp_path):
    captured: list[dict] = []
    state = {
        "content": json.dumps(
            {
                "name": "撞色包边针织开衫",
                "sellingPoint": "撞色包边，细腻针织",
                "tags": ["针织", "开衫", "撞色包边", "温柔风"],
                "categoryId": "cat-knit",
                "categoryConfidence": 0.88,
            },
            ensure_ascii=False,
        )
    }

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content.decode("utf-8"))
        captured.append({"body": body})
        return httpx.Response(200, json={"choices": [{"message": {"content": state["content"]}}]})

    _app, client = make_client(tmp_path, transport=httpx.MockTransport(handler))
    with client:
        assert client.put(
            "/api/settings",
            json={
                "visionEndpoint": "https://vision.example.com/v1",
                "visionModel": "vision-v1",
                "helperEndpoint": "https://helper.example.com/v1",
                "helperModel": "helper-v1",
            },
        ).status_code == 200
        assert client.put("/api/vision/key", json={"apiKey": VISION_KEY}).status_code == 200
        categories = [
            {"id": "cat-knit", "name": "针织开衫"},
            {"id": "cat-dress", "name": "连衣裙"},
        ]
        resp = client.post(
            "/api/ai/garment-name",
            files={"file": ("garment.png", png_bytes(), "image/png")},
            data={"categories": json.dumps(categories, ensure_ascii=False)},
        )
        assert resp.status_code == 200, resp.text
        body = resp.json()
        assert body["categoryId"] == "cat-knit"
        assert body["categoryName"] == "针织开衫"
        assert body["categoryConfidence"] == 0.88
        prompt = captured[-1]["body"]["messages"][0]["content"][0]["text"]
        assert "cat-knit" in prompt and "针织开衫" in prompt and "categoryId" in prompt

        # 低于阈值归为未分类（置信度仍保留）
        state["content"] = json.dumps(
            {
                "name": "撞色包边针织开衫",
                "sellingPoint": "撞色包边，细腻针织",
                "tags": ["针织", "开衫"],
                "categoryId": "cat-knit",
                "categoryConfidence": 0.59,
            },
            ensure_ascii=False,
        )
        low = client.post(
            "/api/ai/garment-name",
            files={"file": ("garment.png", png_bytes(), "image/png")},
            data={"categories": json.dumps(categories, ensure_ascii=False)},
        ).json()
        assert low["categoryId"] is None and low["categoryName"] == ""
        assert low["categoryConfidence"] == 0.59

        # 模型编造的类别 ID 不接受；没有分类时仍保持旧返回字段
        state["content"] = json.dumps(
            {
                "name": "撞色包边针织开衫",
                "sellingPoint": "撞色包边，细腻针织",
                "tags": ["针织", "开衫"],
                "categoryId": "cat-unknown",
                "categoryConfidence": 0.99,
            },
            ensure_ascii=False,
        )
        invalid = client.post(
            "/api/ai/garment-name",
            files={"file": ("garment.png", png_bytes(), "image/png")},
            data={"categories": json.dumps(categories, ensure_ascii=False)},
        ).json()
        assert invalid["categoryId"] is None and invalid["categoryConfidence"] == 0.99

        legacy = client.post("/api/ai/garment-name", files={"file": ("garment.png", png_bytes(), "image/png")}).json()
        assert "categoryId" not in legacy and "categoryConfidence" not in legacy

        bad = client.post(
            "/api/ai/garment-name",
            files={"file": ("garment.png", png_bytes(), "image/png")},
            data={"categories": "not-json"},
        )
        assert bad.status_code == 400 and bad.json()["error"]["code"] == "INVALID_ARGUMENT"
        assert parse_garment_categories("[]") == []
        assert parse_garment_categories(None) is None


def test_parse_tags_and_pick_content_units():
    # 默认旧签名保持兼容，不返回 tags
    old = parse_name_content('{"name":"百褶半裙","sellingPoint":"垂坠显瘦"}')
    assert old == {"name": "百褶半裙", "sellingPoint": "垂坠显瘦"}
    with_tags = parse_name_content('{"name":"百褶半裙","sellingPoint":"垂坠显瘦，静态挺括","tags":["半裙"]}', include_tags=True)
    assert 2 <= len(with_tags["tags"]) <= 4 and all(with_tags["tags"])
    many = parse_name_content('{"name":"衬衫","sellingPoint":"挺括","tags":["a","b","c","d","e"]}', include_tags=True)
    assert many["tags"] == ["a", "b", "c", "d"]
    fallback = parse_name_content('{"name":"针织开衫","sellingPoint":"柔软亲肤"}', include_tags=True)
    assert 2 <= len(fallback["tags"]) <= 4

    categories = [{"id": "cat-knit", "name": "针织开衫"}, {"id": "cat-dress", "name": "连衣裙"}]
    categorized = parse_name_content(
        '{"name":"针织开衫","sellingPoint":"柔软亲肤","tags":["针织","开衫"],"categoryId":"cat-knit","categoryConfidence":0.86}',
        include_tags=True,
        categories=categories,
    )
    assert categorized["categoryId"] == "cat-knit"
    assert categorized["categoryName"] == "针织开衫"
    assert categorized["categoryConfidence"] == 0.86
    by_name = parse_name_content(
        '{"name":"针织开衫","sellingPoint":"柔软亲肤","tags":["针织"],"categoryId":"针织开衫","categoryConfidence":"80%"}',
        include_tags=True,
        categories=categories,
    )
    assert by_name["categoryId"] == "cat-knit" and by_name["categoryConfidence"] == 0.8
    low_conf = parse_name_content(
        '{"name":"针织开衫","sellingPoint":"柔软亲肤","tags":["针织"],"categoryId":"cat-knit","categoryConfidence":0.2}',
        include_tags=True,
        categories=categories,
    )
    assert low_conf["categoryId"] is None and low_conf["categoryName"] == ""
    assert NAME_CATEGORY_MIN_CONFIDENCE == 0.6

    content = '```json\n{"picks":[{"index":1,"category":"正面","reason":"清晰"},{"index":"图3","category":"背面","reason":"完整"},{"index":3,"category":"重复","reason":"重复"},{"index":99,"category":"越界","reason":"x"},{"index":5,"category":"面料","reason":"纹理"},{"index":7,"category":"工艺","reason":"细节"},{"index":9,"category":"正面全景","reason":"a"},{"index":11,"category":"背面全景","reason":"b"}],"garmentPrompt":"白色连衣裙"}\n```'
    parsed = parse_pick_content(content, 12)
    assert [p["index"] for p in parsed["picks"]] == [0, 2, 4, 6, 8, 10]
    assert parsed["picks"][0]["category"] == "正面全景"
    assert parsed["picks"][1]["category"] == "背面全景"
    assert parsed["picks"][2]["category"] == "面料纹理"
    assert parsed["picks"][3]["category"] == "工艺细节"
    assert parsed["garmentPrompt"] == "白色连衣裙"
    with pytest.raises(Exception):
        parse_pick_content('{"picks":[],"garmentPrompt":"x"}', 12)
    with pytest.raises(Exception):
        parse_pick_content('{"picks":[{"index":1,"category":"正面"}],"garmentPrompt":""}', 12)
    assert VISION_TIMEOUT_SECONDS == 120.0
    assert inspect.signature(PromptAiClient.pick_frames).parameters["timeout"].default == VISION_TIMEOUT_SECONDS
    assert FRAME_THUMB_EDGE == 768 and FRAME_THUMB_QUALITY == 78


def test_extract_video_validation_and_cleanup(tmp_path, test_video_bytes, monkeypatch):
    app, client = make_client(tmp_path)
    with client:
        # 参数校验
        assert extract_video(client, b"x", target=11).status_code == 400
        assert extract_video(client, b"x", target=31).status_code == 400
        assert extract_video(client, b"x", filename="test.avi").status_code == 400
        bad_type = client.post(
            "/api/video-frames/extract?targetFrames=20&filename=test.mp4",
            headers={"Content-Type": "text/plain"},
            content=b"x",
        )
        assert bad_type.status_code == 400
        assert extract_video(client, b"", target=12).status_code == 400

        # 体积上限：分块读取并在超限时拒绝、清理临时视频
        monkeypatch.setattr("server.app.MAX_VIDEO_BYTES", 128)
        too_big = extract_video(client, b"x" * 1024, target=12)
        assert too_big.status_code == 413 and too_big.json()["error"]["code"] == "VIDEO_TOO_LARGE"
        assert list((tmp_path / "local-data" / "tmp").glob("video-*")) == []

        monkeypatch.setattr("server.app.MAX_VIDEO_BYTES", 300 * 1024 * 1024)
        started = time.perf_counter()
        resp = extract_video(client, test_video_bytes, target=12, filename="lookbook.mp4")
        elapsed = time.perf_counter() - started
        assert resp.status_code == 200, resp.text
        session = resp.json()["session"]
        assert len(session["frames"]) == 12
        assert session["filename"] == "lookbook.mp4"
        assert session["video"]["durationSec"] > 1.5
        assert session["video"]["width"] == 960 and session["video"]["height"] == 540
        assert session["aiPick"] is None
        # 抽取完成后原视频立即删除
        assert list((tmp_path / "local-data" / "tmp").glob("video-*")) == []
        session_dir = tmp_path / "local-data" / "tmp" / "frame-sessions" / session["id"]
        assert (session_dir / "session.json").is_file()
        # 均匀分段 & 每段选最清晰帧（测试视频奇数帧清晰）
        frame_numbers = [frame["frameNumber"] for frame in session["frames"]]
        assert frame_numbers == sorted(frame_numbers)
        assert all(number % 2 == 1 for number in frame_numbers), frame_numbers
        assert [frame["sourceIndex"] if "sourceIndex" in frame else frame["index"] for frame in session["frames"]] == list(range(12))

        first = session["frames"][0]
        thumb = client.get(first["thumbUrl"])
        assert thumb.status_code == 200 and thumb.headers["content-type"] == "image/jpeg"
        with Image.open(io.BytesIO(thumb.content)) as image:
            assert max(image.size) <= FRAME_THUMB_EDGE and image.format == "JPEG"
            assert image.size == (768, 432)
        original = client.get(first["originalUrl"])
        assert original.status_code == 200 and original.headers["content-type"] == "image/jpeg"
        with Image.open(io.BytesIO(original.content)) as image:
            assert image.size == (960, 540) and image.format == "JPEG"
        # card 变体：供 card-serve 持久化关键帧，JPEG / <=1600px / <=300KiB
        card = client.get(first["thumbUrl"].split("?")[0] + "?variant=card")
        assert card.status_code == 200 and card.headers["content-type"] == "image/jpeg"
        assert len(card.content) <= 300 * 1024
        with Image.open(io.BytesIO(card.content)) as image:
            assert image.format == "JPEG" and max(image.size) <= 1600
        assert (session_dir / "frames" / "0-card.jpg").is_file()
        assert MAX_VIDEO_BYTES == 18 * 1024 * 1024
        assert client.get(f"/api/video-frames/sessions/{session['id']}/frames/99?variant=thumb").status_code == 404
        assert client.get(first["thumbUrl"].split("?")[0] + "?variant=big").status_code == 400
        # 鉴权：无令牌不可读取
        client.headers.pop("X-ST-Token", None)
        assert client.get(first["thumbUrl"]).status_code == 401
        client.headers.update({"X-ST-Token": TEST_TOKEN})

        # 过期清理：过期会话与临时视频被清理，新会话保留
        stale = app.state.frame_pack_service.sessions_dir / ("vf-" + "0" * 32)
        stale.mkdir(parents=True)
        (stale / "session.json").write_text("{}", encoding="utf-8")
        old = time.time() - 3 * 24 * 3600
        os.utime(stale / "session.json", (old, old))
        stale_video = app.state.frame_pack_service.tmp_dir / "video-stale.mp4"
        stale_video.write_bytes(b"old")
        os.utime(stale_video, (old, old))
        removed = app.state.frame_pack_service.cleanup_expired()
        assert removed == 2
        assert not stale.exists() and not stale_video.exists()
        assert session_dir.is_dir()
        assert elapsed < 30


def test_ai_pick_frames_and_errors(tmp_path, test_video_bytes):
    captured: list[dict] = []
    transport = make_pick_transport(captured)
    app, client = make_client(tmp_path, transport=transport)
    with client:
        extracted = extract_video(client, test_video_bytes, target=12)
        assert extracted.status_code == 200, extracted.text
        session = extracted.json()["session"]
        session_id = session["id"]

        # 未配置识图 AI 时的明确错误
        no_config = client.post(f"/api/video-frames/sessions/{session_id}/ai-pick", json={})
        assert no_config.status_code == 400 and no_config.json()["error"]["code"] == "KEY_MISSING"

        assert client.put(
            "/api/settings",
            json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-pick-1"},
        ).status_code == 200
        assert client.put("/api/vision/key", json={"apiKey": VISION_KEY}).status_code == 200
        picked = client.post(f"/api/video-frames/sessions/{session_id}/ai-pick", json={})
        assert picked.status_code == 200, picked.text
        body = picked.json()
        assert body["ok"] is True
        assert len(body["picks"]) == 6
        assert [p["index"] for p in body["picks"]] == [0, 2, 4, 6, 8, 10]
        assert all(p["category"] in FRAME_CATEGORIES for p in body["picks"])
        assert body["garmentPrompt"].startswith("米白色针织开衫")
        assert body["session"]["aiPick"]["garmentPrompt"] == body["garmentPrompt"]
        assert isinstance(body["elapsedMs"], int)

        sent = captured[-1]
        assert sent["url"] == "https://vision.example.com/v1/chat/completions"
        assert sent["auth"] == "Bearer " + VISION_KEY
        assert sent["body"]["model"] == "vision-pick-1"
        assert sent["body"]["response_format"] == {"type": "json_object"}
        # 推理型模型的 reasoning_content 也计入 max_tokens，预算必须覆盖思考 + JSON 输出
        assert PICK_MAX_TOKENS == 4096 and sent["body"]["max_tokens"] == PICK_MAX_TOKENS
        content = sent["body"]["messages"][0]["content"]
        image_parts = [part for part in content if part["type"] == "image_url"]
        assert len(image_parts) == 12
        texts = [part["text"] for part in content if part["type"] == "text"]
        assert any("图1（时间" in text for text in texts) and any("图12（时间" in text for text in texts)
        for part in image_parts[:2]:
            url = part["image_url"]["url"]
            assert url.startswith("data:image/jpeg;base64,")
            with Image.open(io.BytesIO(base64.b64decode(url.split(",", 1)[1]))) as image:
                assert max(image.size) <= FRAME_THUMB_EDGE and image.format == "JPEG"

        # 解析失败返回 502 且不覆盖会话已有 aiPick
        bad_transport = make_pick_transport([], content="not json at all")
        app.state.prompt_ai = PromptAiClient(bad_transport)
        failed = client.post(f"/api/video-frames/sessions/{session_id}/ai-pick", json={})
        assert failed.status_code == 502 and failed.json()["error"]["code"] == "PROMPT_AI_PARSE_FAILED"
        log = (tmp_path / "local-data" / "logs" / "app.log").read_text(encoding="utf-8")
        assert VISION_KEY not in log
        # 不存在的会话
        assert client.post("/api/video-frames/sessions/vf-" + "0" * 32 + "/ai-pick", json={}).status_code == 404
        # 旧配置回退：清空识图配置与密钥后仍可使用 helper 配置
        client.put("/api/settings", json={"visionEndpoint": "", "visionModel": "", "helperEndpoint": "https://helper.example.com/v1", "helperModel": "helper-pick"})
        client.put("/api/vision/key", json={"apiKey": ""})
        client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": "sk-helper-pick"})
        app.state.prompt_ai = PromptAiClient(make_pick_transport(captured))
        fallback = client.post(f"/api/video-frames/sessions/{session_id}/ai-pick", json={})
        assert fallback.status_code == 200, fallback.text
        assert captured[-1]["url"] == "https://helper.example.com/v1/chat/completions"
        assert captured[-1]["auth"] == "Bearer sk-helper-pick"


def test_vision_probe_uses_saved_and_typed_config_without_spending(tmp_path):
    captured: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(
            {"method": request.method, "url": str(request.url), "auth": request.headers.get("authorization")}
        )
        if request.url.host == "untested.example.com":
            return httpx.Response(404, json={"error": {"message": "not found"}})
        if request.headers.get("authorization") == "Bearer bad-key":
            return httpx.Response(401, json={"error": {"message": "invalid key bad-key"}})
        return httpx.Response(200, json={"data": [{"id": "vision-v1"}, {"id": "vision-v2"}]})

    _app, client = make_client(tmp_path, transport=httpx.MockTransport(handler))
    with client:
        assert client.put("/api/settings", json={"helperEndpoint": ""}).status_code == 200
        missing = client.post("/api/settings/vision-probe", json={})
        assert missing.status_code == 400 and missing.json()["error"]["code"] == "ENDPOINT_MISSING"

        assert client.put(
            "/api/settings", json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-v1"}
        ).status_code == 200
        assert client.put("/api/vision/key", json={"apiKey": VISION_KEY}).status_code == 200
        response = client.post("/api/settings/vision-probe", json={})
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        assert result["ok"] is True and result["status"] == "ok"
        assert result["models"] == ["vision-v1", "vision-v2"]
        assert "2" in result["message"]
        assert captured[-1] == {
            "method": "GET",
            "url": "https://vision.example.com/v1/models",
            "auth": "Bearer " + VISION_KEY,
        }

        # 表单中尚未保存的接口地址与 Key 优先于已保存配置
        response = client.post(
            "/api/settings/vision-probe",
            json={"endpoint": "https://draft.example.com/v1/chat/completions", "apiKey": "sk-draft-key"},
        )
        assert response.status_code == 200, response.text
        assert captured[-1] == {
            "method": "GET",
            "url": "https://draft.example.com/v1/models",
            "auth": "Bearer sk-draft-key",
        }

        # 鉴权失败：返回 auth_failed 且不泄露 Key
        bad = client.post(
            "/api/settings/vision-probe",
            json={"endpoint": "https://vision.example.com/v1", "apiKey": "bad-key"},
        )
        assert bad.status_code == 200
        bad_result = bad.json()["result"]
        assert bad_result["ok"] is False and bad_result["status"] == "auth_failed"
        assert "bad-key" not in json.dumps(bad_result)

        # 平台无 /models 接口时标记“可达但未确认鉴权”
        untested = client.post(
            "/api/settings/vision-probe",
            json={"endpoint": "https://untested.example.com/v1", "apiKey": "sk-test"},
        )
        assert untested.status_code == 200
        assert untested.json()["result"]["ok"] is True
        assert untested.json()["result"]["status"] == "reachable_untested"

        # 清除独立 Key 且仍保存识图接口时，明确提示缺 Key
        client.put("/api/vision/key", json={"apiKey": ""})
        missing_key = client.post("/api/settings/vision-probe", json={})
        assert missing_key.status_code == 400 and missing_key.json()["error"]["code"] == "KEY_MISSING"

        # 识图配置全部留空时回退旧辅助配置
        client.put(
            "/api/settings",
            json={
                "visionEndpoint": "",
                "visionModel": "",
                "helperEndpoint": "https://helper.example.com/v1",
                "helperModel": "helper-v1",
            },
        )
        client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": "sk-helper-key"})
        fallback = client.post("/api/settings/vision-probe", json={})
        assert fallback.status_code == 200, fallback.text
        assert captured[-1] == {
            "method": "GET",
            "url": "https://helper.example.com/v1/models",
            "auth": "Bearer sk-helper-key",
        }
        log = (tmp_path / "local-data" / "logs" / "app.log").read_text(encoding="utf-8")
        assert VISION_KEY not in log

    assert build_models_endpoint("https://api.example.com/v1/") == "https://api.example.com/v1/models"
    assert (
        build_models_endpoint("https://api.example.com/v1/chat/completions")
        == "https://api.example.com/v1/models"
    )


def test_frame_pack_save_list_serve_refs_delete_and_restart(tmp_path, test_video_bytes):
    captured: list[dict] = []
    app, client = make_client(tmp_path, transport=make_pick_transport(captured))
    with client:
        session = extract_video(client, test_video_bytes, target=12).json()["session"]
        session_id = session["id"]
        client.put("/api/settings", json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-pick-1"})
        client.put("/api/vision/key", json={"apiKey": VISION_KEY})
        picked = client.post(f"/api/video-frames/sessions/{session_id}/ai-pick", json={}).json()
        garment_prompt = picked["garmentPrompt"]

        # 校验
        assert client.post("/api/frame-packs", json={"sessionId": session_id, "selectedIndices": []}).status_code == 400
        assert client.post("/api/frame-packs", json={"sessionId": session_id, "selectedIndices": [99]}).status_code == 400
        assert client.post("/api/frame-packs", json={"sessionId": "vf-" + "0" * 32, "selectedIndices": [0]}).status_code == 404

        saved = client.post(
            "/api/frame-packs",
            json={
                "sessionId": session_id,
                "name": "初秋针织开衫抽帧包",
                "selectedIndices": [0, 2, 4, 6],
                "garmentPrompt": garment_prompt + "（人工补充）",
            },
        )
        assert saved.status_code == 200, saved.text
        pack = saved.json()["pack"]
        pack_id = pack["id"]
        assert pack["name"] == "初秋针织开衫抽帧包"
        assert pack["garmentPrompt"].endswith("（人工补充）")
        assert pack["frameCount"] == 4 and len(pack["frames"]) == 4
        assert [frame["sourceIndex"] for frame in pack["frames"]] == [0, 2, 4, 6]
        assert [frame["category"] for frame in pack["frames"]] == ["正面全景", "背面全景", "面料纹理", "工艺细节"]
        assert pack["coverThumbUrl"] == pack["frames"][0]["thumbUrl"]
        assert pack["frames"][0]["thumbUrl"].startswith(f"/api/frame-packs/{pack_id}/frames/0?variant=thumb")
        assert (tmp_path / "local-data" / "frame-packs" / pack_id / "frames" / "0-original.jpg").is_file()
        assert (tmp_path / "local-data" / "data" / "frame-packs.json").is_file()

        state = client.get("/api/state").json()
        assert [item["id"] for item in state["framePacks"]] == [pack_id]
        listing = client.get("/api/frame-packs").json()
        assert listing["packs"][0]["id"] == pack_id
        detail = client.get(f"/api/frame-packs/{pack_id}").json()["pack"]
        assert detail["name"] == "初秋针织开衫抽帧包"

        thumb = client.get(pack["frames"][0]["thumbUrl"])
        assert thumb.status_code == 200 and thumb.headers["content-type"] == "image/jpeg"
        original = client.get(pack["frames"][0]["originalUrl"])
        assert original.status_code == 200 and original.headers["content-type"] == "image/jpeg"
        with Image.open(io.BytesIO(original.content)) as image:
            assert image.size == (960, 540)
        assert client.get(pack["frames"][0]["originalUrl"] + "&variant=bad").status_code == 400
        assert client.get(f"/api/frame-packs/fp-{'0' * 32}/frames/0").status_code == 404

        # 抽帧包复用到参考图（保留请求顺序）
        refs_resp = client.post(f"/api/frame-packs/{pack_id}/to-refs", json={"indices": [3, 0]})
        assert refs_resp.status_code == 200, refs_resp.text
        refs = refs_resp.json()["refs"]
        assert len(refs) == 2
        assert refs[0]["id"].startswith("r-") and refs[0]["source"] == "抽帧包"
        assert "帧7" in refs[0]["label"] and "帧1" in refs[1]["label"]
        ref_image = client.get(refs[0]["imageUrl"])
        assert ref_image.status_code == 200 and ref_image.headers["content-type"] == "image/jpeg"
        assert client.post(f"/api/frame-packs/{pack_id}/to-refs", json={"indices": []}).status_code == 400
        assert client.post(f"/api/frame-packs/{pack_id}/to-refs", json={"indices": [9]}).status_code == 400

        # 重启后持久化仍可读取
        app2, client2 = make_client(tmp_path)
        with client2:
            assert client2.get("/api/state").json()["framePacks"][0]["id"] == pack_id
            assert client2.get(pack["frames"][0]["thumbUrl"]).status_code == 200

        # 删除：记录移除、目录移入 trash
        deleted = client.delete(f"/api/frame-packs/{pack_id}")
        assert deleted.status_code == 200 and deleted.json() == {"deleted": pack_id}
        assert client.get("/api/state").json()["framePacks"] == []
        assert client.get(f"/api/frame-packs/{pack_id}").status_code == 404
        assert not (tmp_path / "local-data" / "frame-packs" / pack_id).exists()
        assert any((tmp_path / "local-data" / "trash").iterdir())
        assert client.delete(f"/api/frame-packs/{pack_id}").status_code == 404


def test_frame_pack_cloud_subpath_and_auth(tmp_path, test_video_bytes):
    captured: list[dict] = []
    app, client = make_client(tmp_path, transport=make_pick_transport(captured), cloud=True)
    with client:
        assert extract_video(client, b"x", prefix=BASE, target=12).status_code == 400
        no_auth = client.post(
            BASE + "/api/video-frames/extract?targetFrames=12&filename=test.mp4",
            headers={"X-Studio-Internal-Token": ""},
            content=test_video_bytes,
        )
        assert no_auth.status_code == 401
        extracted = extract_video(client, test_video_bytes, prefix=BASE, target=12)
        assert extracted.status_code == 200, extracted.text
        session = extracted.json()["session"]
        frame = session["frames"][0]
        assert frame["thumbUrl"].startswith(BASE + "/api/video-frames/sessions/")
        assert client.get(frame["thumbUrl"]).status_code == 200
        assert client.get(frame["thumbUrl"], headers={"X-Studio-Internal-Token": ""}).status_code == 401

        client.put(BASE + "/api/settings", json={"visionEndpoint": "https://vision.example.com/v1", "visionModel": "vision-pick-1"})
        client.put(BASE + "/api/vision/key", json={"apiKey": VISION_KEY})
        picked = client.post(BASE + f"/api/video-frames/sessions/{session['id']}/ai-pick", json={})
        assert picked.status_code == 200, picked.text
        saved = client.post(
            BASE + "/api/frame-packs",
            json={"sessionId": session["id"], "selectedIndices": [0, 2]},
        )
        assert saved.status_code == 200, saved.text
        pack = saved.json()["pack"]
        assert pack["name"]  # 默认名称按视频名生成
        assert pack["frames"][0]["thumbUrl"].startswith(BASE + "/api/frame-packs/")
        assert client.get(pack["frames"][0]["thumbUrl"]).status_code == 200
        assert client.get(pack["frames"][0]["thumbUrl"], headers={"X-Studio-Internal-Token": ""}).status_code == 401
        refs = client.post(BASE + f"/api/frame-packs/{pack['id']}/to-refs", json={"indices": [0]})
        assert refs.status_code == 200
        assert refs.json()["refs"][0]["thumbUrl"].startswith(BASE + "/api/thumbs/refs/")
        # 云端路径下 settings 也正确暴露识图配置
        settings = client.get(BASE + "/api/settings").json()
        assert settings["hasVisionApiKey"] is True


def test_frontend_wires_video_frames_ui():
    from pathlib import Path

    root = Path(__file__).resolve().parents[1]
    app_js = (root / "src" / "static" / "js" / "app.js").read_text(encoding="utf-8")
    api_js = (root / "src" / "static" / "js" / "api.js").read_text(encoding="utf-8")
    styles = (root / "src" / "static" / "styles.css").read_text(encoding="utf-8")
    for needle in (
        "open-video-frames",
        "保存并填入参考图",
        "保存抽帧包",
        "vf-dropzone",
        "vf-ai-pick",
        "vf-pack-fill",
        "setVisionKey",
        "set-vision-endpoint",
        "set-vision-key",
        "probe-vision",
        "data-probe-result=\"vision\"",
    ):
        assert needle in app_js, needle
    assert "uploadVideoFile" in api_js and "fillRefsFromFramePack" in api_js and "probeVision" in api_js
    assert ".vf-grid" in styles and ".vf-dropzone" in styles
