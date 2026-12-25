"""视频抽帧：OpenCV 按视频时长均匀分段，每段取拉普拉斯方差最清晰的 1 帧，输出高清原帧与 768px 压缩帧。"""
from __future__ import annotations

import io
import math
from pathlib import Path
from typing import Any

import cv2
from PIL import Image

from .config import (
    FRAME_ORIGINAL_QUALITY,
    FRAME_THUMB_EDGE,
    FRAME_THUMB_QUALITY,
)
from .errors import AppError
from .store import atomic_write_bytes

CANDIDATES_PER_SEGMENT = 5


def _read_total_frames(capture: cv2.VideoCapture) -> int:
    total = 0
    while True:
        ok, _frame = capture.read()
        if not ok:
            break
        total += 1
    return total


def _segment_candidates(total: int, segments: int) -> dict[int, int]:
    """为每个均匀分段挑选少量候选帧（降低逐帧清晰度计算开销）。"""
    mapping: dict[int, int] = {}
    for segment in range(segments):
        start = int(math.floor(segment * total / segments))
        end = int(math.floor((segment + 1) * total / segments))
        if end <= start:
            end = min(total, start + 1)
        span = end - start
        if span <= CANDIDATES_PER_SEGMENT:
            candidates = list(range(start, end))
        else:
            candidates = sorted(
                {
                    int(round(start + step * (span - 1) / (CANDIDATES_PER_SEGMENT - 1)))
                    for step in range(CANDIDATES_PER_SEGMENT)
                }
            )
        for index in candidates:
            if 0 <= index < total:
                mapping[index] = segment
    return mapping


def extract_frames(video_path: Path, session_dir: Path, target_frames: int) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """从视频中提取均匀分段的最清晰帧，写入 session_dir/frames/。"""
    frames_dir = session_dir / "frames"
    frames_dir.mkdir(parents=True, exist_ok=True)
    capture = cv2.VideoCapture(str(video_path))
    if not capture.isOpened():
        capture.release()
        raise AppError("VIDEO_DECODE_FAILED", "无法解码视频（请确认是有效的 MP4 / MOV / WebM 文件）", 400)
    try:
        fps = float(capture.get(cv2.CAP_PROP_FPS) or 0.0)
        if not math.isfinite(fps) or fps <= 0:
            fps = 25.0
        total = int(capture.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        meta_width = int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        meta_height = int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        if total <= 0:
            total = _read_total_frames(capture)
            capture.release()
            capture = cv2.VideoCapture(str(video_path))
            if not capture.isOpened():
                raise AppError("VIDEO_DECODE_FAILED", "无法解码视频（请确认是有效的 MP4 / MOV / WebM 文件）", 400)
        if total <= 0:
            raise AppError("VIDEO_DECODE_FAILED", "视频中没有可解码的画面", 400)

        segments = max(1, min(int(target_frames), int(total)))
        candidate_map = _segment_candidates(total, segments)
        best: dict[int, tuple[float, Any, int]] = {}
        decoded = 0
        while True:
            ok, frame = capture.read()
            if not ok:
                break
            segment = candidate_map.get(decoded)
            if segment is not None:
                gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
                sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
                previous = best.get(segment)
                if previous is None or sharpness > previous[0]:
                    best[segment] = (sharpness, frame.copy(), decoded)
            decoded += 1
        if decoded <= 0:
            raise AppError("VIDEO_DECODE_FAILED", "视频中没有可解码的画面", 400)
        if not best:
            raise AppError("VIDEO_DECODE_FAILED", "未能从视频中提取有效帧", 400)

        frames_meta: list[dict[str, Any]] = []
        for segment in range(segments):
            found = best.get(segment)
            if found is None:
                continue
            sharpness, frame, frame_number = found
            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = Image.fromarray(rgb)
            width, height = image.size
            original_buffer = io.BytesIO()
            image.save(original_buffer, format="JPEG", quality=FRAME_ORIGINAL_QUALITY, optimize=True)
            thumb = image.copy()
            thumb.thumbnail((FRAME_THUMB_EDGE, FRAME_THUMB_EDGE), Image.LANCZOS)
            thumb_buffer = io.BytesIO()
            thumb.save(thumb_buffer, format="JPEG", quality=FRAME_THUMB_QUALITY, optimize=True)
            index = len(frames_meta)
            atomic_write_bytes(frames_dir / f"{index}-original.jpg", original_buffer.getvalue())
            atomic_write_bytes(frames_dir / f"{index}-thumb.jpg", thumb_buffer.getvalue())
            frames_meta.append(
                {
                    "index": index,
                    "segment": segment,
                    "timeSec": round(frame_number / fps, 2),
                    "frameNumber": frame_number,
                    "width": width,
                    "height": height,
                    "sharpness": round(sharpness, 2),
                    "byteLength": len(original_buffer.getvalue()),
                }
            )
        if not frames_meta:
            raise AppError("VIDEO_DECODE_FAILED", "未能从视频中提取有效帧", 400)

        first = frames_meta[0]
        video_meta = {
            "durationSec": round(decoded / fps, 2),
            "fps": round(fps, 2),
            "frameCount": decoded,
            "width": meta_width or first["width"],
            "height": meta_height or first["height"],
        }
        return video_meta, frames_meta
    finally:
        capture.release()
