import re
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import (
    create_user,
    format_user_with_quota,
    get_quota_settings,
    get_user_by_username,
    list_ledger,
    redeem_code_for_user,
    update_user_fields,
    update_user_last_login,
)
from app.core.deps import get_current_user
from app.core.security import create_access_token, verify_password

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])

USERNAME_RE = re.compile(r"^[a-zA-Z0-9_-]{3,32}$")


class RegisterRequest(BaseModel):
    username: str = Field(..., min_length=3, max_length=32)
    password: str = Field(..., min_length=6, max_length=64)
    nickname: str = Field("", max_length=32)
    phone: str = Field("", max_length=20)


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class ChangePasswordRequest(BaseModel):
    old_password: str = Field(..., min_length=1, max_length=128)
    new_password: str = Field(..., min_length=6, max_length=64)


class RedeemRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=40)
    expected_app_type: Optional[Literal["3d", "music"]] = None


@router.get("/public-config")
def get_public_config():
    qs = get_quota_settings()
    return {
        "app_name": settings.app_name,
        "allow_public_register": qs["allow_public_register"],
        "quota_rules": qs,
    }


@router.post("/register")
def register(payload: RegisterRequest):
    qs = get_quota_settings()
    if not qs["allow_public_register"]:
        raise HTTPException(status_code=403, detail="当前已关闭自助注册，请联系管理员开通账户")

    username = payload.username.strip()
    if not USERNAME_RE.match(username):
        raise HTTPException(status_code=400, detail="用户名需为 3~32 位字母、数字、下划线或短横线")

    if get_user_by_username(username):
        raise HTTPException(status_code=409, detail="该用户名已被注册")

    user = create_user(
        username=username,
        password=payload.password,
        nickname=payload.nickname.strip() or username,
        phone=payload.phone.strip(),
        role="user",
        initial_3d_units=qs["register_bonus_3d_units"],
        initial_music_units=qs["register_bonus_music_units"],
        bonus_action="register_bonus",
        bonus_remark="新用户注册赠送体验份数",
    )
    update_user_last_login(user["id"])
    fresh = get_user_by_username(username) or user
    token = create_access_token(
        fresh["id"],
        fresh["role"],
        token_version=int(fresh.get("token_version", 0)),
    )
    return {
        "token": token,
        "user": format_user_with_quota(fresh, qs),
        "quota_rules": qs,
    }


@router.post("/login")
def login(payload: LoginRequest):
    username = payload.username.strip()
    user = get_user_by_username(username)
    if not user or not verify_password(payload.password, user["password_hash"]):
        raise HTTPException(status_code=401, detail="用户名或密码错误")
    if user["status"] != "active":
        raise HTTPException(status_code=403, detail="该账户已被停用，请联系管理员")

    update_user_last_login(user["id"])
    fresh = get_user_by_username(username) or user
    qs = get_quota_settings()
    token = create_access_token(
        fresh["id"],
        fresh["role"],
        token_version=int(fresh.get("token_version", 0)),
    )
    return {
        "token": token,
        "user": format_user_with_quota(fresh, qs),
        "quota_rules": qs,
    }


@router.get("/me")
def get_me(current_user: dict = Depends(get_current_user)):
    qs = get_quota_settings()
    return {
        "user": format_user_with_quota(current_user, qs),
        "quota_rules": qs,
    }


@router.post("/change-password")
def change_password(
    payload: ChangePasswordRequest,
    current_user: dict = Depends(get_current_user),
):
    if not verify_password(payload.old_password, current_user["password_hash"]):
        raise HTTPException(status_code=400, detail="原密码不正确")
    update_user_fields(current_user["id"], new_password=payload.new_password)
    return {"ok": True, "message": "密码修改成功"}


@router.post("/redeem")
def redeem_code(
    payload: RedeemRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        res = redeem_code_for_user(
            current_user["id"],
            payload.code,
            expected_app_type=payload.expected_app_type,
        )
    except ValueError as exc:
        msg = str(exc)
        detail = msg.split(":", 1)[1] if ":" in msg else msg
        raise HTTPException(status_code=400, detail=detail) from exc
    return res


@router.get("/ledger")
def get_my_ledger(
    app_type: Optional[str] = Query(None, description="3d 或 music"),
    limit: int = Query(30, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
):
    return list_ledger(user_id=current_user["id"], app_type=app_type, limit=limit)
