import csv
import io
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import (
    batch_cleanup_tasks,
    cleanup_expired_music_assets,
    count_tasks,
    create_redeem_codes,
    delete_task_and_files,
    export_redeem_codes_ledger,
    force_release_music_pass,
    get_admin_overview,
    get_custom_blocked_words,
    list_moderation_logs,
    list_redeem_codes,
    list_tasks,
    revoke_redeem_code,
    update_custom_blocked_words,
)
from app.core.deps import require_admin

router = APIRouter(prefix="/api/v1/admin", tags=["admin"], dependencies=[Depends(require_admin)])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()


class BatchRedeemCreateRequest(BaseModel):
    app_type: Literal["3d", "music"]
    units: float = Field(..., gt=0, le=10000)
    count: int = Field(..., ge=1, le=500)
    batch_note: str = Field("", max_length=80)


class BatchCleanupRequest(BaseModel):
    older_than_days: Optional[int] = Field(None, ge=0, le=3650)
    status: Optional[Literal["failed", "succeeded"]] = None


@router.get("/overview")
def admin_overview():
    return get_admin_overview(STORAGE_ROOT)


@router.get("/redeem-codes")
def admin_list_redeem_codes(
    app_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    limit: int = Query(100, ge=1, le=500),
):
    items = list_redeem_codes(app_type=app_type, status=status, limit=limit)
    music_base = settings.music_public_base_url.rstrip("/")
    for item in items:
        if item.get("app_type") == "music":
            item["access_url"] = f"{music_base}/?code={item['code']}"
    return {"items": items}


@router.post("/redeem-codes/batch")
def admin_create_redeem_codes(
    payload: BatchRedeemCreateRequest,
    admin_user: dict = Depends(require_admin),
):
    try:
        items = create_redeem_codes(
            app_type=payload.app_type,
            units=payload.units,
            count=payload.count,
            batch_note=payload.batch_note,
            created_by=admin_user["id"],
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    music_base = settings.music_public_base_url.rstrip("/")
    for item in items:
        if item.get("app_type") == "music":
            item["access_url"] = f"{music_base}/?code={item['code']}"
    return {"items": items}


@router.post("/music/cleanup-expired")
def admin_cleanup_expired_music():
    """手动触发清理超过保留期（默认 180 天 / 6 个月）的音乐音频文件。"""
    return cleanup_expired_music_assets(STORAGE_ROOT, settings.music_asset_retention_days)


def _safe_csv_cell(val: Any) -> str:
    text = "" if val is None else str(val).replace("\x00", "")
    if text and text[0] in ("=", "+", "-", "@"):
        return f"'{text}"
    return text


STATUS_LABELS = {
    "unused": "未使用",
    "in_use": "生成中",
    "used": "已核销",
    "revoked": "已作废",
    "expired": "已过期",
}


@router.get("/redeem-codes/export")
def admin_export_redeem_codes(
    app_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    batch_note: Optional[str] = Query(None),
):
    """全量导出所有兑换码状态台账 CSV（人工核账与极端灾备补发兜底）。"""
    rows = export_redeem_codes_ledger(
        app_type=app_type,
        status=status,
        batch_note=batch_note,
    )
    music_base = settings.music_public_base_url.rstrip("/")

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "兑换码",
            "直达链接",
            "应用",
            "面额/次数",
            "当前状态",
            "批次备注",
            "创建时间",
            "过期时间",
            "核销时间",
            "使用人",
            "关联任务ID",
            "任务状态",
            "作品标题",
            "音频链接",
            "音频已清理",
        ]
    )
    for item in rows:
        is_music = item.get("app_type") == "music"
        access_url = f"{music_base}/?code={item['code']}" if is_music else ""
        preview_url = item.get("preview_url") or ""
        if preview_url and is_music and preview_url.startswith("/"):
            preview_url = f"{music_base}{preview_url}"
        used_by = item.get("used_by_username") or item.get("used_by") or ""
        writer.writerow(
            [
                _safe_csv_cell(item.get("code")),
                _safe_csv_cell(access_url),
                _safe_csv_cell("AI 音乐" if is_music else "3D 模型"),
                _safe_csv_cell(item.get("units")),
                _safe_csv_cell(STATUS_LABELS.get(str(item.get("status")), item.get("status"))),
                _safe_csv_cell(item.get("batch_note") or ""),
                _safe_csv_cell(item.get("created_at") or ""),
                _safe_csv_cell(item.get("expires_at") or ""),
                _safe_csv_cell(item.get("used_at") or ""),
                _safe_csv_cell(used_by),
                _safe_csv_cell(item.get("task_id") or ""),
                _safe_csv_cell(item.get("task_status") or ""),
                _safe_csv_cell(item.get("task_title") or ""),
                _safe_csv_cell(preview_url),
                _safe_csv_cell("是" if item.get("assets_purged") else "否"),
            ]
        )

    csv_bytes = ("\ufeff" + buf.getvalue()).encode("utf-8")
    today = datetime.now(timezone.utc).strftime("%Y%m%d")
    return Response(
        content=csv_bytes,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="redeem-codes-ledger-{today}.csv"'},
    )


@router.post("/redeem-codes/{code}/revoke")
def admin_revoke_redeem_code(code: str):
    ok = revoke_redeem_code(code)
    if not ok:
        raise HTTPException(status_code=400, detail="仅未使用的兑换码可以作废")
    return {"ok": True}


@router.post("/redeem-codes/{code}/release")
def admin_release_redeem_code(code: str):
    """手动释放卡在生成中(in_use)的音乐兑换码回未使用状态。"""
    ok = force_release_music_pass(code)
    if not ok:
        raise HTTPException(status_code=400, detail="仅生成中(in_use)的音乐兑换码可手动释放")
    return {"ok": True}


@router.get("/tasks")
def admin_list_tasks(
    type: Optional[str] = Query(None),
    sub_type: Optional[str] = Query(None),
    status: Optional[str] = Query(None),
    user_id: Optional[str] = Query(None),
    q: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    items = list_tasks(
        task_type=type,
        user_id=user_id,
        sub_type=sub_type,
        status=status,
        q=q,
        limit=limit,
        offset=offset,
    )
    total = count_tasks(
        task_type=type,
        user_id=user_id,
        sub_type=sub_type,
        status=status,
        q=q,
    )
    return {"total": total, "items": items}


@router.delete("/tasks/{task_id}")
def admin_delete_task(task_id: str):
    deleted, freed_bytes = delete_task_and_files(task_id, STORAGE_ROOT)
    if not deleted:
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"ok": True, "freed_bytes": freed_bytes}


@router.post("/tasks/batch-cleanup")
def admin_batch_cleanup(payload: BatchCleanupRequest):
    try:
        return batch_cleanup_tasks(
            STORAGE_ROOT,
            older_than_days=payload.older_than_days,
            status=payload.status,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class BlockedWordsUpdateRequest(BaseModel):
    words: list[str] = Field(default_factory=list, max_length=2000)


@router.get("/moderation/logs")
def admin_list_moderation_logs(
    user_id: Optional[str] = Query(None),
    stage: Optional[Literal["input", "ai_output"]] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return list_moderation_logs(user_id=user_id, stage=stage, limit=limit, offset=offset)


@router.get("/moderation/words")
def admin_get_blocked_words():
    return {"words": get_custom_blocked_words()}


@router.put("/moderation/words")
def admin_update_blocked_words(payload: BlockedWordsUpdateRequest):
    words = update_custom_blocked_words(payload.words)
    return {"words": words, "count": len(words)}
