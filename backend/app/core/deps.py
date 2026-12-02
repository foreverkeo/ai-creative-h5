import hmac
from typing import Any

from fastapi import Depends, HTTPException, Request

from app.core.config import settings
from app.core.database import get_user_by_id
from app.core.security import decode_access_token


def get_current_user(request: Request) -> dict[str, Any]:
    """解析 Bearer Token 并返回当前有效用户；未登录返回 401，被禁用返回 403。"""
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="请先登录后再使用此功能")

    token = auth_header[7:].strip()
    payload = decode_access_token(token)
    if not payload:
        raise HTTPException(status_code=401, detail="登录已过期，请重新登录")

    user = get_user_by_id(str(payload["sub"]))
    if not user:
        raise HTTPException(status_code=401, detail="用户不存在或已被移除")
    if user["status"] != "active":
        raise HTTPException(status_code=403, detail="当前账户已被停用，请联系管理员")
    if int(payload.get("tv", 0)) != int(user.get("token_version", 0)):
        raise HTTPException(status_code=401, detail="登录状态已失效（密码已变更），请重新登录")
    return user


def require_admin(current_user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    """校验当前用户具备管理员角色。"""
    if current_user.get("role") != "admin":
        raise HTTPException(status_code=403, detail="需要管理员权限")
    return current_user


def verify_platform_key(request: Request) -> None:
    """校验第三方算力平台上架对接密钥（X-Platform-Key）。"""
    configured = settings.platform_api_key.strip()
    if not configured:
        raise HTTPException(
            status_code=503,
            detail="平台对接密钥 PLATFORM_API_KEY 尚未配置，请先在 backend/.env 中设置",
        )
    provided = request.headers.get("X-Platform-Key", "").strip()
    if not provided or not hmac.compare_digest(provided, configured):
        raise HTTPException(status_code=401, detail="无效的平台对接密钥")
