"""渠道适配器离线测试：MockTransport 断言 4 平台请求构造、尺寸映射/自定义透传、响应解析、错误脱敏与探针。"""
from __future__ import annotations

import asyncio
import base64
import io
import json
from urllib.parse import urlsplit

import httpx
import pytest
from PIL import Image

from server import providers
from server.errors import AppError
from server.providers import ImageInput, ProviderClient, ProviderError, inspect_image, resolve_size


def image_bytes(width: int = 200, height: int = 150, fmt: str = "PNG", color=(120, 150, 180)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format=fmt)
    return buffer.getvalue()


def image_input(width: int = 200, height: int = 150, fmt: str = "PNG") -> ImageInput:
    return inspect_image(image_bytes(width, height, fmt))


def run(coro):
    return asyncio.run(coro)


def ok_b64_response(raw: bytes):
    return httpx.Response(200, json={"data": [{"b64_json": base64.b64encode(raw).decode("ascii")}]})


class Recorder:
    def __init__(self, responder):
        self.requests: list[httpx.Request] = []
        self.responder = responder

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        body = request.read()
        return self.responder(request, body)


# ---------- 尺寸与基础校验 ----------
def test_resolve_size_ratio_map_and_custom_passthrough():
    assert resolve_size("1:1") == "2048x2048"
    assert resolve_size("4:3") == "2048x1536"
    assert resolve_size("16:9") == "2560x1440"
    assert resolve_size("3:4") == "1536x2048"
    assert resolve_size("9:16") == "1440x2560"
    assert resolve_size("3000x2000-custom") == "3000x2000-custom"
    assert resolve_size("  1024x1024  ") == "1024x1024"
    for bad in ("", "   ", "x" * 65, "a\x01b"):
        with pytest.raises(ProviderError):
            resolve_size(bad)


def test_validate_url_rules():
    providers.validate_url("https://api.example.com/v1")
    providers.validate_url("http://127.0.0.1:8000/v1")
    providers.validate_url("http://localhost:8000/v1")
    for bad in ("http://api.example.com/v1", "ftp://x", "https://u:p@example.com", "https://a.com#frag", ""):
        with pytest.raises(ProviderError):
            providers.validate_url(bad)


def test_openai_base_endpoint_rules():
    assert providers.openai_base_endpoint("https://api.openai.com/v1") == "https://api.openai.com/v1"
    assert providers.openai_base_endpoint("https://relay.example.com") == "https://relay.example.com/v1"
    assert providers.openai_base_endpoint("https://relay.example.com/") == "https://relay.example.com/v1"
    assert (
        providers.openai_base_endpoint("https://relay.example.com/proxy/images/generations")
        == "https://relay.example.com/proxy"
    )
    assert providers.openai_generations_endpoint("https://relay.example.com/v1/images/edits") == (
        "https://relay.example.com/v1/images/generations"
    )
    assert providers.openai_edits_endpoint("https://api.openai.com/v1") == "https://api.openai.com/v1/images/edits"


# ---------- 自定义 OpenAI 兼容 ----------
def test_openai_text_to_image_request_and_b64_response():
    png = image_bytes(300, 200)

    def responder(request, body):
        assert request.method == "POST"
        assert str(request.url) == "https://relay.example.com/v1/images/generations"
        assert request.headers["authorization"] == "Bearer sk-test-123"
        payload = json.loads(body)
        assert payload == {"model": "my-free-model-id", "prompt": "一只猫", "n": 1, "size": "2048x1536"}
        return ok_b64_response(png)

    recorder = Recorder(responder)
    client = ProviderClient(transport=httpx.MockTransport(recorder))
    result = run(
        client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com",
            api_key="sk-test-123",
            model="my-free-model-id",
            prompt="一只猫",
            size="4:3",
            images=[],
        )
    )
    assert result == png
    assert len(recorder.requests) == 1


def test_openai_custom_size_passthrough():
    png = image_bytes()

    def responder(request, body):
        payload = json.loads(body)
        assert payload["size"] == "3000x2000-weird"
        return ok_b64_response(png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    run(
        client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1/images/generations",
            api_key="sk-test",
            model="m",
            prompt="p",
            size="3000x2000-weird",
            images=[],
        )
    )


def test_openai_edits_single_image_uses_image_field():
    png = image_bytes(300, 200)
    primary = image_input(300, 200)

    def responder(request, body):
        assert request.method == "POST"
        assert str(request.url) == "https://relay.example.com/v1/images/edits"
        assert request.headers["content-type"].startswith("multipart/form-data; boundary=")
        assert b'name="model"' in body and b"my-model" in body
        assert b'name="prompt"' in body
        assert b'name="n"' in body and b"\r\n\r\n1\r\n" in body
        assert b'name="size"' in body and b"2048x1536" in body
        assert b'name="image"' in body
        assert b'name="image[]"' not in body
        assert b'filename="image1.png"' in body and b"Content-Type: image/png" in body
        return ok_b64_response(png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    result = run(
        client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1",
            api_key="sk-test",
            model="my-model",
            prompt="p",
            size="4:3",
            images=[primary],
        )
    )
    assert result == png


def test_openai_edits_multiple_images_use_image_array_field_and_custom_size():
    png = image_bytes(300, 200)
    refs = [image_input(300, 200, "PNG"), image_input(300, 200, "JPEG"), image_input(300, 200, "PNG")]

    def responder(request, body):
        assert body.count(b'name="image[]"') == 3
        assert b'name="image"' not in body.replace(b'name="image[]"', b"")
        assert b'name="size"' in body and b"3000x2000" in body
        assert b"Content-Type: image/jpeg" in body
        return ok_b64_response(png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    run(
        client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1",
            api_key="sk-test",
            model="m",
            prompt="p",
            size="3000x2000",
            images=refs,
        )
    )


def test_openai_edits_rejects_more_than_14_refs_before_request():
    calls = []
    client = ProviderClient(transport=httpx.MockTransport(lambda req: calls.append(req) or ok_b64_response(image_bytes())))
    refs = [image_input() for _ in range(15)]
    with pytest.raises(ProviderError) as error:
        run(
            client.generate(
                channel="openai_compat",
                endpoint="https://relay.example.com/v1",
                api_key="sk-test",
                model="m",
                prompt="p",
                size="1:1",
                images=refs,
            )
        )
    assert error.value.code == "TOO_MANY_REFS"
    assert calls == []


def test_generate_rejects_missing_or_invalid_key_model_prompt():
    client = ProviderClient(transport=httpx.MockTransport(lambda req: ok_b64_response(image_bytes())))
    base = dict(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key="sk-test", model="m", prompt="p", size="1:1")
    for override, code in (
        ({"api_key": ""}, "KEY_MISSING"),
        ({"api_key": "bad key"}, "KEY_MISSING"),
        ({"model": ""}, "INVALID_MODEL"),
        ({"model": "bad model"}, "INVALID_MODEL"),
        ({"prompt": "   "}, "INVALID_PROMPT"),
        ({"prompt": "x" * 20001}, "INVALID_PROMPT"),
        ({"channel": "unknown"}, "INVALID_CHANNEL"),
        ({"endpoint": "http://evil.example.com/v1"}, "INVALID_ENDPOINT"),
    ):
        kwargs = {**base, **override}
        with pytest.raises(AppError) as error:
            run(client.generate(**kwargs))
        assert error.value.code == code, override


# ---------- URL 响应下载与错误 ----------
def test_url_response_download_without_auth_and_loopback_http_allowed():
    png = image_bytes()

    def responder(request, body):
        if request.method == "POST":
            return httpx.Response(200, json={"data": [{"url": "http://127.0.0.1:9999/files/out.png"}]})
        assert request.method == "GET"
        assert "authorization" not in {k.lower() for k in request.headers.keys()}
        return httpx.Response(200, content=png, headers={"content-type": "image/png"})

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    result = run(
        client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1",
            api_key="sk-secret",
            model="m",
            prompt="p",
            size="1:1",
            images=[],
        )
    )
    assert result == png


def test_error_status_mapping_and_secret_redaction():
    key = "sk-super-SECRET-123"

    def make_client(response):
        return ProviderClient(transport=httpx.MockTransport(lambda req: response))

    base = dict(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key=key, model="m", prompt="p", size="1:1")
    cases = [
        (httpx.Response(401, json={"error": {"message": "bad key"}}), "API 密钥无效或已失效。"),
        (httpx.Response(403, json={"error": {"message": "no perm"}}), "API 权限不足。"),
        (httpx.Response(429, json={"error": {"message": "slow"}}), "请求受限，请稍后手动重试。"),
        (httpx.Response(302, headers={"location": "https://other.example.com"}), "服务要求重定向，连接已停止。"),
    ]
    for response, expected in cases:
        with pytest.raises(ProviderError) as error:
            run(make_client(response).generate(**base))
        assert expected in error.value.message
    # 平台错误中反射的密钥在截断前脱敏（含 base64 形式）
    reflected = f"invalid key {key} b64={base64.b64encode(key.encode()).decode()}"
    with pytest.raises(ProviderError) as error:
        run(make_client(httpx.Response(401, json={"error": {"message": reflected}})).generate(**base))
    assert key not in error.value.message
    assert base64.b64encode(key.encode()).decode() not in error.value.message
    assert "[已隐藏]" in error.value.message
    # 200 业务失败
    with pytest.raises(ProviderError) as error:
        run(make_client(httpx.Response(200, json={"error": {"message": "quota exceeded", "code": "quota"}})).generate(**base))
    assert "平台返回：" in error.value.message and "quota exceeded" in error.value.message
    # 无效 JSON
    with pytest.raises(ProviderError) as error:
        run(make_client(httpx.Response(200, content=b"<html>oops</html>")).generate(**base))
    assert "无效的 JSON" in error.value.message


# ---------- 火山方舟 ----------
def test_volcengine_payload_ratio_and_custom_size_and_image_array():
    png = image_bytes(400, 300)
    captured = {}

    def responder(request, body):
        captured["url"] = str(request.url)
        captured["headers"] = dict(request.headers)
        captured["payload"] = json.loads(body)
        return ok_b64_response(png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    endpoint = "https://ark.cn-beijing.volces.com/api/v3/images/generations"
    run(
        client.generate(
            channel="volcengine",
            endpoint=endpoint,
            api_key="volc-key",
            model="doubao-seedream-custom-id",
            prompt="p",
            size="4:3",
            images=[image_input(400, 300), image_input(400, 300, "JPEG")],
        )
    )
    payload = captured["payload"]
    assert captured["url"] == endpoint
    assert captured["headers"]["authorization"] == "Bearer volc-key"
    assert payload["model"] == "doubao-seedream-custom-id"
    assert payload["response_format"] == "b64_json"
    assert payload["watermark"] is False
    assert payload["size"] == "2048x1536"
    assert isinstance(payload["image"], list) and len(payload["image"]) == 2
    assert payload["image"][0].startswith("data:image/png;base64,")
    assert payload["image"][1].startswith("data:image/jpeg;base64,")
    # 单图字符串 + 自定义尺寸 + 无参考图（文生图）
    run(
        client.generate(
            channel="volcengine",
            endpoint=endpoint,
            api_key="volc-key",
            model="m",
            prompt="p",
            size="3000x2000",
            images=[image_input()],
        )
    )
    assert isinstance(captured["payload"]["image"], str)
    assert captured["payload"]["size"] == "3000x2000"
    run(
        client.generate(
            channel="volcengine",
            endpoint=endpoint,
            api_key="volc-key",
            model="m",
            prompt="p",
            size="1:1",
            images=[],
        )
    )
    assert "image" not in captured["payload"]
    assert captured["payload"]["size"] == "2048x2048"


# ---------- MiniMax ----------
def test_minimax_payload_and_url_response():
    png = image_bytes(512, 512)

    def responder(request, body):
        if request.method == "POST":
            assert str(request.url) == "https://api.minimax.cn/v1/images/edits"
            payload = json.loads(body)
            assert payload["model"] == "MiniMax-custom"
            assert payload["response_format"] == "url"
            assert payload["n"] == 1
            assert payload["size"] == "2048x2048"
            assert payload["images"][0]["image_url"].startswith("data:image/png;base64,")
            assert len(payload["images"]) == 2
            return httpx.Response(200, json={"data": [{"url": "https://cdn.minimax.cn/out.png"}], "base_resp": {"status_code": 0}})
        return httpx.Response(200, content=png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    result = run(
        client.generate(
            channel="minimax",
            endpoint="https://api.minimax.cn/v1/images/edits",
            api_key="mm-key",
            model="MiniMax-custom",
            prompt="p",
            size="1:1",
            images=[image_input(512, 512), image_input(512, 512)],
        )
    )
    assert result == png


def test_minimax_reference_dimension_rules():
    client = ProviderClient(transport=httpx.MockTransport(lambda req: ok_b64_response(image_bytes())))
    with pytest.raises(ProviderError) as error:
        run(
            client.generate(
                channel="minimax",
                endpoint="https://api.minimax.cn/v1/images/edits",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[image_input(64, 64)],
            )
        )
    assert "128 至 8192" in error.value.message
    # 长宽比超过 4:1
    with pytest.raises(ProviderError):
        run(
            client.generate(
                channel="minimax",
                endpoint="https://api.minimax.cn/v1/images/edits",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[image_input(900, 200)],
            )
        )


def test_minimax_business_error_and_request_limit(monkeypatch):
    def business(request):
        return httpx.Response(200, json={"base_resp": {"status_code": 1008, "status_msg": "余额不足"}})

    client = ProviderClient(transport=httpx.MockTransport(business))
    with pytest.raises(ProviderError) as error:
        run(
            client.generate(
                channel="minimax",
                endpoint="https://api.minimax.cn/v1/images/edits",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[image_input(256, 256)],
            )
        )
    assert "平台返回：" in error.value.message and "余额不足" in error.value.message

    monkeypatch.setattr(providers, "MAX_MINIMAX_REQUEST_BYTES", 100)
    client = ProviderClient(transport=httpx.MockTransport(lambda req: ok_b64_response(image_bytes())))
    with pytest.raises(ProviderError) as error:
        run(
            client.generate(
                channel="minimax",
                endpoint="https://api.minimax.cn/v1/images/edits",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[image_input(256, 256)],
            )
        )
    assert error.value.code == "REQUEST_TOO_LARGE"


# ---------- 硅基流动 ----------
def test_siliconflow_payload_image_fields_image_size_header_and_response_collection():
    png = image_bytes(300, 300)

    def responder(request, body):
        if request.method == "POST":
            assert str(request.url) == "https://api.siliconflow.cn/v1/images/generations"
            assert request.headers["x-enable-watermark"] == "0"
            payload = json.loads(body)
            assert payload["model"] == "Qwen/custom-model"
            assert payload["image_size"] == "2560x1440"
            assert payload["image"].startswith("data:image/png;base64,")
            assert payload["image2"].startswith("data:image/png;base64,")
            assert payload["image3"].startswith("data:image/png;base64,")
            assert "image4" not in payload
            return httpx.Response(200, json={"images": [{"url": "https://cdn.siliconflow.cn/out.png"}]})
        return httpx.Response(200, content=png)

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    result = run(
        client.generate(
            channel="siliconflow",
            endpoint="https://api.siliconflow.cn/v1/images/generations",
            api_key="sf-key",
            model="Qwen/custom-model",
            prompt="p",
            size="16:9",
            images=[image_input(300, 300), image_input(300, 300), image_input(300, 300)],
        )
    )
    assert result == png


def test_siliconflow_custom_size_passthrough_and_text_only():
    captured = {}

    def responder(request, body):
        captured["payload"] = json.loads(body)
        return httpx.Response(200, json={"images": [{"url": "https://cdn.siliconflow.cn/out.png"}]})

    png = image_bytes()

    def transport(request: httpx.Request) -> httpx.Response:
        if request.method == "GET":
            return httpx.Response(200, content=png)
        return responder(request, request.read())

    client = ProviderClient(transport=httpx.MockTransport(transport))
    run(
        client.generate(
            channel="siliconflow",
            endpoint="https://api.siliconflow.cn/v1/images/generations",
            api_key="k",
            model="m",
            prompt="p",
            size="1024-custom",
            images=[],
        )
    )
    assert captured["payload"]["image_size"] == "1024-custom"
    assert "image" not in captured["payload"]


# ---------- 超时 ----------
def test_timeout_errors_and_minimax_longer_timeout():
    async def slow(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.3)
        return ok_b64_response(image_bytes())

    fast_fail = ProviderClient(transport=httpx.MockTransport(slow), generate_timeout=0.05, minimax_timeout=0.05)
    with pytest.raises(ProviderError) as error:
        run(
            fast_fail.generate(
                channel="openai_compat",
                endpoint="https://relay.example.com/v1",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[],
            )
        )
    assert error.value.message == "请求超时，请稍后手动重试。"

    # MiniMax 使用独立的更长超时：生成超时 0.02s 但 minimax 0.5s，慢 0.1s 的请求应成功
    client = ProviderClient(transport=httpx.MockTransport(slow), generate_timeout=0.02, minimax_timeout=0.5)
    result = run(
        client.generate(
            channel="minimax",
            endpoint="https://api.minimax.cn/v1/images/edits",
            api_key="k",
            model="m",
            prompt="p",
            size="1:1",
            images=[image_input(256, 256)],
        )
    )
    assert result  # 未超时并返回图片

def test_openai_timeout_override_and_stage_timings():
    async def slow(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.3)
        return ok_b64_response(image_bytes())

    # openai_timeout 仅作用于自定义 OpenAI 兼容渠道
    fast = ProviderClient(transport=httpx.MockTransport(slow), openai_timeout=0.05)
    with pytest.raises(ProviderError) as error:
        run(
            fast.generate(
                channel="openai_compat",
                endpoint="https://relay.example.com/v1",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[],
            )
        )
    assert error.value.code == "TIMEOUT"

    # 显式 timeout 参数（应用层传入设置 openaiTimeoutSeconds）优先于客户端默认值
    normal = ProviderClient(transport=httpx.MockTransport(slow))
    with pytest.raises(ProviderError) as error:
        run(
            normal.generate(
                channel="openai_compat",
                endpoint="https://relay.example.com/v1",
                api_key="k",
                model="m",
                prompt="p",
                size="1:1",
                images=[],
                timeout=0.05,
            )
        )
    assert error.value.message == "请求超时，请稍后手动重试。"

    # 成功：b64 响应回填 request_ms，download_ms 为 0
    async def fast_ok(request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(0.05)
        return ok_b64_response(image_bytes())

    b64_client = ProviderClient(transport=httpx.MockTransport(fast_ok), openai_timeout=2.0)
    timings: dict[str, float] = {}
    data = run(
        b64_client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1",
            api_key="k",
            model="m",
            prompt="p",
            size="1:1",
            images=[],
            timings=timings,
        )
    )
    assert data
    assert timings["request_ms"] >= 40
    assert timings["download_ms"] == 0.0

    # url 响应：分别记录 request_ms 与 download_ms
    async def url_responder(request: httpx.Request) -> httpx.Response:
        if request.method == "POST":
            await asyncio.sleep(0.03)
            return httpx.Response(200, json={"data": [{"url": "http://127.0.0.1:9999/files/out.png"}]})
        await asyncio.sleep(0.03)
        return httpx.Response(200, content=image_bytes(), headers={"content-type": "image/png"})

    url_client = ProviderClient(transport=httpx.MockTransport(url_responder))
    url_timings: dict[str, float] = {}
    data = run(
        url_client.generate(
            channel="openai_compat",
            endpoint="https://relay.example.com/v1",
            api_key="k",
            model="m",
            prompt="p",
            size="1:1",
            images=[],
            timings=url_timings,
        )
    )
    assert data
    assert url_timings["request_ms"] >= 20
    assert url_timings["download_ms"] >= 20


# ---------- 探针 ----------
def test_probe_openai_models_ok_and_url_derivation():
    seen = {}

    def responder(request, body):
        seen["url"] = str(request.url)
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"data": [{"id": "gpt-image-2"}, {"id": "dall-e-3"}]})

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    result = run(client.probe(channel="openai_compat", endpoint="https://relay.example.com", api_key="sk-p"))
    assert seen["url"] == "https://relay.example.com/v1/models"
    assert seen["auth"] == "Bearer sk-p"
    assert result["ok"] is True and result["status"] == "ok"
    assert result["models"] == ["gpt-image-2", "dall-e-3"]


def test_probe_openai_404_405_and_invalid_json_degrade_to_reachable_untested():
    for response in (
        httpx.Response(404, json={"error": {"message": "not found"}}),
        httpx.Response(405, content=b""),
        httpx.Response(200, content=b"<html>hello</html>"),
        httpx.Response(200, json={"object": "list"}),
    ):
        client = ProviderClient(transport=httpx.MockTransport(lambda req, r=response: r))
        result = run(client.probe(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key="sk-p"))
        assert result["ok"] is True, response
        assert result["status"] == "reachable_untested"
        assert "服务可达" in result["message"] and "鉴权未确认" in result["message"]


def test_probe_401_403_judged_failed_for_all_channels():
    cases = [
        ("openai_compat", "https://relay.example.com/v1", 401, "API 密钥无效或已失效。"),
        ("openai_compat", "https://relay.example.com/v1", 403, "API 权限不足。"),
        ("volcengine", "https://ark.cn-beijing.volces.com/api/v3/images/generations", 401, "API 密钥无效或已失效。"),
        ("minimax", "https://api.minimax.cn/v1/images/edits", 403, "API 权限不足。"),
        ("siliconflow", "https://api.siliconflow.cn/v1/images/generations", 401, "API 密钥无效或已失效。"),
    ]
    for channel, endpoint, status, expected in cases:
        client = ProviderClient(transport=httpx.MockTransport(lambda req, s=status: httpx.Response(s, json={})))
        result = run(client.probe(channel=channel, endpoint=endpoint, api_key="sk-secret"))
        assert result["ok"] is False, (channel, status)
        assert result["status"] == "auth_failed"
        assert expected in result["message"]


def test_probe_other_channel_urls_and_404_semantics():
    seen = []

    def responder(request, body):
        seen.append(str(request.url))
        return httpx.Response(200, json={"data": [{"id": "model-a"}]})

    client = ProviderClient(transport=httpx.MockTransport(Recorder(responder)))
    for channel, endpoint, expected_url in (
        ("volcengine", "https://ark.cn-beijing.volces.com/api/v3/images/generations", "https://ark.cn-beijing.volces.com/api/v3/models"),
        ("minimax", "https://api.minimax.cn/v1/images/edits", "https://api.minimax.cn/v1/models"),
        ("siliconflow", "https://api.siliconflow.cn/v1/images/generations", "https://api.siliconflow.cn/v1/models"),
    ):
        result = run(client.probe(channel=channel, endpoint=endpoint, api_key="k"))
        assert result["ok"] is True and result["models"] == ["model-a"]
        assert seen[-1] == expected_url

    # 非 OpenAI 兼容渠道 404 判失败（鉴权未确认提示）
    client404 = ProviderClient(transport=httpx.MockTransport(lambda req: httpx.Response(404, json={})))
    result = run(client404.probe(channel="volcengine", endpoint="https://ark.cn-beijing.volces.com/api/v3/images/generations", api_key="k"))
    assert result["ok"] is False and result["status"] == "failed"
    # 端点不含已知后缀：不发送请求，直接提示无法检测
    calls = []
    client = ProviderClient(transport=httpx.MockTransport(lambda req: calls.append(req) or httpx.Response(200, json={})))
    result = run(client.probe(channel="volcengine", endpoint="https://ark.example.com/api/v3/custom", api_key="k"))
    assert result["ok"] is False and calls == []


def test_probe_key_reflected_in_models_is_rejected_and_network_error_reported():
    key = "sk-reflected-secret"
    client = ProviderClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={"data": [{"id": "model-" + key}]})))
    result = run(client.probe(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key=key))
    assert result["ok"] is False and key not in result["message"]

    def raise_connect(request):
        raise httpx.ConnectError("boom", request=request)

    client = ProviderClient(transport=httpx.MockTransport(raise_connect))
    result = run(client.probe(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key="k"))
    assert result["ok"] is False and result["status"] == "failed" and "连接" in result["message"]


def test_probe_requires_key():
    client = ProviderClient(transport=httpx.MockTransport(lambda req: httpx.Response(200, json={})))
    with pytest.raises(AppError) as error:
        run(client.probe(channel="openai_compat", endpoint="https://relay.example.com/v1", api_key=""))
    assert error.value.code == "KEY_MISSING"
