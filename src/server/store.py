"""存储层：原子 JSON 读写、备份与损坏回退、不可变 ID、图片文件与串行写锁。"""
from __future__ import annotations

import base64
import hashlib
import io
import json
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

from PIL import Image, UnidentifiedImageError

from .config import (
    ALLOWED_IMAGE_FORMATS,
    MAX_IMAGE_BYTES,
    MAX_IMAGE_PIXELS,
    THUMB_MAX_SIDE,
    THUMB_QUALITY,
)
from .errors import AppError

BACKUP_KEEP = 6
REPLACE_RETRIES = 6
REPLACE_BASE_DELAY = 0.02


def utc_now() -> str:
    return datetime.now(timezone.utc).astimezone().isoformat(timespec="seconds")


def new_id(prefix: str) -> str:
    """不可变 ID：前缀 + 32 位十六进制 uuid4。"""
    return prefix + "-" + uuid.uuid4().hex


_ID_RE = __import__("re").compile(r"^[a-z]+-[0-9a-f]{32}$")


def is_valid_id(value: str) -> bool:
    return isinstance(value, str) and bool(_ID_RE.match(value))


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def json_bytes(value: Any) -> bytes:
    return (json.dumps(value, ensure_ascii=False, indent=2) + "\n").encode("utf-8")


def replace_with_retry(source: Path, target: Path) -> None:
    """os.replace 的 Windows 重试版本：杀软/索引器短暂占用时递增等待。"""
    for attempt in range(REPLACE_RETRIES):
        try:
            os.replace(source, target)
            return
        except PermissionError:
            if attempt == REPLACE_RETRIES - 1:
                raise
            time.sleep(REPLACE_BASE_DELAY * (attempt + 1))


def atomic_write_bytes(path: Path, data: bytes, mode: int | None = None) -> None:
    """tmp + flush + fsync + replace 原子写；失败清理临时文件。"""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name("." + path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with open(tmp, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        if mode is not None:
            try:
                os.chmod(tmp, mode)
            except OSError:
                pass
        replace_with_retry(tmp, path)
        if mode is not None:
            try:
                os.chmod(path, mode)
            except OSError:
                pass
    finally:
        if tmp.exists():
            try:
                tmp.unlink()
            except OSError:
                pass


def validate_image_bytes(data: bytes) -> dict:
    """校验图片内容（格式、像素、大小），返回宽高/格式/扩展名。"""
    if not data:
        raise AppError("INVALID_IMAGE", "图片文件为空", 400)
    if len(data) > MAX_IMAGE_BYTES:
        raise AppError("IMAGE_TOO_LARGE", "图片文件不能超过 30 MiB", 413)
    try:
        with Image.open(io.BytesIO(data)) as probe:
            fmt = (probe.format or "").upper()
            width, height = probe.size
            probe.verify()
    except (UnidentifiedImageError, OSError, ValueError):
        raise AppError("INVALID_IMAGE", "文件不是受支持的图片（PNG / JPEG / WEBP）", 400)
    if fmt not in ALLOWED_IMAGE_FORMATS:
        raise AppError("UNSUPPORTED_IMAGE_FORMAT", "仅支持 PNG、JPEG、WEBP 图片", 400)
    if width < 1 or height < 1 or width * height > MAX_IMAGE_PIXELS:
        raise AppError("IMAGE_DIMENSIONS_INVALID", "图片尺寸超出安全限制", 400)
    return {"format": fmt, "ext": ALLOWED_IMAGE_FORMATS[fmt], "width": width, "height": height}


def make_thumbnail(data: bytes) -> bytes:
    """生成 JPEG 缩略图（最长边不超过 THUMB_MAX_SIDE）。"""
    with Image.open(io.BytesIO(data)) as image:
        if image.mode in ("RGBA", "LA", "P"):
            image = image.convert("RGBA")
            background = Image.new("RGB", image.size, (255, 255, 255))
            background.paste(image, mask=image.split()[-1])
            image = background
        elif image.mode != "RGB":
            image = image.convert("RGB")
        image.thumbnail((THUMB_MAX_SIDE, THUMB_MAX_SIDE))
        out = io.BytesIO()
        image.save(out, format="JPEG", quality=THUMB_QUALITY, optimize=True)
        return out.getvalue()


class JsonStore:
    """扁平 JSON 文档存储：串行写锁、校验、备份、损坏回退。

    目录约定：
      <data_dir>/data/<name>.json
      <data_dir>/backups/<name>/<timestamp>.json
      <data_dir>/images/originals|thumbs/
      <data_dir>/trash/
      <data_dir>/logs/
    """

    def __init__(self, data_dir: Path):
        self.data_dir = Path(data_dir).resolve()
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.json_dir = self.data_dir / "data"
        self.backup_dir = self.data_dir / "backups"
        self.images_dir = self.data_dir / "images"
        self.originals_dir = self.images_dir / "originals"
        self.thumbs_dir = self.images_dir / "thumbs"
        self.trash_dir = self.data_dir / "trash"
        self.logs_dir = self.data_dir / "logs"
        for directory in (
            self.json_dir,
            self.backup_dir,
            self.originals_dir,
            self.thumbs_dir,
            self.trash_dir,
            self.logs_dir,
        ):
            directory.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.issues: list[dict] = []
        self._corrupt: set[str] = set()

    # ---------- JSON 文档 ----------
    def _document_path(self, name: str) -> Path:
        if "/" in name or "\\" in name or not name.endswith(".json") or name.startswith("."):
            raise AppError("INVALID_DOCUMENT_NAME", "文档名称无效", 400)
        return self.json_dir / name

    def _backup_paths(self, name: str) -> list[Path]:
        folder = self.backup_dir / name[:-5]
        if not folder.is_dir():
            return []
        return sorted(folder.glob("*.json"), key=lambda p: p.name, reverse=True)

    def _record_issue(self, name: str, message: str) -> None:
        for issue in self.issues:
            if issue.get("file") == name and issue.get("message") == message:
                return
        self.issues.append({"file": name, "message": message})

    def _backup_current(self, name: str, raw: bytes) -> None:
        folder = self.backup_dir / name[:-5]
        folder.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y%m%dT%H%M%S%f")
        atomic_write_bytes(folder / (stamp + ".json"), raw)
        existing = sorted(folder.glob("*.json"), key=lambda p: p.name, reverse=True)
        for old in existing[BACKUP_KEEP:]:
            try:
                old.unlink()
            except OSError:
                pass

    def read_document(
        self,
        name: str,
        default_factory: Callable[[], Any],
        validator: Callable[[Any], None] | None = None,
    ) -> Any:
        """读取文档；损坏时回退最近有效备份，不覆盖坏文件。"""
        path = self._document_path(name)
        with self.lock:
            if not path.exists():
                return default_factory()
            try:
                raw = path.read_bytes()
                data = json.loads(raw.decode("utf-8-sig"))
                if validator:
                    validator(data)
                return data
            except Exception as exc:  # 损坏：记录问题并尝试备份回退
                self._corrupt.add(name)
                self._record_issue(name, "文件损坏，已回退最近有效备份：" + str(exc)[:160])
                for backup in self._backup_paths(name):
                    try:
                        data = json.loads(backup.read_bytes().decode("utf-8-sig"))
                        if validator:
                            validator(data)
                        return data
                    except Exception:
                        continue
                raise AppError("FILE_CORRUPT", f"{name} 损坏且没有可用备份", 500)

    def write_document(
        self,
        name: str,
        data: Any,
        validator: Callable[[Any], None] | None = None,
        mode: int | None = None,
    ) -> Any:
        """校验后原子写入；写入前备份上一版本。损坏文件不会被静默覆盖。"""
        path = self._document_path(name)
        with self.lock:
            if name in self._corrupt:
                raise AppError("FILE_CORRUPT", f"{name} 处于损坏状态，请先处理后再写入", 409)
            if validator:
                validator(data)
            if path.exists():
                try:
                    previous = path.read_bytes()
                    json.loads(previous.decode("utf-8-sig"))
                    self._backup_current(name, previous)
                except Exception:
                    # 现有文件损坏：保留原样，拒绝覆写
                    self._corrupt.add(name)
                    self._record_issue(name, "文件损坏，写入已暂停")
                    raise AppError("FILE_CORRUPT", f"{name} 损坏，写入已暂停", 409)
            atomic_write_bytes(path, json_bytes(data), mode=mode)
            return data

    # ---------- 图片文件 ----------
    def image_path(self, relative: str) -> Path:
        """将文档中的相对路径解析到数据目录内，拒绝越界。"""
        candidate = (self.data_dir / relative).resolve()
        try:
            candidate.relative_to(self.data_dir)
        except ValueError:
            raise AppError("UNSAFE_PATH", "路径越过数据目录", 400)
        return candidate

    def save_image(self, image_id: str, data: bytes) -> dict:
        """写入原图与缩略图（不可变）；返回元数据片段。"""
        meta = validate_image_bytes(data)
        original = f"images/originals/{image_id}.{meta['ext']}"
        thumb = f"images/thumbs/{image_id}.jpg"
        atomic_write_bytes(self.data_dir / original, data)
        atomic_write_bytes(self.data_dir / thumb, make_thumbnail(data))
        return {
            "file": original,
            "thumb": thumb,
            "width": meta["width"],
            "height": meta["height"],
            "mediaType": "image/" + ("jpeg" if meta["ext"] == "jpg" else meta["ext"]),
            "sha256": sha256_hex(data),
            "byteLength": len(data),
        }

    def trash_image(self, relative_paths: list[str]) -> None:
        """把图片移到 trash/（保留可恢复路径），失败时不阻断主流程。"""
        for relative in relative_paths:
            if not relative:
                continue
            try:
                source = self.image_path(relative)
                if not source.exists():
                    continue
                target = self.trash_dir / (source.stem + "-" + uuid.uuid4().hex[:8] + source.suffix)
                replace_with_retry(source, target)
            except (OSError, AppError):
                continue

    def save_ref_snapshot(self, history_id: str, index: int, data: bytes) -> str:
        """保存参考图缩略快照：images/refs/<historyId>/<n>.jpg（不可变）。"""
        meta = validate_image_bytes(data)
        relative = f"images/refs/{history_id}/{index}.jpg"
        atomic_write_bytes(self.data_dir / relative, make_thumbnail(data))
        return relative

    def remove_refs_dir(self, history_id: str) -> None:
        """历史记录删除时移除其参考图快照目录（失败不阻断）。"""
        if not is_valid_id(history_id):
            return
        folder = self.images_dir / "refs" / history_id
        if not folder.is_dir():
            return
        try:
            for child in folder.iterdir():
                child.unlink()
            folder.rmdir()
        except OSError:
            pass

    # ---------- 辅助 ----------
    def append_log(self, text: str) -> None:
        """脱敏日志：调用方必须保证不含密钥/令牌。"""
        try:
            line = f"{utc_now()} {text}\n"
            with open(self.logs_dir / "app.log", "a", encoding="utf-8") as stream:
                stream.write(line)
        except OSError:
            pass


def encode_b64(data: bytes) -> str:
    return base64.b64encode(data).decode("ascii")
