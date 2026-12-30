"""本机启动器：选择空闲端口、生成会话令牌、启动 FastAPI 服务并打开应用窗口。"""
from __future__ import annotations

import argparse
import os
import secrets
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parent
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))


def find_free_port(host: str = "127.0.0.1", attempts: int = 20) -> int:
    """向系统申请一个可用的本机端口（避开 Windows 保留端口区间，失败则重试）。"""
    last_error: OSError | None = None
    for _ in range(attempts):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.bind((host, 0))
            sock.listen(1)
            port = int(sock.getsockname()[1])
        try:
            # 立即复验一次：Windows 上临时端口可能落在保留区间或被占用
            with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as check:
                check.bind((host, port))
                check.listen(1)
            return port
        except OSError as exc:  # noqa: PERF203
            last_error = exc
    raise RuntimeError(f"无法找到可用端口: {last_error}")


def browser_candidates() -> list[str]:
    """常见的 Edge / Chrome 应用窗口可执行文件位置。"""
    env = os.environ.get("ST_BROWSER_PATH", "").strip()
    candidates = [env] if env else []
    local = os.environ.get("LOCALAPPDATA", "")
    program_files = os.environ.get("ProgramFiles", r"C:\Program Files")
    program_files_x86 = os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")
    candidates += [
        os.path.join(program_files_x86, "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(program_files, "Microsoft", "Edge", "Application", "msedge.exe"),
        os.path.join(local, "Microsoft", "Edge", "Application", "msedge.exe") if local else "",
        os.path.join(program_files, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(program_files_x86, "Google", "Chrome", "Application", "chrome.exe"),
        os.path.join(local, "Google", "Chrome", "Application", "chrome.exe") if local else "",
    ]
    return [path for path in candidates if path]


def find_browser(candidates: list[str] | None = None) -> str | None:
    for path in candidates if candidates is not None else browser_candidates():
        try:
            if path and os.path.isfile(path):
                return path
        except OSError:
            continue
    return None


def build_browser_command(browser_path: str, url: str) -> list[str]:
    """应用窗口模式：无地址栏独立窗口，1440×900。"""
    return [browser_path, f"--app={url}", "--window-size=1440,900", "--no-first-run"]


def open_app_window(url: str, browser_path: str | None = None) -> str:
    """优先用 Edge/Chrome 应用窗口打开；不可用时回退默认浏览器。返回使用的方式。"""
    browser = browser_path or find_browser()
    if browser:
        try:
            subprocess.Popen(build_browser_command(browser, url))
            return "app-window"
        except OSError:
            pass
    webbrowser.open(url)
    return "default-browser"


def _wait_and_open(url: str, timeout: float = 10.0) -> None:
    deadline = time.monotonic() + timeout
    health = url.rstrip("/") + "/api/health"
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(health, timeout=1) as response:  # noqa: S310 - 本机地址
                if response.status == 200:
                    break
        except Exception:  # noqa: BLE001
            time.sleep(0.15)
    open_app_window(url)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="启动生图工作台（仅本机 127.0.0.1）")
    parser.add_argument("--port", type=int, default=0, help="指定端口；默认自动选择空闲端口")
    parser.add_argument("--data-dir", default="", help="覆盖数据目录（等价于 ST_DATA_DIR）")
    parser.add_argument("--no-browser", action="store_true", help="不自动打开窗口（调试/测试）")
    args = parser.parse_args(argv)

    if args.data_dir:
        os.environ["ST_DATA_DIR"] = args.data_dir
    token = os.environ.get("ST_TOKEN") or secrets.token_urlsafe(24)
    os.environ["ST_TOKEN"] = token
    port = args.port or find_free_port()

    import uvicorn

    from server.app import create_app

    app = create_app(token=token)
    url = f"http://127.0.0.1:{port}/"
    print(f"生图工作台已启动：{url}", flush=True)
    print(f"数据目录：{app.state.data_dir}", flush=True)
    if not args.no_browser:
        threading.Thread(target=_wait_and_open, args=(url,), daemon=True).start()
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
