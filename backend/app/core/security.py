import base64
import functools
import hashlib
import hmac
import json
import os
import secrets
import time
from pathlib import Path
from typing import Any, Optional

from app.core.config import settings

SECRET_FILE = Path(__file__).resolve().parents[2] / "storage" / ".secret_key"
PBKDF2_ITERATIONS = 120_000


@functools.lru_cache(maxsize=1)
def get_secret_key() -> bytes:
    """获取用于签发 Bearer Token 的密钥并缓存到内存；未配置时自动生成并持久化到 storage/.secret_key。"""
    if settings.auth_secret_key.strip():
        return settings.auth_secret_key.strip().encode("utf-8")

    SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
    if SECRET_FILE.is_file():
        cached = SECRET_FILE.read_text(encoding="utf-8").strip()
        if cached:
            return cached.encode("utf-8")

    generated = secrets.token_urlsafe(48)
    SECRET_FILE.write_text(generated, encoding="utf-8")
    try:
        os.chmod(SECRET_FILE, 0o600)
    except OSError:
        pass
    return generated.encode("utf-8")


def hash_password(password: str) -> str:
    """使用 PBKDF2-HMAC-SHA256 对密码进行加盐哈希。"""
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def verify_password(password: str, stored: str) -> bool:
    """恒定时间校验密码与存储哈希是否匹配。"""
    try:
        algo, iter_str, salt_hex, hash_hex = stored.split("$", 3)
        if algo != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(hash_hex)
    except (ValueError, TypeError):
        return False

    actual = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    return hmac.compare_digest(actual, expected)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def create_access_token(
    user_id: str,
    role: str,
    expire_hours: Optional[int] = None,
    token_version: int = 0,
) -> str:
    """签发标准 HMAC-SHA256 JWT 格式访问令牌。"""
    now = int(time.time())
    hours = expire_hours if expire_hours is not None else settings.token_expire_hours
    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "role": role,
        "tv": int(token_version),
        "iat": now,
        "exp": now + max(1, hours) * 3600,
    }
    signing_input = (
        f"{_b64url_encode(json.dumps(header, separators=(',', ':')).encode('utf-8'))}."
        f"{_b64url_encode(json.dumps(payload, separators=(',', ':')).encode('utf-8'))}"
    )
    sig = hmac.new(get_secret_key(), signing_input.encode("ascii"), hashlib.sha256).digest()
    return f"{signing_input}.{_b64url_encode(sig)}"


def decode_access_token(token: str) -> Optional[dict[str, Any]]:
    """校验算法头、签名与有效期并解析令牌载荷。"""
    try:
        header_b64, payload_b64, sig_b64 = token.split(".", 2)
    except ValueError:
        return None

    try:
        header = json.loads(_b64url_decode(header_b64).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(header, dict) or header.get("alg") != "HS256":
        return None

    signing_input = f"{header_b64}.{payload_b64}"
    expected_sig = hmac.new(get_secret_key(), signing_input.encode("ascii"), hashlib.sha256).digest()
    try:
        actual_sig = _b64url_decode(sig_b64)
    except Exception:
        return None

    if not hmac.compare_digest(actual_sig, expected_sig):
        return None

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(payload, dict):
        return None

    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or exp < time.time():
        return None
    if not payload.get("sub"):
        return None
    return payload
