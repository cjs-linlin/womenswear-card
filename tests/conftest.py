"""pytest 共享夹具：所有测试使用临时 ST_DATA_DIR 隔离目录，不触碰真实数据。"""
from __future__ import annotations

import io
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "src"
if str(SRC) not in sys.path:
    sys.path.insert(0, str(SRC))

from server.app import create_app  # noqa: E402

TEST_TOKEN = "test-session-token-0123456789"


def png_bytes(width: int = 64, height: int = 48, color=(200, 120, 60)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format="PNG")
    return buffer.getvalue()


def jpeg_bytes(width: int = 64, height: int = 48, color=(60, 120, 200)) -> bytes:
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), color).save(buffer, format="JPEG")
    return buffer.getvalue()


@pytest.fixture
def tmp_data_dir(tmp_path: Path) -> Path:
    return (tmp_path / "isolated-data").resolve()


@pytest.fixture
def opened_paths() -> list[str]:
    return []


@pytest.fixture
def app(tmp_data_dir: Path, opened_paths: list[str]):
    return create_app(
        data_dir=tmp_data_dir,
        token=TEST_TOKEN,
        open_directory=lambda path: opened_paths.append(path),
    )


@pytest.fixture
def client(app):
    with TestClient(app) as test_client:
        test_client.headers.update({"X-ST-Token": TEST_TOKEN})
        yield test_client


@pytest.fixture
def raw_client(app):
    """不带令牌的客户端，用于鉴权测试。"""
    with TestClient(app) as test_client:
        yield test_client
