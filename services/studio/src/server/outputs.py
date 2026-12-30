"""历史成片只读输出：供名片后台内容代建展示库批量录款勾选导入。"""
from __future__ import annotations

from typing import Any

from .errors import AppError
from .history import HistoryService

OUTPUT_KINDS = ("generated", "imported", "all")
DEFAULT_LIMIT = 50
MAX_LIMIT = 200


def list_history_outputs(
    history_service: HistoryService,
    *,
    base_path: str = "",
    kind: str = "generated",
    limit: int = DEFAULT_LIMIT,
    offset: int = 0,
) -> dict[str, Any]:
    kind_filter = (kind or "generated").strip()
    if kind_filter not in OUTPUT_KINDS:
        raise AppError("INVALID_ARGUMENT", "kind 仅支持 generated / imported / all", 400)
    if isinstance(limit, bool) or not isinstance(limit, int) or limit < 1:
        raise AppError("INVALID_ARGUMENT", "limit 需为正整数", 400)
    if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
        raise AppError("INVALID_ARGUMENT", "offset 需为非负整数", 400)
    limit = min(limit, MAX_LIMIT)
    prefix = base_path.rstrip("/")
    items = history_service.list_items()
    if kind_filter != "all":
        items = [item for item in items if item.get("kind") == kind_filter]
    items = sorted(items, key=lambda item: str(item.get("createdAt") or ""), reverse=True)
    total = len(items)
    page = items[offset:offset + limit]
    outputs = []
    for item in page:
        item_id = item["id"]
        outputs.append(
            {
                "id": item_id,
                "kind": item.get("kind", ""),
                "presetId": item.get("presetId"),
                "presetName": item.get("presetName", ""),
                "prompt": item.get("prompt", ""),
                "size": item.get("size", ""),
                "width": item.get("width"),
                "height": item.get("height"),
                "channelId": item.get("channelId", ""),
                "channelName": item.get("channelName", ""),
                "model": item.get("model", ""),
                "createdAt": item.get("createdAt", ""),
                "sha256": item.get("sha256", ""),
                "byteLength": item.get("byteLength"),
                "mediaType": item.get("mediaType", ""),
                "thumbUrl": f"{prefix}/api/internal/outputs/{item_id}/image?variant=thumb",
                "imageUrl": f"{prefix}/api/internal/outputs/{item_id}/image",
            }
        )
    return {
        "ok": True,
        "items": outputs,
        "total": total,
        "offset": offset,
        "limit": limit,
        "kind": kind_filter,
    }
