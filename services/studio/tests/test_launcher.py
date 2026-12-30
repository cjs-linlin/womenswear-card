"""T01 启动器测试：空闲端口、浏览器探测、应用窗口命令与回退。"""
from __future__ import annotations

import socket
from pathlib import Path

import run as launcher


def test_find_free_port_is_bindable():
    port = launcher.find_free_port()
    assert 1024 < port < 65536
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", port))


def test_build_browser_command_uses_app_window():
    command = launcher.build_browser_command(r"C:\Edge\msedge.exe", "http://127.0.0.1:51234/")
    assert command[0] == r"C:\Edge\msedge.exe"
    assert "--app=http://127.0.0.1:51234/" in command
    assert "--window-size=1440,900" in command


def test_find_browser_returns_existing_path(tmp_path: Path):
    missing = tmp_path / "missing.exe"
    existing = tmp_path / "browser.exe"
    existing.write_bytes(b"")
    assert launcher.find_browser([str(missing), str(existing)]) == str(existing)
    assert launcher.find_browser([str(missing)]) is None


def test_open_app_window_falls_back_to_default_browser(monkeypatch):
    opened = []
    monkeypatch.setattr(launcher, "find_browser", lambda candidates=None: None)
    monkeypatch.setattr(launcher.webbrowser, "open", lambda url: opened.append(url) or True)
    mode = launcher.open_app_window("http://127.0.0.1:9000/")
    assert mode == "default-browser"
    assert opened == ["http://127.0.0.1:9000/"]


def test_open_app_window_uses_app_mode(monkeypatch, tmp_path: Path):
    browser = tmp_path / "msedge.exe"
    browser.write_bytes(b"")
    spawned = []
    monkeypatch.setattr(launcher.subprocess, "Popen", lambda command: spawned.append(command))
    mode = launcher.open_app_window("http://127.0.0.1:9000/", browser_path=str(browser))
    assert mode == "app-window"
    assert spawned and spawned[0][0] == str(browser)
    assert "--app=http://127.0.0.1:9000/" in spawned[0]


def test_main_health_cold_start(tmp_data_dir, monkeypatch):
    """真实启动 uvicorn 子进程（隔离临时目录、不打开浏览器），验证健康检查。"""
    import json
    import subprocess
    import sys
    import time
    import urllib.request

    port = launcher.find_free_port()
    script = Path(__file__).resolve().parents[1] / "src" / "run.py"
    env = {
        **__import__("os").environ,
        "ST_DATA_DIR": str(tmp_data_dir),
        "ST_TOKEN": "launcher-test-token-0123456789",
    }
    process = subprocess.Popen(
        [sys.executable, str(script), "--port", str(port), "--no-browser"],
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
    )
    try:
        deadline = time.monotonic() + 15
        payload = None
        while time.monotonic() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/health", timeout=1) as response:
                    payload = json.loads(response.read().decode("utf-8"))
                    break
            except Exception:
                time.sleep(0.2)
        assert payload is not None, "服务未在 15 秒内就绪"
        assert payload["ok"] is True
        assert payload["version"] == "0.1.0"
        # 带令牌访问状态
        request = urllib.request.Request(
            f"http://127.0.0.1:{port}/api/state",
            headers={"X-ST-Token": "launcher-test-token-0123456789"},
        )
        with urllib.request.urlopen(request, timeout=3) as response:
            state = json.loads(response.read().decode("utf-8"))
        assert len(state["presets"]) == 5
        assert state["dataDir"] == str(tmp_data_dir)
    finally:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
