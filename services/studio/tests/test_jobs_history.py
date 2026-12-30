"""生成任务与历史图池：MockTransport / 本地 loopback mock 服务（慢响应、失败、取消、超时、14 张上限、自定义尺寸）。"""
from __future__ import annotations

import asyncio
import base64
import io
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from conftest import TEST_TOKEN
from server.app import create_app
from server.providers import ProviderClient

TERMINAL = ("succeeded", "failed", "cancelled")


def image_bytes(width: int = 320, height: int = 240, fmt: str = "PNG", color=(90, 140, 200)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format=fmt)
    return buffer.getvalue()


def b64_response(raw: bytes):
    return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(raw).decode("ascii")}]})


def build_client(tmp_data_dir, handler=None, *, provider=None, **provider_kwargs):
    if provider is None:
        provider = ProviderClient(transport=httpx.MockTransport(handler), **provider_kwargs)
    app = create_app(
        data_dir=tmp_data_dir,
        token=TEST_TOKEN,
        open_directory=lambda path: None,
        provider_client=provider,
    )
    client = TestClient(app)
    client.__enter__()
    client.headers.update({"X-ST-Token": TEST_TOKEN})
    return client


class ForcedTimeoutProvider(ProviderClient):
    """把调用方传入的 timeout 压到很小，用于验证超时路径（不影响设置超时透传测试）。"""

    def __init__(self, forced: float, **kwargs):
        super().__init__(**kwargs)
        self.forced = forced

    async def generate(self, **kwargs):  # type: ignore[override]
        kwargs["timeout"] = self.forced
        return await super().generate(**kwargs)


def configure_channel(client, channel: str, endpoint: str, api_key: str = "sk-job-secret"):
    response = client.put("/api/settings", json={"channels": {channel: {"endpoint": endpoint}}})
    assert response.status_code == 200, response.text
    response = client.put("/api/secrets", json={"channel": channel, "apiKey": api_key})
    assert response.status_code == 200, response.text


def submit_and_wait(client, payload: dict, timeout: float = 8.0) -> dict:
    response = client.post("/api/generate", json=payload)
    assert response.status_code == 200, response.text
    job = response.json()["job"]
    assert job["status"] in ("queued", "preparing", "running")
    deadline = time.time() + timeout
    while time.time() < deadline:
        current = client.get(f"/api/jobs/{job['id']}").json()["job"]
        if current["status"] in TERMINAL:
            return current
        time.sleep(0.02)
    raise AssertionError("job did not finish in time")


def wait_for_status(client, job_id: str, statuses: tuple[str, ...], timeout: float = 5.0) -> dict:
    deadline = time.time() + timeout
    while time.time() < deadline:
        current = client.get(f"/api/jobs/{job_id}").json()["job"]
        if current["status"] in statuses:
            return current
        time.sleep(0.02)
    raise AssertionError(f"job {job_id} never reached {statuses}")


@pytest.fixture
def mock_env(tmp_data_dir):
    generated = image_bytes(320, 240)
    captured: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(
            {
                "url": str(request.url),
                "method": request.method,
                "headers": dict(request.headers),
                "body": request.read(),
            }
        )
        return b64_response(generated)

    client = build_client(tmp_data_dir, handler)
    configure_channel(client, "openai_compat", "https://mock.local/v1", "sk-job-secret")
    yield client, captured, generated
    client.__exit__(None, None, None)


def test_generate_success_writes_images_history_snapshots_and_receipts(mock_env, tmp_data_dir):
    client, captured, generated = mock_env
    # 资产参考图 + 本地上传参考图
    asset = client.post(
        "/api/assets",
        files={"file": ("model.png", image_bytes(300, 300), "image/png")},
        data={"name": "模特A", "category": "模特资产"},
    ).json()["asset"]
    local_ref = client.post("/api/refs", files={"file": ("local.png", image_bytes(260, 260), "image/png")}).json()["ref"]

    job = submit_and_wait(
        client,
        {
            "presetId": "p-flat",
            "prompt": "白底平拍",
            "size": "4:3",
            "channelOverride": "",
            "modelOverride": "",
            "refs": [
                {"kind": "asset", "sourceId": asset["id"], "label": "模特A", "source": "资产库"},
                {"kind": "local", "sourceId": local_ref["id"], "label": "local", "source": "本地图"},
            ],
        },
    )
    assert job["status"] == "succeeded", job
    item = job["result"]["historyItem"]
    assert item["id"].startswith("h-")
    assert item["kind"] == "generated"
    assert item["presetName"] == "平拍图"
    assert item["prompt"] == "白底平拍"
    assert item["size"] == "4:3"
    assert item["channelId"] == "openai_compat"
    assert item["model"] == "gpt-image-2"
    assert item["width"] == 320 and item["height"] == 240
    assert len(item["refs"]) == 2
    assert all(ref["snapshot"] and not ref["missing"] for ref in item["refs"])
    assert item["refs"][0]["snapshotUrl"].startswith(f"/api/history-refs/{item['id']}/0")

    # 请求内容：openai compat 多图参考 → /images/edits multipart image[] 与 2K 尺寸
    assert captured and captured[0]["url"] == "https://mock.local/v1/images/edits"
    body = captured[0]["body"]
    assert body.count(b'name="image[]"') == 2
    assert b"2048x1536" in body

    # 磁盘落盘：原图 + 缩略图 + 参考图缩略快照
    data_dir = tmp_data_dir
    assert (data_dir / "images" / "originals" / f"{item['id']}.png").is_file()
    assert (data_dir / "images" / "thumbs" / f"{item['id']}.jpg").is_file()
    assert (data_dir / "images" / "refs" / item["id"] / "1.jpg").is_file()
    assert (data_dir / "images" / "refs" / item["id"] / "2.jpg").is_file()
    raw_history = json.loads((data_dir / "data" / "history.json").read_text(encoding="utf-8"))
    assert raw_history["items"][0]["id"] == item["id"]
    assert raw_history["currentSessionId"] in {s["id"] for s in raw_history["sessions"]}

    # 图片读取端点
    assert client.get(f"/api/thumbs/history/{item['id']}").content[:2] == b"\xff\xd8"
    original = client.get(f"/api/images/history/{item['id']}")
    assert original.status_code == 200 and original.content == generated
    snapshot = client.get(f"/api/history-refs/{item['id']}/0")
    assert snapshot.status_code == 200 and snapshot.content[:2] == b"\xff\xd8"
    assert client.get(f"/api/thumbs/refs/{local_ref['id']}").status_code == 200
    assert client.get(f"/api/images/refs/{local_ref['id']}").status_code == 200

    # 状态接口包含历史与会话
    state = client.get("/api/state").json()
    assert len(state["history"]) == 1 and state["history"][0]["id"] == item["id"]
    assert state["sessions"] and state["currentSessionId"] == state["sessions"][0]["id"]
    assert state["history"][0]["sessionId"] == state["currentSessionId"]

    # 日志不包含密钥明文
    log = (data_dir / "logs" / "app.log").read_text(encoding="utf-8")
    assert "sk-job-secret" not in log


def test_concurrency_limit_one_queues_extra_and_runs_fifo(tmp_data_dir):
    generated = image_bytes(160, 120)
    state = {"calls": 0, "active": 0, "peak": 0}

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        state["calls"] += 1
        state["active"] += 1
        state["peak"] = max(state["peak"], state["active"])
        await asyncio.sleep(0.15)
        state["active"] -= 1
        return b64_response(generated)

    client = build_client(tmp_data_dir, slow_handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        assert client.put("/api/settings", json={"maxConcurrentJobs": 1}).status_code == 200
        payload = {"presetId": "p-free", "prompt": "p", "size": "1024x1024", "refs": []}
        first = client.post("/api/generate", json=payload).json()["job"]
        second = client.post("/api/generate", json=payload).json()["job"]
        assert first["status"] in ("preparing", "running")
        assert second["status"] == "queued"
        assert second["queuePosition"] == 1
        assert "task" not in second
        # 活跃任务全量列表（刷新恢复占位卡用）
        listed = client.get("/api/jobs").json()["jobs"]
        assert [job["id"] for job in listed] == [first["id"], second["id"]]
        assert listed[0]["summary"]["presetName"] == "自由出图"
        assert listed[0]["summary"]["size"] == "1024x1024"
        assert listed[1]["status"] == "queued" and listed[1]["queuePosition"] == 1
        # 活跃任务不可忽略
        early = client.post(f"/api/jobs/{first['id']}/dismiss")
        assert early.status_code == 409 and early.json()["error"]["code"] == "JOB_ACTIVE"
        # 第一个完成前，第二个不应发起上游请求
        wait_for_status(client, first["id"], ("succeeded",))
        wait_for_status(client, second["id"], ("succeeded",))
        assert state["peak"] == 1
        assert state["calls"] == 2
        history = client.get("/api/state").json()["history"]
        assert len(history) == 2
        # 全部完成后列表为空（成功任务只通过历史图池呈现）
        assert client.get("/api/jobs").json()["jobs"] == []
    finally:
        client.__exit__(None, None, None)


def test_default_concurrency_three_runs_parallel_and_fourth_queues(tmp_data_dir):
    generated = image_bytes(160, 120)
    state = {"calls": 0, "active": 0, "peak": 0}

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        state["calls"] += 1
        state["active"] += 1
        state["peak"] = max(state["peak"], state["active"])
        await asyncio.sleep(0.25)
        state["active"] -= 1
        return b64_response(generated)

    client = build_client(tmp_data_dir, slow_handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        payload = {"presetId": "p-free", "prompt": "parallel", "size": "1:1", "refs": []}
        jobs = [client.post("/api/generate", json=payload).json()["job"] for _ in range(4)]
        assert all(job["status"] in ("preparing", "running") for job in jobs[:3])
        assert jobs[3]["status"] == "queued" and jobs[3]["queuePosition"] == 1
        listed = client.get("/api/jobs").json()["jobs"]
        assert len(listed) == 4
        # 完成三个中的任意一个后，第 4 个自动出队执行
        wait_for_status(client, jobs[0]["id"], ("succeeded",))
        deadline = time.time() + 3.0
        started = False
        while time.time() < deadline:
            current = client.get(f"/api/jobs/{jobs[3]['id']}").json()["job"]
            if current["status"] in ("preparing", "running", "succeeded"):
                started = True
                break
            time.sleep(0.02)
        assert started
        for job in jobs:
            assert wait_for_status(client, job["id"], ("succeeded",), timeout=6.0)["status"] == "succeeded"
        assert state["peak"] == 3
        assert state["calls"] == 4
        assert len(client.get("/api/state").json()["history"]) == 4
    finally:
        client.__exit__(None, None, None)


def test_concurrent_success_persists_all_history_items(tmp_data_dir):
    arrived = {"count": 0}
    gate = asyncio.Event()

    async def barrier_handler(request: httpx.Request) -> httpx.Response:
        arrived["count"] += 1
        if arrived["count"] >= 3:
            gate.set()
        try:
            await asyncio.wait_for(gate.wait(), timeout=2.0)
        except asyncio.TimeoutError:
            pass
        return b64_response(image_bytes(160, 120))

    client = build_client(tmp_data_dir, barrier_handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        payload = {"presetId": "p-free", "prompt": "并发落盘", "size": "1:1", "refs": []}
        ids = [client.post("/api/generate", json=payload).json()["job"]["id"] for _ in range(3)]
        for job_id in ids:
            assert wait_for_status(client, job_id, ("succeeded",), timeout=6.0)["status"] == "succeeded"
        state = client.get("/api/state").json()
        assert len(state["history"]) == 3
        raw = json.loads((tmp_data_dir / "data" / "history.json").read_text(encoding="utf-8"))
        assert len(raw["items"]) == 3 and len({item["id"] for item in raw["items"]}) == 3
        originals = sorted(p.name for p in (tmp_data_dir / "images" / "originals").glob("h-*"))
        assert len(originals) == 3
        log = (tmp_data_dir / "logs" / "app.log").read_text(encoding="utf-8")
        assert log.count("generate succeeded") == 3
        assert "sk-job-secret" not in log
    finally:
        client.__exit__(None, None, None)


def test_cancel_queued_and_concurrent_job_isolation(tmp_data_dir):
    state = {"calls": 0}

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        state["calls"] += 1
        await asyncio.sleep(0.35)
        return b64_response(image_bytes(160, 120))

    client = build_client(tmp_data_dir, slow_handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        assert client.put("/api/settings", json={"maxConcurrentJobs": 1}).status_code == 200
        payload = {"presetId": "p-free", "prompt": "p", "size": "1:1", "refs": []}
        first = client.post("/api/generate", json=payload).json()["job"]
        queued = client.post("/api/generate", json={"prompt": "queued-cancel", "presetName": "排队取消", "size": "1:1", "refs": []}).json()["job"]
        assert queued["status"] == "queued"
        cancelled = client.post(f"/api/jobs/{queued['id']}/cancel").json()["job"]
        assert cancelled["status"] == "cancelled"
        wait_for_status(client, first["id"], ("succeeded",))
        time.sleep(0.1)
        assert state["calls"] == 1  # 排队取消的任务从未发往上游
        assert client.get("/api/jobs").json()["jobs"] == []
        assert len(client.get("/api/state").json()["history"]) == 1

        # 并发 2：取消其中一个不影响另一个成功
        assert client.put("/api/settings", json={"maxConcurrentJobs": 2}).status_code == 200
        job_a = client.post("/api/generate", json={"prompt": "cancel-a", "presetName": "A", "size": "1:1", "refs": []}).json()["job"]
        job_b = client.post("/api/generate", json={"prompt": "keep-b", "presetName": "B", "size": "1:1", "refs": []}).json()["job"]
        assert job_a["status"] in ("preparing", "running") and job_b["status"] in ("preparing", "running")
        assert client.post(f"/api/jobs/{job_a['id']}/cancel").json()["job"]["status"] == "cancelled"
        assert wait_for_status(client, job_b["id"], ("succeeded",))["status"] == "succeeded"
        history = client.get("/api/state").json()["history"]
        assert len(history) == 2
        prompts = {item["prompt"] for item in history}
        assert "keep-b" in prompts and "cancel-a" not in prompts and "queued-cancel" not in prompts
        assert client.get(f"/api/jobs/{job_a['id']}").json()["job"]["status"] == "cancelled"
    finally:
        client.__exit__(None, None, None)


def test_failed_job_listed_with_task_snapshot_and_dismiss(tmp_data_dir):
    key = "sk-failing-secret-999"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": f"invalid key {key}"}})

    client = build_client(tmp_data_dir, handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1", key)
        local_ref = client.post("/api/refs", files={"file": ("r.png", image_bytes(200, 200), "image/png")}).json()["ref"]
        job = submit_and_wait(
            client,
            {
                "presetId": "p-free",
                "prompt": "失败重试测试",
                "size": "4:3",
                "channelOverride": "",
                "modelOverride": "custom-model-9",
                "refs": [{"kind": "local", "sourceId": local_ref["id"], "label": "r", "source": "本地图"}],
            },
        )
        assert job["status"] == "failed" and key not in job["error"]
        assert "task" in job  # 失败任务携带可重试/装回左栏的参数快照
        task = job["task"]
        assert task["prompt"] == "失败重试测试" and task["size"] == "4:3" and task["modelOverride"] == "custom-model-9"
        assert task["presetId"] == "p-free" and task["refs"] == [{"kind": "local", "sourceId": local_ref["id"], "label": "r", "source": "本地图"}]
        assert job["summary"]["presetName"] == "自由出图" and job["summary"]["size"] == "4:3" and job["summary"]["refCount"] == 1

        listed = client.get("/api/jobs").json()["jobs"]
        assert [j["id"] for j in listed] == [job["id"]]
        assert listed[0]["status"] == "failed" and listed[0]["task"]["prompt"] == "失败重试测试"
        assert key not in json.dumps(listed, ensure_ascii=False)
        # 忽略后不再出现在列表（刷新页面不再弹失败卡），单条查询仍可追溯
        assert client.post(f"/api/jobs/{job['id']}/dismiss").status_code == 200
        assert client.get("/api/jobs").json()["jobs"] == []
        assert client.get(f"/api/jobs/{job['id']}").json()["job"]["status"] == "failed"
        assert client.post(f"/api/jobs/{job['id']}/dismiss").status_code == 200  # 幂等
        # 失败不写历史、不残留原图
        assert client.get("/api/state").json()["history"] == []
        assert not list((tmp_data_dir / "images" / "originals").glob("h-*"))
    finally:
        client.__exit__(None, None, None)


def test_generate_passes_settings_timeout_and_logs_stage_timings(tmp_data_dir):
    captured: dict = {}

    def handler(request: httpx.Request) -> httpx.Response:
        return b64_response(image_bytes(200, 150))

    provider = ProviderClient(transport=httpx.MockTransport(handler))
    original_generate = provider.generate

    async def spy_generate(**kwargs):
        captured["timeout"] = kwargs.get("timeout")
        captured["timings"] = kwargs.get("timings")
        return await original_generate(**kwargs)

    provider.generate = spy_generate  # type: ignore[method-assign]
    app = create_app(
        data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda path: None, provider_client=provider
    )
    with TestClient(app) as client:
        client.headers.update({"X-ST-Token": TEST_TOKEN})
        configure_channel(client, "openai_compat", "https://mock.local/v1", "sk-job-secret")
        job = submit_and_wait(client, {"presetId": "p-free", "prompt": "timing", "size": "1:1", "refs": []})
        assert job["status"] == "succeeded"
        assert captured["timeout"] == 360.0  # 默认 360s
        assert isinstance(captured["timings"], dict) and "request_ms" in captured["timings"]
        # 设置页可调 60–600s，并实际传入适配器
        assert client.put("/api/settings", json={"openaiTimeoutSeconds": 60}).status_code == 200
        job = submit_and_wait(client, {"presetId": "p-free", "prompt": "timing-60", "size": "1:1", "refs": []})
        assert job["status"] == "succeeded" and captured["timeout"] == 60.0
        assert client.put("/api/settings", json={"openaiTimeoutSeconds": 601}).status_code == 400
        assert client.put("/api/settings", json={"openaiTimeoutSeconds": 59}).status_code == 400
        # 非 openai 渠道不传该超时（None → 适配器默认）
        assert client.put("/api/settings", json={"channels": {"volcengine": {"endpoint": "https://volc.local/api/v3/images/generations"}}}).status_code == 200
        assert client.put("/api/secrets", json={"channel": "volcengine", "apiKey": "k-volc"}).status_code == 200
        # 同一 provider 的 transport 对火山响应同样返回 data[0].b64_json
        job = submit_and_wait(client, {"presetId": None, "presetName": "火山", "prompt": "v", "size": "1:1", "channelOverride": "volcengine", "refs": []})
        assert job["status"] == "succeeded" and captured["timeout"] is None
    log = (tmp_data_dir / "logs" / "app.log").read_text(encoding="utf-8")
    lines = [line for line in log.splitlines() if "generate succeeded" in line]
    assert len(lines) == 3
    for line in lines:
        for field in ("queue_ms=", "request_ms=", "download_ms=", "save_ms=", "total_ms="):
            assert field in line, line
    assert "sk-job-secret" not in log
    assert "k-volc" not in log


def test_failure_keeps_no_history_and_returns_sanitized_error(tmp_data_dir):
    key = "sk-failing-secret-999"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(401, json={"error": {"message": f"invalid key {key}"}})

    client = build_client(tmp_data_dir, handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1", key)
        job = submit_and_wait(
            client,
            {"presetId": "p-free", "prompt": "p", "size": "1:1", "refs": []},
        )
        assert job["status"] == "failed"
        assert "API 密钥无效或已失效" in job["error"]
        assert key not in job["error"]
        assert job["result"] is None
        assert client.get("/api/state").json()["history"] == []
        assert not list((tmp_data_dir / "images" / "originals").glob("h-*"))
    finally:
        client.__exit__(None, None, None)


def test_cancel_running_job_leaves_no_history_and_allows_new_job(tmp_data_dir):
    import asyncio

    calls = []

    async def slow_handler(request: httpx.Request) -> httpx.Response:
        calls.append(1)
        await asyncio.sleep(0.6)
        return b64_response(image_bytes())

    client = build_client(tmp_data_dir, slow_handler, generate_timeout=5.0)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        payload = {"presetId": "p-free", "prompt": "p", "size": "1:1", "refs": []}
        job = client.post("/api/generate", json=payload).json()["job"]
        wait_for_status(client, job["id"], ("running", "preparing"))
        cancelled = client.post(f"/api/jobs/{job['id']}/cancel").json()["job"]
        assert cancelled["status"] == "cancelled"
        assert cancelled["error"] == "已取消。"
        time.sleep(0.2)
        final = client.get(f"/api/jobs/{job['id']}").json()["job"]
        assert final["status"] == "cancelled"
        assert client.get("/api/state").json()["history"] == []
        # 取消后可立即重新提交
        again = submit_and_wait(client, payload)
        assert again["status"] == "succeeded"
        assert len(calls) == 2
    finally:
        client.__exit__(None, None, None)


def test_generate_timeout_marks_failed(tmp_data_dir):
    async def slow_handler(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.5)
        return b64_response(image_bytes())

    provider = ForcedTimeoutProvider(0.08, transport=httpx.MockTransport(slow_handler))
    client = build_client(tmp_data_dir, provider=provider)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        started = time.time()
        job = submit_and_wait(
            client,
            {"presetId": "p-free", "prompt": "p", "size": "1:1", "refs": []},
        )
        elapsed = time.time() - started
        assert job["status"] == "failed"
        assert "请求超时" in job["error"]
        assert elapsed < 2.0
        assert client.get("/api/state").json()["history"] == []
        log = (tmp_data_dir / "logs" / "app.log").read_text(encoding="utf-8")
        assert "generate failed" in log and "code=TIMEOUT" in log and "request_ms=" in log
    finally:
        client.__exit__(None, None, None)


def test_14_ref_limit_custom_size_passthrough_and_missing_ref(tmp_data_dir):
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append({"url": str(request.url), "body": request.read()})
        return b64_response(image_bytes())

    client = build_client(tmp_data_dir, handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        refs = []
        for _ in range(14):
            ref = client.post("/api/refs", files={"file": ("r.png", image_bytes(200, 200), "image/png")}).json()["ref"]
            refs.append({"kind": "local", "sourceId": ref["id"], "label": "r", "source": "本地图"})
        payload = {"presetId": "p-free", "prompt": "p", "size": "3000x2000-custom", "refs": refs}
        # 15 张：前端/后端在发起请求前拒绝
        too_many = client.post("/api/generate", json={**payload, "refs": refs + refs[:1]})
        assert too_many.status_code == 400
        assert too_many.json()["error"]["code"] == "TOO_MANY_REFS"
        assert captured == []

        # 14 张 + 自定义尺寸原样透传（multipart size 字段）
        job = submit_and_wait(client, payload)
        assert job["status"] == "succeeded", job
        assert captured[0]["body"].count(b'name="image[]"') == 14
        assert b"3000x2000-custom" in captured[0]["body"]

        # 删除本地参考图源文件 → 生成前明确提示缺失
        ref_id = refs[0]["sourceId"]
        for candidate in (tmp_data_dir / "images" / "originals").glob(ref_id + ".*"):
            candidate.unlink()
        missing = client.post("/api/generate", json={**payload, "refs": refs[:1]})
        assert missing.status_code == 400
        assert missing.json()["error"]["code"] == "REF_MISSING"
    finally:
        client.__exit__(None, None, None)


def test_channel_three_layer_resolution(tmp_data_dir):
    captured = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(json.loads(request.read()))
        encoded = base64.b64encode(image_bytes()).decode("ascii")
        if request.url.host == "sf.local":
            return httpx.Response(200, json={"images": [{"b64_json": encoded}]})
        return httpx.Response(200, json={"data": [{"b64_json": encoded}]})

    client = build_client(tmp_data_dir, handler)
    try:
        settings = client.put(
            "/api/settings",
            json={
                "globalChannel": "openai_compat",
                "globalModel": "global-model-id",
                "channels": {
                    "openai_compat": {"endpoint": "https://mock.local/v1"},
                    "volcengine": {"endpoint": "https://volc.local/api/v3/images/generations", "model": "volc-cfg-model"},
                    "siliconflow": {"endpoint": "https://sf.local/v1/images/generations", "model": "sf-cfg-model"},
                },
            },
        )
        assert settings.status_code == 200
        for channel in ("openai_compat", "volcengine", "siliconflow"):
            assert client.put("/api/secrets", json={"channel": channel, "apiKey": f"k-{channel}"}).status_code == 200

        # 1) 预设覆盖（p-detail: 火山方舟 + 预设模型）
        job = submit_and_wait(client, {"presetId": "p-detail", "prompt": "p", "size": "4:3", "refs": []})
        assert job["status"] == "succeeded"
        assert job["result"]["historyItem"]["channelId"] == "volcengine"
        assert job["result"]["historyItem"]["model"] == "doubao-seedream-4-0"
        assert captured[-1]["model"] == "doubao-seedream-4-0"

        # 2) 左栏临时切换渠道：覆盖预设渠道，模型取该渠道配置默认模型
        job = submit_and_wait(
            client, {"presetId": "p-detail", "prompt": "p", "size": "4:3", "channelOverride": "siliconflow", "refs": []}
        )
        assert job["status"] == "succeeded"
        assert job["result"]["historyItem"]["channelId"] == "siliconflow"
        assert job["result"]["historyItem"]["model"] == "sf-cfg-model"
        assert captured[-1]["model"] == "sf-cfg-model"

        # 3) 跟随全局 + 左栏自由模型 ID 透传
        job = submit_and_wait(
            client, {"presetId": None, "presetName": "自由", "prompt": "p", "size": "1:1", "modelOverride": "my/free-ID-42", "refs": []}
        )
        assert job["status"] == "succeeded"
        assert job["result"]["historyItem"]["channelId"] == "openai_compat"
        assert job["result"]["historyItem"]["model"] == "my/free-ID-42"
        assert captured[-1]["model"] == "my/free-ID-42"
    finally:
        client.__exit__(None, None, None)


def test_missing_key_and_missing_assets_ref_are_rejected_before_job(mock_env):
    client, captured, _ = mock_env
    asset = client.post(
        "/api/assets",
        files={"file": ("a.png", image_bytes(300, 300), "image/png")},
        data={"name": "A", "category": "模特资产"},
    ).json()["asset"]
    assert client.delete(f"/api/assets/{asset['id']}").status_code == 200
    response = client.post(
        "/api/generate",
        json={
            "presetId": "p-flat",
            "prompt": "p",
            "size": "4:3",
            "refs": [{"kind": "asset", "sourceId": asset["id"], "label": "A", "source": "资产库"}],
        },
    )
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "REF_MISSING"

    # 清除密钥后不发起请求
    assert client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": ""}).status_code == 200
    response = client.post("/api/generate", json={"presetId": "p-flat", "prompt": "p", "size": "4:3", "refs": []})
    assert response.status_code == 400
    assert response.json()["error"]["code"] == "KEY_MISSING"
    assert captured == []


def test_history_import_sessions_delete_and_ref_missing_marker(mock_env, tmp_data_dir):
    client, captured, generated = mock_env
    # 导入原图
    imported = client.post(
        "/api/history/import", files={"file": ("photo.png", image_bytes(300, 200), "image/png")}
    ).json()["item"]
    assert imported["kind"] == "imported"
    assert imported["presetName"] == "导入原图"
    assert imported["size"] == "300 × 200"
    assert imported["width"] == 300 and imported["height"] == 200
    assert imported["file"].startswith("images/originals/h-")
    state = client.get("/api/state").json()
    assert state["history"][0]["id"] == imported["id"]
    assert state["history"][0]["sessionId"] == state["currentSessionId"]

    # 新建会话
    first_session = state["currentSessionId"]
    session2 = client.post("/api/sessions").json()["session"]
    assert session2["name"] == "会话 2"
    state = client.get("/api/state").json()
    assert state["currentSessionId"] == session2["id"]
    assert len(state["sessions"]) == 2
    assert first_session != session2["id"]

    # 在会话 2 生成一张带资产参考的图
    asset = client.post(
        "/api/assets",
        files={"file": ("a.png", image_bytes(300, 300), "image/png")},
        data={"name": "模特B", "category": "模特资产"},
    ).json()["asset"]
    job = submit_and_wait(
        client,
        {
            "presetId": "p-flat",
            "prompt": "p",
            "size": "4:3",
            "refs": [{"kind": "asset", "sourceId": asset["id"], "label": "模特B", "source": "资产库"}],
        },
    )
    item = job["result"]["historyItem"]
    assert item["sessionId"] == session2["id"]
    # 删除资产后历史参考图标记 missing 但快照仍在
    assert client.delete(f"/api/assets/{asset['id']}").status_code == 200
    state = client.get("/api/state").json()
    generated_item = next(entry for entry in state["history"] if entry["id"] == item["id"])
    assert generated_item["refs"][0]["missing"] is True
    assert client.get(generated_item["refs"][0]["snapshotUrl"]).status_code == 200

    # 手动删除导入原图：元数据移除 + 文件进 trash
    original_name = imported["file"].split("/")[-1]
    assert (tmp_data_dir / imported["file"]).is_file()
    delete = client.delete(f"/api/history/{imported['id']}")
    assert delete.status_code == 200
    assert client.get(f"/api/images/history/{imported['id']}").status_code == 404
    assert not (tmp_data_dir / imported["file"]).exists()
    assert list((tmp_data_dir / "trash").glob(imported["id"] + "*"))
    assert original_name
    state = client.get("/api/state").json()
    assert all(entry["id"] != imported["id"] for entry in state["history"])


def test_history_persists_across_restart(tmp_data_dir):
    def handler(request: httpx.Request) -> httpx.Response:
        return b64_response(image_bytes(200, 150))

    client = build_client(tmp_data_dir, handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1")
        job = submit_and_wait(client, {"presetId": "p-flat", "prompt": "跨重启", "size": "4:3", "refs": []})
        item_id = job["result"]["historyItem"]["id"]
    finally:
        client.__exit__(None, None, None)

    app2 = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda path: None)
    with TestClient(app2) as client2:
        client2.headers.update({"X-ST-Token": TEST_TOKEN})
        state = client2.get("/api/state").json()
        assert [entry["id"] for entry in state["history"]] == [item_id]
        assert state["history"][0]["prompt"] == "跨重启"
        assert state["sessions"] and state["currentSessionId"] in {s["id"] for s in state["sessions"]}
        assert client2.get(f"/api/thumbs/history/{item_id}").status_code == 200


def test_category_delete_requires_at_least_one_left(client):
    categories = client.get("/api/state").json()["categories"]
    assert len(categories) >= 3
    for name in categories[1:]:
        response = client.post("/api/categories/delete", json={"name": name})
        assert response.status_code == 200, response.text
    remaining = client.get("/api/state").json()["categories"]
    assert remaining == [categories[0]]
    response = client.post("/api/categories/delete", json={"name": remaining[0]})
    assert response.status_code == 409
    assert response.json()["error"]["code"] == "CATEGORY_MIN_ONE"
    assert client.get("/api/state").json()["categories"] == remaining


def test_probe_api_uses_stored_or_payload_key_and_reports_result(tmp_data_dir):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append((str(request.url), request.headers.get("authorization")))
        return httpx.Response(200, json={"data": [{"id": "gpt-image-2"}]})

    client = build_client(tmp_data_dir, handler)
    try:
        configure_channel(client, "openai_compat", "https://mock.local/v1", "sk-stored")
        response = client.post("/api/settings/probe", json={"channel": "openai_compat"})
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        assert result["ok"] is True and result["models"] == ["gpt-image-2"]
        assert seen[-1] == ("https://mock.local/v1/models", "Bearer sk-stored")

        # 使用表单里临时输入的 endpoint 与 key（不保存）
        response = client.post(
            "/api/settings/probe",
            json={"channel": "openai_compat", "endpoint": "https://draft.local", "apiKey": "sk-typed"},
        )
        assert response.status_code == 200
        assert seen[-1] == ("https://draft.local/v1/models", "Bearer sk-typed")

        # 没有 key 时明确报错
        assert client.put("/api/secrets", json={"channel": "openai_compat", "apiKey": ""}).status_code == 200
        response = client.post("/api/settings/probe", json={"channel": "openai_compat"})
        assert response.status_code == 400
        assert response.json()["error"]["code"] == "KEY_MISSING"
    finally:
        client.__exit__(None, None, None)


# ---------- 本地 loopback mock 服务（真实网络栈：慢响应、取消、超时、失败） ----------
class LoopbackMock:
    def __init__(self, delay: float = 0.0, status: int = 200, fail_first: bool = False):
        self.delay = delay
        self.status = status
        self.fail_first = fail_first
        self.calls: list[bytes] = []
        self.lock = threading.Lock()
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):  # noqa: A002
                return

            def do_POST(self):  # noqa: N802
                length = int(self.headers.get("Content-Length") or 0)
                body = self.rfile.read(length)
                with outer.lock:
                    outer.calls.append(body)
                    call_index = len(outer.calls)
                if outer.delay:
                    time.sleep(outer.delay)
                if outer.status != 200 or (outer.fail_first and call_index == 1):
                    payload = json.dumps({"error": {"message": "loopback fail"}}).encode("utf-8")
                    self.send_response(401 if outer.status == 200 else outer.status)
                    self.send_header("Content-Type", "application/json")
                    self.send_header("Content-Length", str(len(payload)))
                    self.end_headers()
                    self.wfile.write(payload)
                    return
                payload = json.dumps(
                    {"data": [{"b64_json": base64.b64encode(image_bytes(200, 200)).decode("ascii")}]}
                ).encode("utf-8")
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.port = self.server.server_address[1]
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)

    def __enter__(self):
        self.thread.start()
        return self

    def __exit__(self, *args):
        self.server.shutdown()
        self.server.server_close()


def test_loopback_mock_server_success_failure_timeout_and_cancel(tmp_data_dir):
    with LoopbackMock() as mock:
        app = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda path: None)
        with TestClient(app) as client:
            client.headers.update({"X-ST-Token": TEST_TOKEN})
            configure_channel(client, "openai_compat", f"http://127.0.0.1:{mock.port}/v1", "sk-loop")
            job = submit_and_wait(client, {"presetId": "p-free", "prompt": "loop", "size": "1:1", "refs": []})
            assert job["status"] == "succeeded", job
            assert job["result"]["historyItem"]["width"] == 200
            assert mock.calls and b'"size":"2048x2048"' in mock.calls[-1].replace(b" ", b"")

    # 慢响应 + 超时（真实 socket 栈，0.1s 超时）
    with LoopbackMock(delay=0.4) as slow:
        provider = ForcedTimeoutProvider(0.1)
        app = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda path: None, provider_client=provider)
        with TestClient(app) as client:
            client.headers.update({"X-ST-Token": TEST_TOKEN})
            configure_channel(client, "openai_compat", f"http://127.0.0.1:{slow.port}/v1", "sk-loop")
            job = submit_and_wait(client, {"presetId": "p-free", "prompt": "slow", "size": "1:1", "refs": []}, timeout=5.0)
            assert job["status"] == "failed"
            assert "请求超时" in job["error"]

    # 慢响应 + 取消
    with LoopbackMock(delay=1.0) as slow:
        app = create_app(data_dir=tmp_data_dir, token=TEST_TOKEN, open_directory=lambda path: None)
        with TestClient(app) as client:
            client.headers.update({"X-ST-Token": TEST_TOKEN})
            configure_channel(client, "openai_compat", f"http://127.0.0.1:{slow.port}/v1", "sk-loop")
            job = client.post("/api/generate", json={"presetId": "p-free", "prompt": "cancel", "size": "1:1", "refs": []}).json()["job"]
            wait_for_status(client, job["id"], ("running", "preparing"))
            time.sleep(0.1)
            cancelled = client.post(f"/api/jobs/{job['id']}/cancel").json()["job"]
            assert cancelled["status"] == "cancelled"
            time.sleep(0.2)
            history = client.get("/api/state").json()["history"]
            assert all(entry["prompt"] != "cancel" for entry in history)
