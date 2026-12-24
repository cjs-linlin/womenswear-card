"""T02 存储层测试：原子写、重试、备份回退、不可变 ID、图片与路径安全。"""
from __future__ import annotations

import io
import json
import os
from pathlib import Path

import pytest
from PIL import Image

import server.store as store_module
from server.errors import AppError
from server.store import (
    JsonStore,
    atomic_write_bytes,
    is_valid_id,
    make_thumbnail,
    new_id,
    replace_with_retry,
    sha256_hex,
)


def test_atomic_write_roundtrip_and_no_temp_leftover(tmp_path: Path):
    target = tmp_path / "data" / "doc.json"
    atomic_write_bytes(target, b'{"a": 1}')
    assert target.read_bytes() == b'{"a": 1}'
    assert [p.name for p in target.parent.iterdir()] == ["doc.json"]


def test_replace_retries_on_permission_error(tmp_path: Path, monkeypatch):
    target = tmp_path / "file.bin"
    target.write_bytes(b"old")
    source = tmp_path / "new.tmp"
    source.write_bytes(b"new")
    calls = {"n": 0}
    real_replace = os.replace

    def flaky_replace(src, dst):
        calls["n"] += 1
        if calls["n"] <= 2:
            raise PermissionError("locked by indexer")
        return real_replace(src, dst)

    monkeypatch.setattr(store_module.os, "replace", flaky_replace)
    replace_with_retry(source, target)
    assert calls["n"] == 3
    assert target.read_bytes() == b"new"
    assert not source.exists()


def test_atomic_write_cleans_temp_when_replace_fails(tmp_path: Path, monkeypatch):
    target = tmp_path / "file.bin"
    target.write_bytes(b"old")

    def always_fail(src, dst):
        raise PermissionError("locked")

    monkeypatch.setattr(store_module.os, "replace", always_fail)
    monkeypatch.setattr(store_module, "REPLACE_RETRIES", 2)
    with pytest.raises(PermissionError):
        atomic_write_bytes(target, b"new")
    leftovers = [p.name for p in tmp_path.iterdir() if p.name.startswith(".")]
    assert leftovers == []
    assert target.read_bytes() == b"old"


def test_json_store_backup_and_corrupt_fallback(tmp_path: Path):
    store = JsonStore(tmp_path)
    v1 = {"version": 1, "value": "first"}
    v2 = {"version": 1, "value": "second"}
    store.write_document("things.json", v1, validator=lambda d: None)
    store.write_document("things.json", v2, validator=lambda d: None)
    # 模拟写作中断导致真源损坏
    (store.json_dir / "things.json").write_text("{broken", encoding="utf-8")

    recovered = store.read_document("things.json", lambda: {"version": 1, "value": "default"})
    assert recovered == v1  # 最近一份有效备份
    assert store.issues and store.issues[0]["file"] == "things.json"
    # 坏文件保留原样，不被静默覆盖
    assert (store.json_dir / "things.json").read_text(encoding="utf-8") == "{broken"
    # 损坏期间暂停写入
    with pytest.raises(AppError) as excinfo:
        store.write_document("things.json", v2)
    assert excinfo.value.code == "FILE_CORRUPT"


def test_json_store_keeps_backup_count_bounded(tmp_path: Path):
    store = JsonStore(tmp_path)
    for index in range(10):
        store.write_document("things.json", {"version": 1, "index": index})
    backups = list((store.backup_dir / "things").glob("*.json"))
    assert len(backups) == store_module.BACKUP_KEEP  # type: ignore[attr-defined]
    assert len(backups) <= 6


def test_json_store_missing_returns_default_and_invalid_name_rejected(tmp_path: Path):
    store = JsonStore(tmp_path)
    assert store.read_document("missing.json", lambda: {"version": 1}) == {"version": 1}
    for bad in ("../escape.json", "a/b.json", ".hidden.json", "name.txt"):
        with pytest.raises(AppError):
            store.read_document(bad, lambda: {})


def test_immutable_ids(tmp_path: Path):
    ids = {new_id("a") for _ in range(50)}
    assert len(ids) == 50
    assert all(is_valid_id(value) for value in ids)
    assert not is_valid_id("a-../../etc")
    assert not is_valid_id("a-short")


def test_image_save_produces_original_and_thumbnail(tmp_path: Path):
    store = JsonStore(tmp_path)
    data = io.BytesIO()
    Image.new("RGB", (800, 400), (10, 20, 30)).save(data, format="PNG")
    raw = data.getvalue()
    asset_id = new_id("a")
    meta = store.save_image(asset_id, raw)

    original = store.data_dir / meta["file"]
    thumb = store.data_dir / meta["thumb"]
    assert original.read_bytes() == raw
    assert meta["sha256"] == sha256_hex(raw)
    assert (meta["width"], meta["height"]) == (800, 400)
    assert meta["mediaType"] == "image/png"
    with Image.open(thumb) as image:
        assert image.format == "JPEG"
        assert max(image.size) <= 360


def test_image_validation_rejects_bad_payloads(tmp_path: Path, monkeypatch):
    store = JsonStore(tmp_path)
    asset_id = new_id("a")
    with pytest.raises(AppError) as excinfo:
        store.save_image(asset_id, b"not an image")
    assert excinfo.value.code == "INVALID_IMAGE"

    monkeypatch.setattr(store_module, "MAX_IMAGE_PIXELS", 100)
    buffer = io.BytesIO()
    Image.new("RGB", (20, 20), (0, 0, 0)).save(buffer, format="PNG")
    with pytest.raises(AppError) as excinfo:
        store.save_image(asset_id, buffer.getvalue())
    assert excinfo.value.code == "IMAGE_DIMENSIONS_INVALID"


def test_image_path_rejects_escape(tmp_path: Path):
    store = JsonStore(tmp_path)
    with pytest.raises(AppError) as excinfo:
        store.image_path("../../outside.png")
    assert excinfo.value.code == "UNSAFE_PATH"


def test_thumbnail_handles_transparency():
    buffer = io.BytesIO()
    Image.new("RGBA", (40, 40), (255, 0, 0, 0)).save(buffer, format="PNG")
    thumb = make_thumbnail(buffer.getvalue())
    with Image.open(io.BytesIO(thumb)) as image:
        assert image.mode == "RGB"
