import re
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import (
    adjust_user_units,
    batch_cleanup_tasks,
    cleanup_expired_music_assets,
    count_tasks,
    create_redeem_codes,
    create_user,
    delete_task_and_files,
    format_user_with_quota,
    get_admin_overview,
    get_custom_blocked_words,
    get_quota_settings,
    get_user_by_id,
    get_user_by_username,
    list_ledger,
    list_moderation_logs,
    list_redeem_codes,
    list_tasks,
    list_users,
    revoke_redeem_code,
    units_to_micro,
    update_custom_blocked_words,
    update_quota_settings,
    update_user_fields,
)
from app.core.deps import require_admin

router = APIRouter(prefix="/api/v1/admin", tags=["admin"], dependencies=[Depends(require_admin)])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()
USERNAME_RE = re.compile(r"^[a-zA-Z0-9_-]{3,32}$")


class QuotaSettingsUpdate(BaseModel):
    music_instrumental_per_unit: float = Field(..., gt=0.01, le=10000)
    music_vocal_per_unit: float = Field(..., gt=0.01, le=10000)
    model3d_fast_per_unit: float = Field(..., gt=0.01, le=10000)
    model3d_pro_per_unit: float = Field(..., gt=0.01, le=10000)
    register_bonus_3d_units: float = Field(..., ge=0, le=10000)
    register_bonus_music_units: float = Field(..., ge=0, le=10000)
    allow_public_register: bool = True


class AdminCreateUserRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=32)
    password: str = Field(..., min_length=6, max_length=64)
    nickname: str = Field("", max_length=32)
    phone: str = Field("", max_length=20)
    role: Literal["user", "admin"] = "user"
    initial_3d_units: float = Field(0, ge=0, le=100000)
    initial_music_units: float = Field(0, ge=0, le=100000)


class AdminUpdateUserRequest(BaseModel):
    nickname: Optional[str] = Field(None, max_length=32)
    phone: Optional[str] = Field(None, max_length=20)
    status: Optional[Literal["active", "disabled"]] = None
    role: Optional[Literal["user", "admin"]] = None
    new_password: Optional[str] = Field(None, min_length=6, max_length=64)


class AdjustUnitsRequest(BaseModel):
    app_type: Literal["3d", "music"]
    delta_units: float = Field(..., ge=-100000, le=100000)
    remark: str = Field("管理员后台调整", max_length=120)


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


@router.get("/settings")
def admin_get_settings():
    return get_quota_settings()


@router.put("/settings")
def admin_update_settings(payload: QuotaSettingsUpdate):
    return update_quota_settings(payload.model_dump())


@router.get("/users")
def admin_list_users(
    q: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return list_users(q=q, limit=limit, offset=offset)


@router.post("/users")
def admin_create_user(
    payload: AdminCreateUserRequest,
    admin_user: dict = Depends(require_admin),
):
    username = payload.username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(status_code=400, detail="用户名需为 3~32 位字母、数字、下划线或短横线")
    if get_user_by_username(username):
        raise HTTPException(status_code=409, detail="用户名已存在")

    user = create_user(
        username=username,
        password=payload.password,
        nickname=payload.nickname.strip() or username,
        phone=payload.phone.strip(),
        role=payload.role,
        initial_3d_units=payload.initial_3d_units,
        initial_music_units=payload.initial_music_units,
        bonus_action="admin_adjust",
        bonus_remark="管理员开户初始发放",
        operator_id=admin_user["id"],
    )
    return {"user": format_user_with_quota(user)}


@router.patch("/users/{user_id}")
def admin_update_user(
    user_id: str,
    payload: AdminUpdateUserRequest,
    admin_user: dict = Depends(require_admin),
):
    target = get_user_by_id(user_id)
    if not target:
        raise HTTPException(status_code=404, detail="用户不存在")
    if user_id == admin_user["id"] and (payload.status == "disabled" or payload.role == "user"):
        raise HTTPException(status_code=400, detail="不能禁用或降级当前登录的管理员自己")

    updated = update_user_fields(
        user_id,
        nickname=payload.nickname,
        phone=payload.phone,
        status=payload.status,
        role=payload.role,
        new_password=payload.new_password,
    )
    return {"user": format_user_with_quota(updated)}  # type: ignore[arg-type]


@router.post("/users/{user_id}/adjust-units")
def admin_adjust_units(
    user_id: str,
    payload: AdjustUnitsRequest,
    admin_user: dict = Depends(require_admin),
):
    delta_micro = units_to_micro(payload.delta_units)
    if delta_micro == 0:
        raise HTTPException(status_code=400, detail="调整份数不能为 0")
    try:
        res = adjust_user_units(
            user_id=user_id,
            app_type=payload.app_type,
            delta_micro=delta_micro,
            action="admin_adjust",
            remark=payload.remark.strip() or "管理员后台调整",
            operator_id=admin_user["id"],
        )
    except ValueError as exc:
        msg = str(exc)
        detail = msg.split(":", 1)[1] if ":" in msg else msg
        status_code = 404 if msg.startswith("USER_NOT_FOUND") else 400
        raise HTTPException(status_code=status_code, detail=detail) from exc
    return res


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


@router.post("/redeem-codes/{code}/revoke")
def admin_revoke_redeem_code(code: str):
    ok = revoke_redeem_code(code)
    if not ok:
        raise HTTPException(status_code=400, detail="仅未使用的兑换码可以作废")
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


@router.get("/ledger")
def admin_list_ledger(
    user_id: Optional[str] = Query(None),
    app_type: Optional[str] = Query(None),
    action: Optional[str] = Query(None),
    limit: int = Query(60, ge=1, le=200),
    offset: int = Query(0, ge=0),
):
    return list_ledger(
        user_id=user_id,
        app_type=app_type,
        action=action,
        limit=limit,
        offset=offset,
    )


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
