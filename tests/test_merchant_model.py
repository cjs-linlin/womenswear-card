"""商家端模特图：内置模特/场景选项、预设绑定、3:4 强制输出、任务隔离与失败校验。"""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import random
import tempfile
import threading
import time
from contextlib import contextmanager
from pathlib import Path

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from conftest import TEST_TOKEN, png_bytes
from server import settings as settings_mod
from server.app import create_app
from server.config import MAX_MERCHANT_FRAME_REFS, MAX_MERCHANT_REFS
from server.model_options import (
    MODEL_OPTIONS,
    MODEL_PRESETS_DIR,
    SCENES,
    PoseSelector,
    build_model_prompt,
    model_cover_path,
    model_pose_ids,
    model_pose_path,
)
from server.providers import ProviderClient, ProviderError

CLOUD_TOKEN = "cloud-internal-token-0123456789"
BASE = "/admin/studio"
MERCHANT_SECRET = "sk-merchant-model-test-secret-0123456789"


@pytest.fixture(autouse=True)
def _fernet_secret_env(monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setattr(settings_mod, "_dpapi", lambda: None)
    monkeypatch.setenv("ST_SECRET_KEY", Fernet.generate_key().decode())


class RecordingProvider(ProviderClient):
    def __init__(self, *, result: bytes | None = None, error: Exception | None = None):
        super().__init__()
        self.calls: list[dict] = []
        self.result = result if result is not None else png_bytes(240, 320, color=(120, 140, 160))
        self.error = error
        self.started = threading.Event()
        self.gate: threading.Event | None = None

    async def generate(self, **kwargs):  # type: ignore[override]
        self.calls.append(kwargs)
        self.started.set()
        if self.gate is not None:
            await asyncio.to_thread(self.gate.wait, 5)
        if self.error is not None:
            raise self.error
        return self.result


@contextmanager
def cloud_client(tmp_path, provider=None, *, data_name="cloud-data"):
    data_dir = tmp_path / data_name
    app = create_app(
        data_dir=data_dir,
        token=TEST_TOKEN,
        cloud_mode=True,
        internal_token=CLOUD_TOKEN,
        base_path=BASE,
        provider_client=provider or RecordingProvider(),
    )
    with TestClient(app) as client:
        client.headers.update({"X-Studio-Internal-Token": CLOUD_TOKEN})
        yield app, client, data_dir


def configure_basic(client, *, secret: str = MERCHANT_SECRET):
    resp = client.put(
        BASE + "/api/settings",
        json={
            "channels": {"openai_compat": {"endpoint": "https://mock.local/v1"}},
            "globalModel": "gpt-image-model-test",
            "helperChannel": "openai_compat",
            "helperEndpoint": "https://vision.local/v1",
            "helperModel": "vision-test",
        },
    )
    assert resp.status_code == 200, resp.text
    resp = client.put(BASE + "/api/secrets", json={"channel": "openai_compat", "apiKey": secret})
    assert resp.status_code == 200, resp.text


def submit_model_files(client, merchant_id, images, **extra):
    files = [("files", (f"garment{i}.png", data, "image/png")) for i, data in enumerate(images, 1)]
    data = {"merchantId": merchant_id, **extra}
    return client.post(BASE + "/api/internal/merchant/model-shot", data=data, files=files)


def get_status(client, merchant_id, job_id):
    return client.get(
        BASE + f"/api/internal/merchant/jobs/{job_id}",
        params={"merchantId": merchant_id},
    )


def wait_job(client, merchant_id, job_id, timeout=6.0):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        resp = get_status(client, merchant_id, job_id)
        assert resp.status_code == 200, resp.text
        last = resp.json()
        if last["status"] in ("succeeded", "failed"):
            return last
        time.sleep(0.02)
    raise AssertionError(f"merchant model job did not finish: {last}")


def small_video_bytes(frames: int = 12) -> bytes:
    width, height = 160, 120
    path = Path(tempfile.gettempdir()) / f"merchant-model-test-clip-{time.time_ns()}.mp4"
    writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"mp4v"), 8.0, (width, height))
    assert writer.isOpened()
    for index in range(frames):
        frame = np.full((height, width, 3), 90 + index * 5, dtype=np.uint8)
        frame[10:40, 10:50, 0] = 220
        writer.write(frame)
    writer.release()
    data = path.read_bytes()
    path.unlink(missing_ok=True)
    assert len(data) > 100
    return data


def test_model_options_and_assets_are_public_safe_and_3_4(tmp_path):
    with cloud_client(tmp_path) as (_app, client, _data_dir):
        assert len(MODEL_OPTIONS) == 2 and len(SCENES) == 3
        assert [item["name"] for item in MODEL_OPTIONS] == ["法式温柔", "极简高冷"]
        for option in MODEL_OPTIONS:
            model_dir = MODEL_PRESETS_DIR / option["id"]
            assert (model_dir / "cover.jpg").is_file()
            pose_ids = model_pose_ids(option["id"])
            assert len(pose_ids) >= 2
            assert pose_ids == sorted(pose_ids)
            for pose_id in pose_ids[:2]:
                with Image.open(model_pose_path(option["id"], pose_id)) as pose_image:
                    assert pose_image.format == "JPEG"
                    assert pose_image.size == (960, 1280)
        resp = client.get(BASE + "/api/internal/merchant/model-options")
        assert resp.status_code == 200, resp.text
        data = resp.json()
        assert [item["name"] for item in data["models"]] == [item["name"] for item in MODEL_OPTIONS]
        assert [item["name"] for item in data["scenes"]] == ["纯色棚拍", "极简室内", "自然街拍"]
        assert data["defaultModelId"] == MODEL_OPTIONS[0]["id"]
        assert data["defaultSceneId"] == "studio"
        assert data["size"] == "3:4"
        text = json.dumps(data, ensure_ascii=False)
        for leaked in ("promptHint", "无缝棚拍", "参考图顺序", "gpt-image-model-test", MERCHANT_SECRET):
            assert leaked not in text

        # 每张模特封面图都是可读的 3:4 JPEG，并返回可用于 URL 防缓存的图片版本哈希
        for option in MODEL_OPTIONS:
            path = model_cover_path(option["id"])
            assert path.name == "cover.jpg" and path.is_file()
            with Image.open(path) as image:
                assert image.format == "JPEG"
                assert image.size == (960, 1280)
                assert image.width * 4 == image.height * 3
            response_model = next(item for item in data["models"] if item["id"] == option["id"])
            expected_version = hashlib.sha256(path.read_bytes()).hexdigest()[:16]
            assert response_model["imageVersion"] == expected_version
            image_resp = client.get(BASE + f"/api/internal/merchant/model-options/models/{option['id']}/image")
            assert image_resp.status_code == 200
            assert image_resp.headers["content-type"].startswith("image/jpeg")
            assert image_resp.headers["cache-control"] == "private, max-age=3600"
            assert image_resp.content == path.read_bytes()
            versioned = client.get(
                BASE + f"/api/internal/merchant/model-options/models/{option['id']}/image",
                params={"v": expected_version},
            )
            assert versioned.status_code == 200
            assert versioned.headers["cache-control"] == "private, max-age=31536000, immutable"
            assert versioned.content == path.read_bytes()
            stale = client.get(
                BASE + f"/api/internal/merchant/model-options/models/{option['id']}/image",
                params={"v": "0000000000000000"},
            )
            assert stale.status_code == 200
            assert stale.headers["cache-control"] == "private, max-age=3600"

        assert client.get(BASE + "/api/internal/merchant/model-options/models/bad-model/image").status_code == 400
        assert client.get(BASE + "/api/internal/merchant/model-options/models/bad-model/image").json()["error"]["code"] == "INVALID_MODEL_OPTION"
        no_auth = client.get(BASE + "/api/internal/merchant/model-options", headers={"X-Studio-Internal-Token": ""})
        assert no_auth.status_code == 401


def test_settings_merchant_model_preset_validation_and_public_field(tmp_path):
    with cloud_client(tmp_path) as (_app, client, _data_dir):
        settings = client.get(BASE + "/api/settings").json()
        assert settings["merchantModelPresetId"] == ""
        assert client.put(BASE + "/api/settings", json={"merchantModelPresetId": "p-missing"}).status_code == 400
        saved = client.put(BASE + "/api/settings", json={"merchantModelPresetId": "p-model"})
        assert saved.status_code == 200
        assert saved.json()["settings"]["merchantModelPresetId"] == "p-model"
        assert client.get(BASE + "/api/state").json()["settings"]["merchantModelPresetId"] == "p-model"
        cleared = client.put(BASE + "/api/settings", json={"merchantModelPresetId": ""})
        assert cleared.status_code == 200 and cleared.json()["settings"]["merchantModelPresetId"] == ""
        source = (Path(__file__).resolve().parents[1] / "src" / "static" / "js" / "app.js").read_text(encoding="utf-8")
        assert "set-merchant-model-preset" in source and "merchantModelPresetId" in source and "merchantModelPresetInfo" in source


def test_build_model_prompt_adapts_garment_categories_and_keeps_lookbook_pose():
    model = next(item for item in MODEL_OPTIONS if item["id"] == "m-french")
    scene = next(item for item in SCENES if item["id"] == "studio")
    prompt = build_model_prompt("基础模特预设", model, scene, 1)
    assert prompt.startswith("基础模特预设")
    assert "前 1 张为服装参考图，最后 1 张为模特人设图" in prompt
    assert "保留最后一张参考图的人脸、发型、气质与姿态动作" in prompt
    assert "自然松弛的商业 Lookbook 站姿" not in prompt
    assert "主款必须严格还原颜色、版型、领口与面料细节" in prompt
    assert "第一张服装参考图可能是平铺平拍图" in prompt
    assert "不要虚构平拍图中不存在的装饰或设计" in prompt
    assert "不要保留平拍桌面、衣架或摆拍痕迹" in prompt
    assert "若服装参考图为上衣或外套，自然替换上装，下半身保持或搭配风格协调、简约不抢主款风头的基础款高腰裤或半裙" in prompt
    assert "若服装参考图为裤装或半裙，自然替换下装并搭配简约纯色基础款上衣" in prompt
    assert "若服装参考图为连衣裙或套装，整体自然上身并呈现完整协调的商业穿搭" in prompt
    assert "3:4 竖版单张图片，构图保持上半身或七分身自然比例" in prompt
    for option in MODEL_OPTIONS:
        assert "自然上镜的商业 Lookbook 姿态" in option["promptHint"]
        assert "站姿" not in option["promptHint"]


def test_model_shot_uses_prerendered_persona_prompt_and_3_4(tmp_path):
    provider = RecordingProvider()
    with cloud_client(tmp_path, provider) as (_app, client, data_dir):
        configure_basic(client)
        preset = next(p for p in client.get(BASE + "/api/presets").json()["presets"] if p["id"] == "p-model")
        resp = submit_model_files(
            client,
            "m-model",
            [png_bytes(90, 120), png_bytes(80, 100, color=(10, 20, 30))],
            modelId="m-french",
            sceneId="interior",
        )
        assert resp.status_code == 200, resp.text
        submitted = resp.json()
        assert set(submitted.keys()) == {"jobId", "status", "poseId"}
        job_id = submitted["jobId"]
        pose_id = submitted["poseId"]
        assert job_id.startswith("mj-") and submitted["status"] == "queued"
        assert pose_id in model_pose_ids("m-french")

        final = wait_job(client, "m-model", job_id)
        assert final == {"jobId": job_id, "status": "succeeded", "poseId": pose_id}
        assert len(provider.calls) == 1
        call = provider.calls[0]
        assert call["size"] == "3:4"
        assert call["channel"] == "openai_compat"
        assert call["model"] == "gpt-image-model-test"
        assert call["api_key"] == MERCHANT_SECRET
        assert len(call["images"]) == 3
        persona = model_pose_path("m-french", pose_id).read_bytes()
        assert call["images"][-1].data == persona
        assert call["images"][0].data == png_bytes(90, 120)
        assert call["images"][1].data == png_bytes(80, 100, color=(10, 20, 30))
        prompt = call["prompt"]
        assert prompt.startswith(preset["prompt"])
        assert "m-french" not in prompt
        assert "法式温柔气质女模特" in prompt
        assert "极简现代室内空间" in prompt
        assert "前 2 张为服装参考图，最后 1 张为模特人设图" in prompt
        assert "3:4 竖版单张图片" in prompt
        assert "保留最后一张参考图的人脸、发型、气质与姿态动作" in prompt
        assert "若服装参考图为上衣或外套" in prompt
        assert "若服装参考图为裤装或半裙" in prompt
        assert "若服装参考图为连衣裙或套装" in prompt

        job_dir = data_dir / "tmp" / "merchant-jobs" / "m-model" / job_id
        meta = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
        assert meta["merchantId"] == "m-model" and meta["status"] == "succeeded"
        assert meta["kind"] == "model" and meta["modelId"] == "m-french" and meta["sceneId"] == "interior"
        assert meta["poseId"] == pose_id
        assert len(list((job_dir / "refs").iterdir())) == 3
        assert (job_dir / "refs" / "persona.jpg").is_file()
        assert (job_dir / "refs" / "persona.jpg").read_bytes() == persona
        meta_text = (job_dir / "job.json").read_text(encoding="utf-8")
        assert not any(key in meta for key in ("prompt", "model", "channel", "apiKey", "endpoint"))
        for leaked in (preset["prompt"][:12], "gpt-image-model-test", MERCHANT_SECRET, "openai_compat"):
            assert leaked not in meta_text

        image = client.get(BASE + f"/api/internal/merchant/jobs/{job_id}/image", params={"merchantId": "m-model"})
        assert image.status_code == 200 and image.content == provider.result
        wrong = get_status(client, "m-other", job_id)
        assert wrong.status_code == 404 and wrong.json()["error"]["code"] == "MERCHANT_JOB_NOT_FOUND"

        # 自定义绑定预设：提示词用自定义内容，但尺寸仍强制 3:4
        created = client.post(
            BASE + "/api/presets",
            json={"name": "商家模特专用", "prompt": "自定义商家模特提示词", "size": "1:1", "channelOverride": "", "modelOverride": ""},
        )
        assert created.status_code == 200, created.text
        custom_id = created.json()["preset"]["id"]
        assert client.put(BASE + "/api/settings", json={"merchantModelPresetId": custom_id}).status_code == 200
        second = submit_model_files(client, "m-model", [png_bytes(64, 64)], modelId="m-minimal", sceneId="street")
        assert second.status_code == 200, second.text
        assert wait_job(client, "m-model", second.json()["jobId"])["status"] == "succeeded"
        assert provider.calls[-1]["prompt"].startswith("自定义商家模特提示词")
        assert "m-minimal" not in provider.calls[-1]["prompt"]
        assert "极简高冷气质女模特" in provider.calls[-1]["prompt"]
        assert "自然户外街拍环境" in provider.calls[-1]["prompt"]
        assert provider.calls[-1]["size"] == "3:4"

        # 预设被删后显式绑定报缺预设；空提示词预设报无效
        assert client.delete(BASE + f"/api/presets/{custom_id}").status_code == 200
        gone = submit_model_files(client, "m-model", [png_bytes(64, 64)])
        assert gone.status_code == 400 and gone.json()["error"]["code"] == "MERCHANT_MODEL_PRESET_MISSING"
        assert client.put(BASE + "/api/settings", json={"merchantModelPresetId": "p-free"}).status_code == 200
        invalid = submit_model_files(client, "m-model", [png_bytes(64, 64)])
        assert invalid.status_code == 400 and invalid.json()["error"]["code"] == "MERCHANT_MODEL_PRESET_INVALID"


def test_model_shot_validation_whitelist_and_video_session(tmp_path):
    provider = RecordingProvider()
    with cloud_client(tmp_path, provider) as (_app, client, _data_dir):
        configure_basic(client)
        # 非法模特/场景
        bad_model = submit_model_files(client, "m-val", [png_bytes(64, 64)], modelId="bad", sceneId="studio")
        assert bad_model.status_code == 400 and bad_model.json()["error"]["code"] == "INVALID_MODEL_OPTION"
        bad_scene = submit_model_files(client, "m-val", [png_bytes(64, 64)], modelId="m-french", sceneId="bad")
        assert bad_scene.status_code == 400 and bad_scene.json()["error"]["code"] == "INVALID_SCENE"
        bad_exclude = submit_model_files(client, "m-val", [png_bytes(64, 64)], modelId="m-french", excludePoseId="bad pose!")
        assert bad_exclude.status_code == 400 and bad_exclude.json()["error"]["code"] == "INVALID_ARGUMENT"
        # 数量 / 空值 / 未知字段 / 禁止覆盖字段
        too_many = submit_model_files(client, "m-val", [png_bytes(32, 32) for _ in range(MAX_MERCHANT_REFS + 1)])
        assert too_many.status_code == 400 and too_many.json()["error"]["code"] == "TOO_MANY_REFS"
        no_refs = client.post(BASE + "/api/internal/merchant/model-shot", data={"merchantId": "m-val"})
        assert no_refs.status_code == 400
        unknown = submit_model_files(client, "m-val", [png_bytes(64, 64)], extraField="x")
        assert unknown.status_code == 400 and unknown.json()["error"]["code"] == "INVALID_ARGUMENT"
        overridden = submit_model_files(client, "m-val", [png_bytes(64, 64)], prompt="evil")
        assert overridden.status_code == 400 and overridden.json()["error"]["code"] == "UNSUPPORTED_FIELD"
        bad_image = submit_model_files(client, "m-val", [b"not-an-image"])
        assert bad_image.status_code == 400

        # 视频抽帧：1~5 张 + 1 张人设图；超过 5 张拒绝
        video = small_video_bytes()
        extracted = client.post(
            BASE + "/api/video-frames/extract?targetFrames=12&filename=test.mp4",
            headers={"Content-Type": "video/mp4"},
            content=video,
        )
        assert extracted.status_code == 200, extracted.text
        session_id = extracted.json()["session"]["id"]
        five = client.post(
            BASE + "/api/internal/merchant/model-shot",
            json={"merchantId": "m-video-model", "sessionId": session_id, "frameIndices": [0, 1, 2, 3, 4], "modelId": "m-minimal", "sceneId": "studio"},
        )
        assert five.status_code == 200, five.text
        job_id = five.json()["jobId"]
        assert wait_job(client, "m-video-model", job_id)["status"] == "succeeded"
        assert len(provider.calls[-1]["images"]) == MAX_MERCHANT_FRAME_REFS + 1
        assert provider.calls[-1]["size"] == "3:4"
        too_many_frames = client.post(
            BASE + "/api/internal/merchant/model-shot",
            json={"merchantId": "m-video-model", "sessionId": session_id, "frameIndices": [0, 1, 2, 3, 4, 5], "modelId": "m-minimal", "sceneId": "studio"},
        )
        assert too_many_frames.status_code == 400
        bad_json_field = client.post(
            BASE + "/api/internal/merchant/model-shot",
            json={"merchantId": "m-video-model", "sessionId": session_id, "frameIndices": [0], "modelId": "m-minimal", "sceneId": "studio", "files": "x"},
        )
        assert bad_json_field.status_code == 400 and bad_json_field.json()["error"]["code"] == "INVALID_ARGUMENT"
        bad_json_exclude = client.post(
            BASE + "/api/internal/merchant/model-shot",
            json={"merchantId": "m-video-model", "sessionId": session_id, "frameIndices": [0], "modelId": "m-minimal", "excludePoseId": "bad pose!"},
        )
        assert bad_json_exclude.status_code == 400 and bad_json_exclude.json()["error"]["code"] == "INVALID_ARGUMENT"
        # 默认模特/场景
        defaulted = client.post(
            BASE + "/api/internal/merchant/model-shot",
            json={"merchantId": "m-default", "sessionId": session_id, "frameIndices": [0]},
        )
        assert defaulted.status_code == 200, defaulted.text
        assert wait_job(client, "m-default", defaulted.json()["jobId"])["status"] == "succeeded"
        assert "法式温柔气质女模特" in provider.calls[-1]["prompt"]
        assert "纯色无缝棚拍背景" in provider.calls[-1]["prompt"]


def test_model_shot_request_id_idempotency_and_card_variant(tmp_path):
    noise = np.random.default_rng(7).integers(0, 256, (1600, 1200, 3), dtype=np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(noise, mode="RGB").save(buffer, format="PNG")
    large_png = buffer.getvalue()
    assert len(large_png) > 300 * 1024
    provider = RecordingProvider(result=large_png)
    with cloud_client(tmp_path, provider) as (_app, client, data_dir):
        configure_basic(client)
        first = submit_model_files(
            client, "m-idem", [png_bytes(64, 64)], modelId="m-french", sceneId="studio", requestId="req-idem-1"
        )
        assert first.status_code == 200, first.text
        job_id = first.json()["jobId"]
        first_pose = first.json()["poseId"]
        assert wait_job(client, "m-idem", job_id)["status"] == "succeeded"

        # 相同 requestId 返回同一任务与同一姿势，不重复生成、不重复消耗姿势队列
        duplicate = submit_model_files(
            client, "m-idem", [png_bytes(64, 64)], modelId="m-french", sceneId="studio", requestId="req-idem-1"
        )
        assert duplicate.status_code == 200, duplicate.text
        assert duplicate.json()["jobId"] == job_id
        assert duplicate.json()["status"] == "succeeded"
        assert duplicate.json()["poseId"] == first_pose
        assert len(provider.calls) == 1

        # 不同 requestId 创建新任务且不连续重复姿势；非法 requestId 拒绝
        second = submit_model_files(
            client, "m-idem", [png_bytes(64, 64)], modelId="m-french", sceneId="studio", requestId="req-idem-2"
        )
        assert second.status_code == 200 and second.json()["jobId"] != job_id
        assert second.json()["poseId"] != first_pose
        assert wait_job(client, "m-idem", second.json()["jobId"])["status"] == "succeeded"
        assert len(provider.calls) == 2
        excluded = submit_model_files(
            client, "m-idem", [png_bytes(64, 64)], modelId="m-french", excludePoseId=second.json()["poseId"], requestId="req-idem-3"
        )
        assert excluded.status_code == 200, excluded.text
        assert excluded.json()["poseId"] != second.json()["poseId"]
        assert wait_job(client, "m-idem", excluded.json()["jobId"])["status"] == "succeeded"
        assert len(provider.calls) == 3
        bad = submit_model_files(
            client, "m-idem", [png_bytes(64, 64)], modelId="m-french", sceneId="studio", requestId="bad id!"
        )
        assert bad.status_code == 400 and bad.json()["error"]["code"] == "INVALID_ARGUMENT"

        job_dir = data_dir / "tmp" / "merchant-jobs" / "m-idem" / job_id
        meta = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
        assert meta["requestId"] == "req-idem-1"
        assert "requestId" not in json.dumps(get_status(client, "m-idem", job_id).json(), ensure_ascii=False)

        # card 变体：JPEG、最长边 <=1600、体积 <=300 KiB，供 card-serve 直接入库
        card = client.get(
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
            params={"merchantId": "m-idem", "variant": "card"},
        )
        assert card.status_code == 200, card.text
        assert card.headers["content-type"].startswith("image/jpeg")
        assert len(card.content) <= 300 * 1024
        with Image.open(io.BytesIO(card.content)) as image:
            assert image.format == "JPEG"
            assert max(image.size) <= 1600
        assert (job_dir / "card.jpg").is_file()
        bad_variant = client.get(
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
            params={"merchantId": "m-idem", "variant": "raw"},
        )
        assert bad_variant.status_code == 400


def test_model_shot_failure_is_sanitized_and_failed_image_rejected(tmp_path):
    provider = RecordingProvider(error=ProviderError(f"上游拒绝，密钥 {MERCHANT_SECRET}", "UPSTREAM_ERROR", 502))
    with cloud_client(tmp_path, provider) as (_app, client, _data_dir):
        configure_basic(client)
        resp = submit_model_files(client, "m-fail", [png_bytes(64, 64)], modelId="m-french", sceneId="studio")
        assert resp.status_code == 200, resp.text
        final = wait_job(client, "m-fail", resp.json()["jobId"])
        assert set(final.keys()) == {"jobId", "status", "error", "poseId"}
        assert final["status"] == "failed" and final["error"]
        assert final["poseId"] in model_pose_ids("m-french")
        assert MERCHANT_SECRET not in json.dumps(final, ensure_ascii=False)
        for leaked in ("gpt-image-model-test", "openai_compat", "prompt", "channelName"):
            assert leaked not in json.dumps(final, ensure_ascii=False)
        image = client.get(BASE + f"/api/internal/merchant/jobs/{resp.json()['jobId']}/image", params={"merchantId": "m-fail"})
        assert image.status_code == 409 and image.json()["error"]["code"] == "MERCHANT_JOB_FAILED"
        # 不写入管理员历史图池
        history_path = tmp_path / "cloud-data" / "data" / "history.json"
        history_doc = json.loads(history_path.read_text(encoding="utf-8")) if history_path.is_file() else {"items": []}
        assert history_doc["items"] == []


def test_pose_selector_round_robin_no_repeat_and_exclude():
    selector = PoseSelector(random.Random(20261229))
    model_id = "m-french"
    pose_ids = model_pose_ids(model_id)
    assert len(pose_ids) >= 2
    picked = [selector.pick(model_id) for _ in range(len(pose_ids))]
    assert sorted(picked) == pose_ids
    assert all(a != b for a, b in zip(picked, picked[1:]))
    next_pose = selector.pick(model_id)
    assert next_pose != picked[-1]
    assert next_pose in pose_ids
    excluded = selector.pick(model_id, exclude_pose_id=next_pose)
    assert excluded != next_pose


def test_pose_selector_exclude_falls_back_when_only_one_pose(monkeypatch, tmp_path):
    selector = PoseSelector(random.Random(7))
    monkeypatch.setattr("server.model_options.model_pose_ids", lambda _model_id: ["only-pose"])
    assert selector.pick("m-french", exclude_pose_id="only-pose") == "only-pose"
