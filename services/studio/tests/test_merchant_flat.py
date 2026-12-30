"""手机商家端黑盒平拍接口：预设绑定、任务隔离、归属校验、字段白名单、24h 清理与抽帧并发限制。"""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import tempfile
from contextlib import contextmanager
from pathlib import Path

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from conftest import TEST_TOKEN, png_bytes
from server import settings as settings_mod
from server.app import create_app
from server.config import (
    MAX_MERCHANT_FRAME_REFS,
    MAX_MERCHANT_REFS,
    MERCHANT_JOB_TTL_SECONDS,
    VIDEO_EXTRACT_CONCURRENCY,
)
from server.prompt_ai import PromptAiClient
from server.providers import ProviderClient, ProviderError

CLOUD_TOKEN = "cloud-internal-token-0123456789"
BASE = "/admin/studio"
MERCHANT_SECRET = "sk-merchant-test-secret-0123456789abcdef"


@pytest.fixture(autouse=True)
def _fernet_secret_env(monkeypatch):
    from cryptography.fernet import Fernet

    monkeypatch.setattr(settings_mod, "_dpapi", lambda: None)
    monkeypatch.setenv("ST_SECRET_KEY", Fernet.generate_key().decode())


class RecordingProvider(ProviderClient):
    """不发起真实网络请求，记录入参并按需阻塞/报错。"""

    def __init__(self, *, result: bytes | None = None, error: Exception | None = None):
        super().__init__()
        self.calls: list[dict] = []
        self.result = result if result is not None else png_bytes(200, 150)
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
def cloud_client(tmp_path, provider=None, prompt_transport=None, *, data_name="cloud-data"):
    data_dir = tmp_path / data_name
    app = create_app(
        data_dir=data_dir,
        token=TEST_TOKEN,
        cloud_mode=True,
        internal_token=CLOUD_TOKEN,
        base_path=BASE,
        provider_client=provider or RecordingProvider(),
        prompt_ai_client=PromptAiClient(prompt_transport) if prompt_transport is not None else None,
    )
    with TestClient(app) as client:
        client.headers.update({"X-Studio-Internal-Token": CLOUD_TOKEN})
        yield app, client, data_dir


def configure_basic(client, *, secret: str = MERCHANT_SECRET):
    resp = client.put(
        BASE + "/api/settings",
        json={
            "channels": {"openai_compat": {"endpoint": "https://mock.local/v1"}},
            "globalModel": "gpt-image-test",
            "helperChannel": "openai_compat",
            "helperEndpoint": "https://vision.local/v1",
            "helperModel": "vision-test",
        },
    )
    assert resp.status_code == 200, resp.text
    resp = client.put(BASE + "/api/secrets", json={"channel": "openai_compat", "apiKey": secret})
    assert resp.status_code == 200, resp.text


def submit_files(client, merchant_id, images, **extra):
    files = [("files", (f"ref{i}.png", data, "image/png")) for i, data in enumerate(images, 1)]
    data = {"merchantId": merchant_id, **extra}
    return client.post(BASE + "/api/internal/merchant/flat-lay", data=data, files=files)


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
    raise AssertionError(f"merchant job did not finish: {last}")


def small_video_bytes(frames: int = 12) -> bytes:
    width, height = 160, 120
    path = Path(tempfile.gettempdir()) / f"merchant-test-clip-{time.time_ns()}.mp4"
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


def test_settings_merchant_preset_validation_and_public_field(tmp_path):
    with cloud_client(tmp_path) as (_app, client, _data_dir):
        settings = client.get(BASE + "/api/settings").json()
        assert settings["merchantFlatPresetId"] == ""

        bad = client.put(BASE + "/api/settings", json={"merchantFlatPresetId": "p-does-not-exist"})
        assert bad.status_code == 400, bad.text
        assert bad.json()["error"]["code"] == "PRESET_NOT_FOUND"

        saved = client.put(BASE + "/api/settings", json={"merchantFlatPresetId": "p-detail"})
        assert saved.status_code == 200, saved.text
        assert saved.json()["settings"]["merchantFlatPresetId"] == "p-detail"
        assert client.get(BASE + "/api/settings").json()["merchantFlatPresetId"] == "p-detail"
        state = client.get(BASE + "/api/state").json()
        assert state["settings"]["merchantFlatPresetId"] == "p-detail"

        cleared = client.put(BASE + "/api/settings", json={"merchantFlatPresetId": ""})
        assert cleared.status_code == 200
        assert cleared.json()["settings"]["merchantFlatPresetId"] == ""


def test_merchant_flat_lay_success_binding_isolation_and_garment_name(tmp_path):
    prompt_captured: list[dict] = []

    def prompt_handler(request: httpx.Request) -> httpx.Response:
        prompt_captured.append(json.loads(request.content.decode("utf-8")))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": '{"name":"平拍针织开衫","sellingPoint":"柔和棚拍，版型挺括","tags":["针织","开衫","平拍"]}'
                        }
                    }
                ]
            },
        )

    provider = RecordingProvider(result=png_bytes(240, 180, color=(80, 160, 120)))
    with cloud_client(tmp_path, provider, httpx.MockTransport(prompt_handler)) as (app, client, data_dir):
        configure_basic(client)
        preset = next(p for p in client.get(BASE + "/api/presets").json()["presets"] if p["id"] == "p-flat")

        resp = submit_files(client, "m-001", [png_bytes(90, 70), png_bytes(80, 80, color=(10, 20, 30))])
        assert resp.status_code == 200, resp.text
        submitted = resp.json()
        assert set(submitted.keys()) == {"jobId", "status"}
        job_id = submitted["jobId"]
        assert job_id.startswith("mj-") and submitted["status"] == "queued"

        final = wait_job(client, "m-001", job_id)
        assert final == {"jobId": job_id, "status": "succeeded"}
        status_text = json.dumps(final, ensure_ascii=False)
        for leaked in (preset["prompt"][:12], "gpt-image-test", "openai_compat", MERCHANT_SECRET, "cost"):
            assert leaked not in status_text

        # 强制使用服务端预设的提示词/尺寸/渠道/模型，不接受调用方覆盖
        assert len(provider.calls) == 1
        call = provider.calls[0]
        assert call["prompt"] == preset["prompt"]
        assert call["size"] == preset["size"] == "4:3"
        assert call["channel"] == "openai_compat"
        assert call["model"] == "gpt-image-test"
        assert call["api_key"] == MERCHANT_SECRET
        assert call["endpoint"] == "https://mock.local/v1"
        assert len(call["images"]) == 2

        # 独立落盘目录，job.json 不保存提示词/模型/渠道/密钥
        job_dir = data_dir / "tmp" / "merchant-jobs" / "m-001" / job_id
        assert (job_dir / "job.json").is_file()
        assert (job_dir / "refs").is_dir() and len(list((job_dir / "refs").iterdir())) == 2
        assert (job_dir / "original.png").is_file() and (job_dir / "thumb.jpg").is_file()
        meta_text = (job_dir / "job.json").read_text(encoding="utf-8")
        meta = json.loads(meta_text)
        assert meta["merchantId"] == "m-001" and meta["status"] == "succeeded"
        assert not any(key in meta for key in ("prompt", "model", "channel", "apiKey", "endpoint"))
        for leaked in (preset["prompt"], "gpt-image-test", MERCHANT_SECRET, "openai_compat"):
            assert leaked not in meta_text

        # 不写入管理员历史图池与图片目录
        history_path = data_dir / "data" / "history.json"
        history_doc = json.loads(history_path.read_text(encoding="utf-8")) if history_path.is_file() else {"items": []}
        assert history_doc["items"] == []
        assert job_id not in json.dumps(history_doc)
        images_dir = data_dir / "images"
        if images_dir.is_dir():
            assert not any(job_id in str(path) for path in images_dir.rglob("*"))
        state = client.get(BASE + "/api/state").json()
        assert state["history"] == []
        assert job_id not in json.dumps(state, ensure_ascii=False)

        # 图片接口：original / thumb，字段与内容正确
        original = client.get(
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
            params={"merchantId": "m-001"},
        )
        assert original.status_code == 200
        assert original.headers["content-type"].startswith("image/png")
        assert original.content == provider.result
        thumb = client.get(
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
            params={"merchantId": "m-001", "variant": "thumb"},
        )
        assert thumb.status_code == 200
        assert thumb.headers["content-type"].startswith("image/jpeg")
        assert thumb.content.startswith(b"\xff\xd8")

        # 归属校验：跨 merchantId 一律 404；缺 merchantId 400；无效令牌/空令牌 401
        for path in (
            BASE + f"/api/internal/merchant/jobs/{job_id}",
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
        ):
            cross = client.get(path, params={"merchantId": "m-other"})
            assert cross.status_code == 404, path
            assert cross.json()["error"]["code"] == "MERCHANT_JOB_NOT_FOUND"
            missing = client.get(path)
            assert missing.status_code == 400, path
            assert missing.json()["error"]["code"] == "INVALID_MERCHANT_ID"
            for bad_token in ("", "wrong-token"):
                denied = client.get(path, params={"merchantId": "m-001"}, headers={"X-Studio-Internal-Token": bad_token})
                assert denied.status_code == 401, (path, bad_token)
        bad_variant = client.get(
            BASE + f"/api/internal/merchant/jobs/{job_id}/image",
            params={"merchantId": "m-001", "variant": "raw"},
        )
        assert bad_variant.status_code == 400
        assert client.get(BASE + "/api/internal/merchant/jobs/mj-" + "0" * 32, params={"merchantId": "m-001"}).status_code == 404

        # 成片直接写文案：支持 {merchantId, jobId}，跨商家 404
        named = client.post(BASE + "/api/ai/garment-name", json={"merchantId": "m-001", "jobId": job_id})
        assert named.status_code == 200, named.text
        body = named.json()
        assert body["ok"] is True and body["name"] == "平拍针织开衫"
        assert body["sellingPoint"] == "柔和棚拍，版型挺括"
        assert body["tags"] == ["针织", "开衫", "平拍"]
        assert prompt_captured and prompt_captured[-1]["messages"][0]["content"][1]["image_url"]["url"].startswith("data:image/")
        cross_named = client.post(BASE + "/api/ai/garment-name", json={"merchantId": "m-other", "jobId": job_id})
        assert cross_named.status_code == 404
        no_auth_named = client.post(
            BASE + "/api/ai/garment-name",
            json={"merchantId": "m-001", "jobId": job_id},
            headers={"X-Studio-Internal-Token": ""},
        )
        assert no_auth_named.status_code == 401


def test_merchant_preset_selection_rejects_overrides_and_bad_uploads(tmp_path):
    provider = RecordingProvider()
    with cloud_client(tmp_path, provider) as (_app, client, _data_dir):
        configure_basic(client)

        # 服务端创建并绑定自定义平拍预设
        created = client.post(
            BASE + "/api/presets",
            json={"name": "商家平拍专用", "prompt": "自定义商家平拍提示词", "size": "1:1", "channelOverride": "", "modelOverride": ""},
        )
        assert created.status_code == 200, created.text
        custom_id = created.json()["preset"]["id"]
        assert client.put(BASE + "/api/settings", json={"merchantFlatPresetId": custom_id}).status_code == 200

        resp = submit_files(client, "m-preset", [png_bytes(64, 64)])
        assert resp.status_code == 200, resp.text
        final = wait_job(client, "m-preset", resp.json()["jobId"])
        assert final["status"] == "succeeded"
        assert provider.calls[-1]["prompt"] == "自定义商家平拍提示词"
        assert provider.calls[-1]["size"] == "1:1"

        # 显式绑定不存在（被删后）→ 400 MERCHANT_FLAT_PRESET_MISSING
        assert client.delete(BASE + f"/api/presets/{custom_id}").status_code == 200
        gone = submit_files(client, "m-preset", [png_bytes(64, 64)])
        assert gone.status_code == 400, gone.text
        assert gone.json()["error"]["code"] == "MERCHANT_FLAT_PRESET_MISSING"

        # 空提示词预设 → 400 MERCHANT_FLAT_PRESET_INVALID
        assert client.put(BASE + "/api/settings", json={"merchantFlatPresetId": "p-free"}).status_code == 200
        empty_prompt = submit_files(client, "m-preset", [png_bytes(64, 64)])
        assert empty_prompt.status_code == 400
        assert empty_prompt.json()["error"]["code"] == "MERCHANT_FLAT_PRESET_INVALID"

        # 清空配置自动匹配名称含「平拍」的第一个预设（p-flat）
        assert client.put(BASE + "/api/settings", json={"merchantFlatPresetId": ""}).status_code == 200
        auto = submit_files(client, "m-auto", [png_bytes(64, 64)])
        assert auto.status_code == 200, auto.text
        assert wait_job(client, "m-auto", auto.json()["jobId"])["status"] == "succeeded"
        flat = next(p for p in client.get(BASE + "/api/presets").json()["presets"] if p["id"] == "p-flat")
        assert provider.calls[-1]["prompt"] == flat["prompt"]

        # 不接受前端覆盖提示词/模型/渠道/尺寸
        before_calls = len(provider.calls)
        for field, value in (
            ("prompt", "恶意覆盖"),
            ("model", "evil-model"),
            ("channel", "volcengine"),
            ("channelId", "volcengine"),
            ("channelOverride", "volcengine"),
            ("modelOverride", "evil-model"),
            ("channelName", "x"),
            ("size", "9:16"),
        ):
            overridden = submit_files(client, "m-001", [png_bytes(64, 64)], **{field: value})
            assert overridden.status_code == 400, field
            assert overridden.json()["error"]["code"] == "UNSUPPORTED_FIELD", field
        assert len(provider.calls) == before_calls

        # 上传数量 / 损坏图片 / 商户 ID 校验
        too_many = submit_files(client, "m-001", [png_bytes(32, 32) for _ in range(MAX_MERCHANT_REFS + 1)])
        assert too_many.status_code == 400 and too_many.json()["error"]["code"] == "TOO_MANY_REFS"
        bad_image = submit_files(client, "m-001", [b"not-an-image"])
        assert bad_image.status_code == 400
        bad_id = submit_files(client, "../m-001", [png_bytes(32, 32)])
        assert bad_id.status_code == 400 and bad_id.json()["error"]["code"] == "INVALID_MERCHANT_ID"
        no_id = client.post(
            BASE + "/api/internal/merchant/flat-lay",
            files=[("files", ("a.png", png_bytes(32, 32), "image/png"))],
        )
        assert no_id.status_code == 400 and no_id.json()["error"]["code"] == "INVALID_MERCHANT_ID"
        no_refs = client.post(BASE + "/api/internal/merchant/flat-lay", data={"merchantId": "m-001"})
        assert no_refs.status_code == 400


def test_merchant_failure_sanitized_and_not_ready_or_failed_image(tmp_path):
    provider = RecordingProvider(error=ProviderError(f"上游拒绝，密钥 {MERCHANT_SECRET}", "UPSTREAM_ERROR", 502))
    with cloud_client(tmp_path, provider) as (_app, client, _data_dir):
        configure_basic(client)
        resp = submit_files(client, "m-fail", [png_bytes(64, 64)])
        assert resp.status_code == 200, resp.text
        job_id = resp.json()["jobId"]
        final = wait_job(client, "m-fail", job_id)
        assert set(final.keys()) == {"jobId", "status", "error"}
        assert final["status"] == "failed" and final["error"]
        assert MERCHANT_SECRET not in json.dumps(final, ensure_ascii=False)
        for leaked in ("gpt-image-test", "openai_compat", "prompt", "channelName", "cost"):
            assert leaked not in json.dumps(final, ensure_ascii=False)
        image = client.get(BASE + f"/api/internal/merchant/jobs/{job_id}/image", params={"merchantId": "m-fail"})
        assert image.status_code == 409
        assert image.json()["error"]["code"] == "MERCHANT_JOB_FAILED"

    # 运行中的任务请求图片 → 409 MERCHANT_JOB_NOT_READY
    gate = threading.Event()
    slow = RecordingProvider()
    slow.gate = gate
    with cloud_client(tmp_path, slow, data_name="cloud-data-2") as (_app, client, _data_dir):
        configure_basic(client)
        resp = submit_files(client, "m-slow", [png_bytes(64, 64)])
        assert resp.status_code == 200, resp.text
        job_id = resp.json()["jobId"]
        assert slow.started.wait(3)
        status = get_status(client, "m-slow", job_id).json()
        assert status["status"] in ("running", "queued")
        not_ready = client.get(BASE + f"/api/internal/merchant/jobs/{job_id}/image", params={"merchantId": "m-slow"})
        assert not_ready.status_code == 409
        assert not_ready.json()["error"]["code"] == "MERCHANT_JOB_NOT_READY"
        gate.set()
        assert wait_job(client, "m-slow", job_id)["status"] == "succeeded"


def test_merchant_flat_pipeline_keyframes_and_request_id(tmp_path):
    provider = RecordingProvider()
    with cloud_client(tmp_path, provider) as (_app, client, _data_dir):
        configure_basic(client)

        def submit(images, **extra):
            files = [
                ("files", (f"keyframe{i}.png", data, "image/png"))
                for i, data in enumerate(images, 1)
            ]
            return client.post(
                BASE + "/api/internal/merchant/flat-lay",
                data={"merchantId": "m-pipe", **extra},
                files=files,
            )

        five = [png_bytes(32 + i * 2, 32) for i in range(MAX_MERCHANT_FRAME_REFS)]
        resp = submit(five, pipelineKeyframes="1", requestId="req-flat-1")
        assert resp.status_code == 200, resp.text
        job_id = resp.json()["jobId"]
        final = wait_job(client, "m-pipe", job_id)
        assert final["status"] == "succeeded"
        assert len(provider.calls[-1]["images"]) == MAX_MERCHANT_FRAME_REFS

        # 相同 requestId 幂等返回同一个任务，不重复生成
        duplicate = submit(five, pipelineKeyframes="true", requestId="req-flat-1")
        assert duplicate.status_code == 200, duplicate.text
        assert duplicate.json()["jobId"] == job_id
        assert duplicate.json()["status"] == "succeeded"
        assert len(provider.calls) == 1

        too_many_flagged = submit(
            [png_bytes(32, 32) for _ in range(MAX_MERCHANT_FRAME_REFS + 1)],
            pipelineKeyframes="1",
        )
        assert too_many_flagged.status_code == 400
        assert too_many_flagged.json()["error"]["code"] == "TOO_MANY_REFS"
        too_many_plain = submit([png_bytes(32, 32) for _ in range(MAX_MERCHANT_REFS + 1)])
        assert too_many_plain.status_code == 400
        assert too_many_plain.json()["error"]["code"] == "TOO_MANY_REFS"


def test_merchant_flat_lay_from_video_session_and_ttl_cleanup(tmp_path):
    provider = RecordingProvider()
    pick_content = json.dumps(
        {
            "picks": [
                {"index": 1, "category": "正面全景", "reason": "正面完整清晰"},
                {"index": 5, "category": "面料纹理", "reason": "纹理可辨"},
            ],
            "garmentPrompt": "商家抽帧测试服装。",
        },
        ensure_ascii=False,
    )

    def pick_handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": pick_content}}]})

    with cloud_client(tmp_path, provider, httpx.MockTransport(pick_handler)) as (app, client, data_dir):
        configure_basic(client)
        video = small_video_bytes()
        extracted = client.post(
            BASE + "/api/video-frames/extract?targetFrames=12&filename=test.mp4",
            headers={"Content-Type": "video/mp4"},
            content=video,
        )
        assert extracted.status_code == 200, extracted.text
        session = extracted.json()["session"]
        session_id = session["id"]
        frame_count = len(session["frames"])
        assert frame_count >= 2

        # 复用现有 AI 挑图接口：只写临时会话，不写管理员历史
        picked = client.post(BASE + f"/api/video-frames/sessions/{session_id}/ai-pick")
        assert picked.status_code == 200, picked.text
        picked_session = picked.json()["session"]
        assert picked_session["aiPick"]["picks"][0]["index"] == 0
        assert picked_session["aiPick"]["garmentPrompt"] == "商家抽帧测试服装。"

        resp = client.post(
            BASE + "/api/internal/merchant/flat-lay",
            json={"merchantId": "m-video", "sessionId": session_id, "frameIndices": [0, 4, 11]},
        )
        assert resp.status_code == 200, resp.text
        job_id = resp.json()["jobId"]
        final = wait_job(client, "m-video", job_id)
        assert final["status"] == "succeeded"
        assert len(provider.calls[-1]["images"]) == 3

        # 视频抽帧允许最多 5 张（图片上传仍为 1~3 张）
        assert MAX_MERCHANT_FRAME_REFS == 5
        five = client.post(
            BASE + "/api/internal/merchant/flat-lay",
            json={"merchantId": "m-video", "sessionId": session_id, "frameIndices": [0, 1, 2, 3, 4]},
        )
        assert five.status_code == 200, five.text
        five_job_id = five.json()["jobId"]
        five_final = wait_job(client, "m-video", five_job_id)
        assert five_final["status"] == "succeeded"
        assert len(provider.calls[-1]["images"]) == MAX_MERCHANT_FRAME_REFS

        # 抽帧与商家任务均不写入管理员 history.json
        history_path = data_dir / "data" / "history.json"
        history_doc = json.loads(history_path.read_text(encoding="utf-8")) if history_path.is_file() else {"items": []}
        assert history_doc["items"] == []
        assert job_id not in json.dumps(history_doc)
        assert five_job_id not in json.dumps(history_doc)

        # frameIndices 校验：重复、超过 5 张、越界均拒绝
        for bad_indices, expected in (
            ([0, 0], "INVALID_ARGUMENT"),
            ([0, 1, 2, 3, 4, 5], "INVALID_ARGUMENT"),
            ([999], "INVALID_ARGUMENT"),
        ):
            bad = client.post(
                BASE + "/api/internal/merchant/flat-lay",
                json={"merchantId": "m-video", "sessionId": session_id, "frameIndices": bad_indices},
            )
            assert bad.status_code == 400, bad
            assert bad.json()["error"]["code"] == expected

        # 24h 清理：抽帧会话与商家任务目录
        job_dir = data_dir / "tmp" / "merchant-jobs" / "m-video" / job_id
        meta_path = job_dir / "job.json"
        old = time.time() - MERCHANT_JOB_TTL_SECONDS - 60
        os.utime(meta_path, (old, old))
        removed = app.state.merchant_job_service.cleanup_expired()
        assert removed >= 1
        assert not job_dir.exists()
        assert get_status(client, "m-video", job_id).status_code == 404

        frame_session_dir = data_dir / "tmp" / "frame-sessions" / session_id
        assert frame_session_dir.is_dir()
        session_meta = frame_session_dir / "session.json"
        os.utime(session_meta, (old, old))
        assert app.state.frame_pack_service.cleanup_expired() >= 1
        assert not frame_session_dir.exists()

    # 重启恢复：遗留 queued/running 的磁盘任务在启动时标记为 failed
    data_dir = tmp_path / "recover-data"
    app2 = create_app(data_dir=data_dir, token=TEST_TOKEN, cloud_mode=True, internal_token=CLOUD_TOKEN, base_path=BASE)
    job_id = "mj-" + "1" * 32
    job_dir = data_dir / "tmp" / "merchant-jobs" / "m-rec" / job_id
    job_dir.mkdir(parents=True)
    (job_dir / "job.json").write_text(
        json.dumps(
            {
                "version": 1,
                "jobId": job_id,
                "merchantId": "m-rec",
                "status": "queued",
                "error": "",
                "createdAt": "",
                "updatedAt": "",
                "presetId": "p-flat",
                "files": {},
            },
            ensure_ascii=False,
        ),
        encoding="utf-8",
    )
    app2.state.merchant_job_service.recover_on_startup()
    meta = json.loads((job_dir / "job.json").read_text(encoding="utf-8"))
    assert meta["status"] == "failed" and "重启" in meta["error"]


def test_video_extract_global_concurrency_limit(tmp_path, monkeypatch):
    app = create_app(data_dir=tmp_path / "concurrency-data", token=TEST_TOKEN)
    entered = threading.Event()
    release = threading.Event()
    active = 0
    active_lock = threading.Lock()

    def fake_extract_session(video_path, *, filename, target_frames):
        nonlocal active
        with active_lock:
            active += 1
            if active >= VIDEO_EXTRACT_CONCURRENCY:
                entered.set()
        release.wait(5)
        return {
            "id": "vf-" + "0" * 32,
            "filename": filename,
            "video": {},
            "targetFrames": target_frames,
            "frames": [],
            "aiPick": None,
        }

    monkeypatch.setattr(app.state.frame_pack_service, "extract_session", fake_extract_session)

    async def scenario():
        headers = {"X-ST-Token": TEST_TOKEN, "Content-Type": "video/mp4"}
        async with app.router.lifespan_context(app):
            transport = httpx.ASGITransport(app=app)
            async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
                async def start(name):
                    return await client.post(
                        f"/api/video-frames/extract?targetFrames=12&filename={name}.mp4",
                        headers=headers,
                        content=b"fake-video-bytes",
                    )

                first = asyncio.create_task(start("a"))
                second = asyncio.create_task(start("b"))
                assert await asyncio.to_thread(entered.wait, 4)
                third = await start("c")
                assert third.status_code == 429
                assert third.json()["error"]["code"] == "VIDEO_EXTRACT_BUSY"
                release.set()
                r1, r2 = await asyncio.gather(first, second)
                assert r1.status_code == 200, r1.text
                assert r2.status_code == 200, r2.text
                # 槽位释放后可继续抽帧
                after = await start("d")
                assert after.status_code == 200, after.text
                assert app.state.video_extract_active == 0

    asyncio.run(scenario())


def test_frontend_settings_wires_merchant_flat_preset():
    source = (Path(__file__).resolve().parents[1] / "src" / "static" / "js" / "app.js").read_text(encoding="utf-8")
    assert "set-merchant-flat-preset" in source
    assert "merchantFlatPresetId" in source
    assert "merchantFlatPresetInfo" in source
