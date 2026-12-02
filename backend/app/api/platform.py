from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.database import (
    adjust_user_units,
    find_or_create_platform_user,
    format_user_with_quota,
    get_quota_settings,
    units_to_micro,
    update_user_last_login,
)
from app.core.deps import verify_platform_key
from app.core.security import create_access_token

router = APIRouter(
    prefix="/api/v1/platform",
    tags=["platform"],
    dependencies=[Depends(verify_platform_key)],
)


class PlatformGrantRequest(BaseModel):
    external_user_id: str = Field(..., min_length=1, max_length=64)
    username: Optional[str] = Field(None, max_length=32)
    nickname: Optional[str] = Field(None, max_length=32)
    app_type: Literal["3d", "music"]
    units: float = Field(..., gt=0, le=100000)
    order_no: str = Field(..., min_length=1, max_length=80)
    remark: str = Field("", max_length=120)


class PlatformSsoRequest(BaseModel):
    external_user_id: str = Field(..., min_length=1, max_length=64)
    username: Optional[str] = Field(None, max_length=32)
    nickname: Optional[str] = Field(None, max_length=32)


@router.post("/grant")
def platform_grant_units(payload: PlatformGrantRequest):
    """算力平台购买下单回调：按购买份数自动开通账户并幂等发放对应应用份数。"""
    user = find_or_create_platform_user(
        external_uid=payload.external_user_id.strip(),
        username=payload.username,
        nickname=payload.nickname,
    )
    app_label = "3D 模型" if payload.app_type == "3d" else "AI 音乐"
    remark = payload.remark.strip() or f"平台订单购买 {app_label} {payload.units} 份 ({payload.order_no})"
    try:
        res = adjust_user_units(
            user_id=user["id"],
            app_type=payload.app_type,
            delta_micro=units_to_micro(payload.units),
            action="platform_grant",
            remark=remark,
            ref_no=f"platform:{payload.order_no.strip()}",
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return {
        "ok": True,
        "already_processed": res["already_processed"],
        "user": res["user"],
    }


@router.post("/sso")
def platform_sso(payload: PlatformSsoRequest):
    """算力平台免登接口：为平台用户签发 H5 访问令牌与直达链接。"""
    user = find_or_create_platform_user(
        external_uid=payload.external_user_id.strip(),
        username=payload.username,
        nickname=payload.nickname,
    )
    if user["status"] != "active":
        raise HTTPException(status_code=403, detail="该账户已被停用")

    update_user_last_login(user["id"])
    token = create_access_token(
        user["id"],
        user["role"],
        token_version=int(user.get("token_version", 0)),
    )
    qs = get_quota_settings()
    return {
        "token": token,
        "user": format_user_with_quota(user, qs),
        "urls": {
            "model3d": f"/3d.html?sso_token={token}",
            "music": f"/music.html?sso_token={token}",
        },
    }
