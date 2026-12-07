import json
import secrets
import shutil
import sqlite3
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Optional

from app.core.config import settings
from app.core.security import hash_password

DB_PATH = Path(__file__).resolve().parents[2] / "storage" / "tasks.db"

# 定点微份缩放因子：2520 * 10000，可整除 1..10, 12, 14, 15, 18, 20, 24, 25, 30, 40, 50, 60, 100 等常见分母
UNIT_SCALE = 25_200_000

DEFAULT_QUOTA_SETTINGS: dict[str, str] = {
    "music_instrumental_per_unit": "20",
    "music_vocal_per_unit": "10",
    "model3d_fast_per_unit": "10",
    "model3d_pro_per_unit": "3",
    "register_bonus_3d_units": "0.5",
    "register_bonus_music_units": "0.5",
    "allow_public_register": "true",
}

REDEEM_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"


def units_to_micro(units: float) -> int:
    return int(round(float(units) * UNIT_SCALE))


def micro_to_units(micro: int) -> float:
    return round(micro / UNIT_SCALE, 4)


def calc_cost_micro(per_unit: float) -> int:
    """根据『1 份可生成条数/个数』换算单次任务消耗的微份数。"""
    if per_unit <= 0:
        raise ValueError("单份可生成数量必须大于 0")
    rounded = round(per_unit)
    if abs(per_unit - rounded) < 1e-9 and rounded >= 1:
        return max(1, UNIT_SCALE // int(rounded))
    if per_unit >= 1:
        return max(1, int(UNIT_SCALE // per_unit))
    return max(1, int(round(UNIT_SCALE / per_unit)))


def calc_remaining_count(balance_micro: int, per_unit: float) -> int:
    if balance_micro <= 0 or per_unit <= 0:
        return 0
    return balance_micro // calc_cost_micro(per_unit)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _get_conn(manual_tx: bool = False) -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(
        DB_PATH,
        isolation_level=None if manual_tx else "",
        check_same_thread=False,
    )
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn


def _ensure_task_columns(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(tasks)").fetchall()}
    migrations = {
        "user_id": "ALTER TABLE tasks ADD COLUMN user_id TEXT DEFAULT NULL",
        "sub_type": "ALTER TABLE tasks ADD COLUMN sub_type TEXT NOT NULL DEFAULT ''",
        "cost_micro": "ALTER TABLE tasks ADD COLUMN cost_micro INTEGER NOT NULL DEFAULT 0",
        "refunded": "ALTER TABLE tasks ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0",
        "deleted": "ALTER TABLE tasks ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0",
        "redeem_code": "ALTER TABLE tasks ADD COLUMN redeem_code TEXT DEFAULT NULL",
        "assets_purged": "ALTER TABLE tasks ADD COLUMN assets_purged INTEGER NOT NULL DEFAULT 0",
    }
    for col_name, ddl in migrations.items():
        if col_name not in cols:
            conn.execute(ddl)


def _ensure_redeem_code_columns(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(redeem_codes)").fetchall()}
    migrations = {
        "task_id": "ALTER TABLE redeem_codes ADD COLUMN task_id TEXT DEFAULT NULL",
        "expires_at": "ALTER TABLE redeem_codes ADD COLUMN expires_at TEXT DEFAULT NULL",
    }
    for col_name, ddl in migrations.items():
        if col_name not in cols:
            conn.execute(ddl)


def _ensure_user_columns(conn: sqlite3.Connection) -> None:
    cols = {row["name"] for row in conn.execute("PRAGMA table_info(users)").fetchall()}
    migrations = {
        "token_version": "ALTER TABLE users ADD COLUMN token_version INTEGER NOT NULL DEFAULT 0",
    }
    for col_name, ddl in migrations.items():
        if col_name not in cols:
            conn.execute(ddl)


def init_db() -> None:
    """初始化 SQLite 表结构并播种默认配置与初始管理员账户。"""
    with _get_conn() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS tasks (
                id TEXT PRIMARY KEY,
                type TEXT NOT NULL,
                status TEXT NOT NULL,
                progress INTEGER NOT NULL DEFAULT 0,
                stage_label TEXT NOT NULL DEFAULT '',
                input_json TEXT,
                result_json TEXT,
                error TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        _ensure_task_columns(conn)
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_user_created ON tasks(user_id, created_at DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_tasks_type_created ON tasks(type, created_at DESC)")

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id TEXT PRIMARY KEY,
                username TEXT NOT NULL UNIQUE,
                nickname TEXT NOT NULL DEFAULT '',
                phone TEXT NOT NULL DEFAULT '',
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'user',
                status TEXT NOT NULL DEFAULT 'active',
                external_platform_uid TEXT UNIQUE,
                model3d_units_micro INTEGER NOT NULL DEFAULT 0,
                music_units_micro INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                last_login_at TEXT,
                token_version INTEGER NOT NULL DEFAULT 0
            )
            """
        )
        _ensure_user_columns(conn)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS system_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS quota_ledger (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                app_type TEXT NOT NULL,
                action TEXT NOT NULL,
                sub_type TEXT NOT NULL DEFAULT '',
                delta_micro INTEGER NOT NULL,
                balance_after_micro INTEGER NOT NULL,
                task_id TEXT,
                ref_no TEXT,
                remark TEXT NOT NULL DEFAULT '',
                operator_id TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ledger_user ON quota_ledger(user_id, created_at DESC)")
        conn.execute("CREATE INDEX IF NOT EXISTS idx_ledger_created ON quota_ledger(created_at DESC)")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_ledger_ref_no ON quota_ledger(ref_no) WHERE ref_no IS NOT NULL"
        )

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS redeem_codes (
                code TEXT PRIMARY KEY,
                app_type TEXT NOT NULL,
                units_micro INTEGER NOT NULL,
                status TEXT NOT NULL DEFAULT 'unused',
                used_by TEXT,
                used_at TEXT,
                batch_note TEXT NOT NULL DEFAULT '',
                created_by TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        _ensure_redeem_code_columns(conn)

        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS moderation_logs (
                id TEXT PRIMARY KEY,
                user_id TEXT,
                app_type TEXT NOT NULL DEFAULT 'music',
                stage TEXT NOT NULL,
                provider TEXT NOT NULL,
                decision TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '',
                reason TEXT NOT NULL DEFAULT '',
                excerpt TEXT NOT NULL DEFAULT '',
                task_id TEXT,
                created_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_moderation_user_created ON moderation_logs(user_id, created_at DESC)"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_moderation_created ON moderation_logs(created_at DESC)"
        )

        now = _now_iso()
        for key, value in DEFAULT_QUOTA_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO system_settings (key, value, updated_at) VALUES (?, ?, ?)",
                (key, value, now),
            )

        admin_row = conn.execute("SELECT id FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        if not admin_row:
            admin_id = f"usr_{uuid.uuid4().hex[:10]}"
            init_units = units_to_micro(10.0)
            conn.execute(
                """
                INSERT INTO users (
                    id, username, nickname, phone, password_hash, role, status,
                    model3d_units_micro, music_units_micro, created_at, updated_at
                )
                VALUES (?, ?, '超级管理员', '', ?, 'admin', 'active', ?, ?, ?, ?)
                """,
                (
                    admin_id,
                    settings.admin_username.strip() or "admin",
                    hash_password(settings.admin_password or "admin123456"),
                    init_units,
                    init_units,
                    now,
                    now,
                ),
            )
        conn.commit()


# ==================== 系统配额配置 ====================

def _parse_quota_settings(raw: dict[str, str]) -> dict[str, Any]:
    merged = {**DEFAULT_QUOTA_SETTINGS, **raw}
    music_inst = float(merged["music_instrumental_per_unit"])
    music_vocal = float(merged["music_vocal_per_unit"])
    m3d_fast = float(merged["model3d_fast_per_unit"])
    m3d_pro = float(merged["model3d_pro_per_unit"])
    return {
        "music_instrumental_per_unit": music_inst,
        "music_vocal_per_unit": music_vocal,
        "model3d_fast_per_unit": m3d_fast,
        "model3d_pro_per_unit": m3d_pro,
        "register_bonus_3d_units": float(merged["register_bonus_3d_units"]),
        "register_bonus_music_units": float(merged["register_bonus_music_units"]),
        "allow_public_register": str(merged["allow_public_register"]).lower() == "true",
        "unit_costs": {
            "music_instrumental": micro_to_units(calc_cost_micro(music_inst)),
            "music_vocal": micro_to_units(calc_cost_micro(music_vocal)),
            "model3d_fast": micro_to_units(calc_cost_micro(m3d_fast)),
            "model3d_pro": micro_to_units(calc_cost_micro(m3d_pro)),
        },
    }


def get_quota_settings(conn: Optional[sqlite3.Connection] = None) -> dict[str, Any]:
    if conn is not None:
        rows = conn.execute("SELECT key, value FROM system_settings").fetchall()
        return _parse_quota_settings({r["key"]: r["value"] for r in rows})
    with _get_conn() as c:
        rows = c.execute("SELECT key, value FROM system_settings").fetchall()
    return _parse_quota_settings({r["key"]: r["value"] for r in rows})


def update_quota_settings(updates: dict[str, Any]) -> dict[str, Any]:
    now = _now_iso()
    with _get_conn() as conn:
        for key, val in updates.items():
            if key not in DEFAULT_QUOTA_SETTINGS:
                continue
            str_val = "true" if val is True else ("false" if val is False else str(val))
            conn.execute(
                """
                INSERT INTO system_settings (key, value, updated_at)
                VALUES (?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (key, str_val, now),
            )
        conn.commit()
    return get_quota_settings()


# ==================== 用户管理 ====================

def format_user_with_quota(
    row: sqlite3.Row | dict[str, Any],
    quota_settings: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    qs = quota_settings or get_quota_settings()
    m3d_micro = int(row["model3d_units_micro"])
    mus_micro = int(row["music_units_micro"])
    return {
        "id": row["id"],
        "username": row["username"],
        "nickname": row["nickname"] or row["username"],
        "phone": row["phone"] or "",
        "role": row["role"],
        "status": row["status"],
        "external_platform_uid": row["external_platform_uid"],
        "model3d_units": micro_to_units(m3d_micro),
        "music_units": micro_to_units(mus_micro),
        "remaining": {
            "model3d_fast": calc_remaining_count(m3d_micro, qs["model3d_fast_per_unit"]),
            "model3d_pro": calc_remaining_count(m3d_micro, qs["model3d_pro_per_unit"]),
            "music_instrumental": calc_remaining_count(mus_micro, qs["music_instrumental_per_unit"]),
            "music_vocal": calc_remaining_count(mus_micro, qs["music_vocal_per_unit"]),
        },
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "last_login_at": row["last_login_at"],
    }


def get_user_by_id(user_id: str) -> Optional[dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


def get_user_by_username(username: str) -> Optional[dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM users WHERE username = ?", (username,)).fetchone()
    return dict(row) if row else None


def get_user_by_external_uid(ext_uid: str) -> Optional[dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE external_platform_uid = ?", (ext_uid,)
        ).fetchone()
    return dict(row) if row else None


def create_user(
    *,
    username: str,
    password: str,
    nickname: str = "",
    phone: str = "",
    role: str = "user",
    external_platform_uid: Optional[str] = None,
    initial_3d_units: float = 0.0,
    initial_music_units: float = 0.0,
    bonus_action: str = "register_bonus",
    bonus_remark: str = "新用户注册赠送",
    operator_id: Optional[str] = None,
) -> dict[str, Any]:
    now = _now_iso()
    user_id = f"usr_{uuid.uuid4().hex[:10]}"
    m3d_micro = max(0, units_to_micro(initial_3d_units))
    mus_micro = max(0, units_to_micro(initial_music_units))
    pw_hash = hash_password(password)

    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        conn.execute(
            """
            INSERT INTO users (
                id, username, nickname, phone, password_hash, role, status,
                external_platform_uid, model3d_units_micro, music_units_micro,
                created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                username,
                nickname or username,
                phone,
                pw_hash,
                role,
                external_platform_uid,
                m3d_micro,
                mus_micro,
                now,
                now,
            ),
        )
        if m3d_micro > 0:
            conn.execute(
                """
                INSERT INTO quota_ledger (
                    id, user_id, app_type, action, sub_type, delta_micro,
                    balance_after_micro, task_id, ref_no, remark, operator_id, created_at
                )
                VALUES (?, ?, '3d', ?, '', ?, ?, NULL, NULL, ?, ?, ?)
                """,
                (f"ldg_{uuid.uuid4().hex[:12]}", user_id, bonus_action, m3d_micro, m3d_micro, bonus_remark, operator_id, now),
            )
        if mus_micro > 0:
            conn.execute(
                """
                INSERT INTO quota_ledger (
                    id, user_id, app_type, action, sub_type, delta_micro,
                    balance_after_micro, task_id, ref_no, remark, operator_id, created_at
                )
                VALUES (?, ?, 'music', ?, '', ?, ?, NULL, NULL, ?, ?, ?)
                """,
                (f"ldg_{uuid.uuid4().hex[:12]}", user_id, bonus_action, mus_micro, mus_micro, bonus_remark, operator_id, now),
            )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    return get_user_by_id(user_id)  # type: ignore[return-value]


def find_or_create_platform_user(
    external_uid: str,
    username: Optional[str] = None,
    nickname: Optional[str] = None,
) -> dict[str, Any]:
    existing = get_user_by_external_uid(external_uid)
    if existing:
        return existing

    qs = get_quota_settings()
    base_name = (username or f"suanli_{external_uid}").strip()[:32]
    candidate = base_name
    suffix = 1
    while get_user_by_username(candidate) is not None:
        candidate = f"{base_name[:26]}_{suffix}"
        suffix += 1

    return create_user(
        username=candidate,
        password=secrets.token_urlsafe(18),
        nickname=(nickname or base_name).strip(),
        external_platform_uid=external_uid,
        initial_3d_units=qs["register_bonus_3d_units"],
        initial_music_units=qs["register_bonus_music_units"],
        bonus_action="register_bonus",
        bonus_remark="平台首次同步赠送体验份数",
    )


def update_user_last_login(user_id: str) -> None:
    now = _now_iso()
    with _get_conn() as conn:
        conn.execute(
            "UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?",
            (now, now, user_id),
        )
        conn.commit()


def update_user_fields(
    user_id: str,
    *,
    nickname: Optional[str] = None,
    phone: Optional[str] = None,
    status: Optional[str] = None,
    role: Optional[str] = None,
    new_password: Optional[str] = None,
) -> Optional[dict[str, Any]]:
    fields: list[str] = ["updated_at = ?"]
    values: list[Any] = [_now_iso()]

    if nickname is not None:
        fields.append("nickname = ?")
        values.append(nickname.strip())
    if phone is not None:
        fields.append("phone = ?")
        values.append(phone.strip())
    if status is not None:
        fields.append("status = ?")
        values.append(status)
    if role is not None:
        fields.append("role = ?")
        values.append(role)
    if new_password is not None:
        fields.append("password_hash = ?")
        values.append(hash_password(new_password))
        fields.append("token_version = token_version + 1")

    values.append(user_id)
    with _get_conn() as conn:
        conn.execute(f"UPDATE users SET {', '.join(fields)} WHERE id = ?", values)
        conn.commit()
    return get_user_by_id(user_id)


def list_users(q: Optional[str] = None, limit: int = 50, offset: int = 0) -> dict[str, Any]:
    qs = get_quota_settings()
    where = ""
    params: list[Any] = []
    if q and q.strip():
        like = f"%{q.strip()}%"
        where = "WHERE u.username LIKE ? OR u.nickname LIKE ? OR u.phone LIKE ?"
        params.extend([like, like, like])

    with _get_conn() as conn:
        total = conn.execute(f"SELECT COUNT(*) AS cnt FROM users u {where}", params).fetchone()["cnt"]
        rows = conn.execute(
            f"""
            SELECT u.*,
                (SELECT COUNT(*) FROM tasks t WHERE t.user_id = u.id AND t.deleted = 0) AS task_count
            FROM users u
            {where}
            ORDER BY u.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

    items = []
    for r in rows:
        item = format_user_with_quota(r, qs)
        item["task_count"] = r["task_count"]
        items.append(item)
    return {"total": total, "items": items}


# ==================== 份数扣减、退还、充值与流水 ====================

def _wallet_column(app_type: str) -> str:
    if app_type == "3d":
        return "model3d_units_micro"
    if app_type == "music":
        return "music_units_micro"
    raise ValueError(f"不支持的应用类型: {app_type}")


def _per_unit_for_sub_type(qs: dict[str, Any], app_type: str, sub_type: str) -> float:
    if app_type == "3d":
        return qs["model3d_pro_per_unit"] if sub_type == "pro" else qs["model3d_fast_per_unit"]
    if app_type == "music":
        return qs["music_instrumental_per_unit"] if sub_type == "instrumental" else qs["music_vocal_per_unit"]
    raise ValueError(f"不支持的应用类型: {app_type}")


def consume_quota_for_task(
    user_id: str,
    app_type: str,
    sub_type: str,
    task_id: str,
    remark: str,
) -> tuple[int, int]:
    """原子扣减指定应用份数余额，并记录用量流水。余额不足抛出 ValueError('INSUFFICIENT_QUOTA:...')。"""
    col = _wallet_column(app_type)
    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        qs = get_quota_settings(conn)
        per_unit = _per_unit_for_sub_type(qs, app_type, sub_type)
        cost_micro = calc_cost_micro(per_unit)

        user_row = conn.execute(
            f"SELECT status, {col} AS balance FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        if not user_row:
            raise ValueError("USER_NOT_FOUND:用户不存在")
        if user_row["status"] != "active":
            raise ValueError("USER_DISABLED:账户已被禁用，请联系管理员")

        cur = conn.execute(
            f"""
            UPDATE users
            SET {col} = {col} - ?, updated_at = ?
            WHERE id = ? AND status = 'active' AND {col} >= ?
            """,
            (cost_micro, now, user_id, cost_micro),
        )
        if cur.rowcount != 1:
            need_units = micro_to_units(cost_micro)
            have_units = micro_to_units(int(user_row["balance"]))
            app_label = "3D 模型" if app_type == "3d" else "AI 音乐"
            raise ValueError(
                f"INSUFFICIENT_QUOTA:{app_label}剩余 {have_units:.2f} 份，本次生成需消耗 {need_units:.2f} 份，请先兑换或联系管理员充值"
            )

        new_balance = conn.execute(f"SELECT {col} AS balance FROM users WHERE id = ?", (user_id,)).fetchone()["balance"]
        conn.execute(
            """
            INSERT INTO quota_ledger (
                id, user_id, app_type, action, sub_type, delta_micro,
                balance_after_micro, task_id, ref_no, remark, operator_id, created_at
            )
            VALUES (?, ?, ?, 'consume', ?, ?, ?, ?, NULL, ?, ?, ?)
            """,
            (
                f"ldg_{uuid.uuid4().hex[:12]}",
                user_id,
                app_type,
                sub_type,
                -cost_micro,
                new_balance,
                task_id,
                remark,
                user_id,
                now,
            ),
        )
        conn.execute("COMMIT")
        return cost_micro, int(new_balance)
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def refund_task_quota(task_id: str, reason: str = "任务生成失败自动退还") -> bool:
    """幂等退还失败任务已扣除的份数。"""
    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        task_row = conn.execute(
            "SELECT id, user_id, type, sub_type, cost_micro, refunded FROM tasks WHERE id = ?",
            (task_id,),
        ).fetchone()
        if (
            not task_row
            or not task_row["user_id"]
            or int(task_row["cost_micro"]) <= 0
            or int(task_row["refunded"]) == 1
        ):
            conn.execute("ROLLBACK")
            return False

        cur = conn.execute(
            "UPDATE tasks SET refunded = 1, updated_at = ? WHERE id = ? AND refunded = 0",
            (now, task_id),
        )
        if cur.rowcount != 1:
            conn.execute("ROLLBACK")
            return False

        col = _wallet_column(task_row["type"])
        cost_micro = int(task_row["cost_micro"])
        user_id = task_row["user_id"]
        conn.execute(
            f"UPDATE users SET {col} = {col} + ?, updated_at = ? WHERE id = ?",
            (cost_micro, now, user_id),
        )
        new_balance = conn.execute(f"SELECT {col} AS balance FROM users WHERE id = ?", (user_id,)).fetchone()["balance"]
        conn.execute(
            """
            INSERT INTO quota_ledger (
                id, user_id, app_type, action, sub_type, delta_micro,
                balance_after_micro, task_id, ref_no, remark, operator_id, created_at
            )
            VALUES (?, ?, ?, 'refund', ?, ?, ?, ?, NULL, ?, NULL, ?)
            """,
            (
                f"ldg_{uuid.uuid4().hex[:12]}",
                user_id,
                task_row["type"],
                task_row["sub_type"] or "",
                cost_micro,
                new_balance,
                task_id,
                reason,
                now,
            ),
        )
        conn.execute("COMMIT")
        return True
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def adjust_user_units(
    *,
    user_id: str,
    app_type: str,
    delta_micro: int,
    action: str,
    remark: str,
    operator_id: Optional[str] = None,
    ref_no: Optional[str] = None,
) -> dict[str, Any]:
    """人工调账或平台购买发份（支持 ref_no 幂等去重）。"""
    col = _wallet_column(app_type)
    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        if ref_no:
            dup = conn.execute("SELECT id FROM quota_ledger WHERE ref_no = ?", (ref_no,)).fetchone()
            if dup:
                user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
                qs = get_quota_settings(conn)
                conn.execute("ROLLBACK")
                return {
                    "already_processed": True,
                    "user": format_user_with_quota(user_row, qs) if user_row else None,
                }

        user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not user_row:
            raise ValueError("USER_NOT_FOUND:用户不存在")

        new_balance = int(user_row[col]) + delta_micro
        if new_balance < 0:
            raise ValueError("BALANCE_NEGATIVE:扣减后余额不能小于 0")

        conn.execute(
            f"UPDATE users SET {col} = ?, updated_at = ? WHERE id = ?",
            (new_balance, now, user_id),
        )
        conn.execute(
            """
            INSERT INTO quota_ledger (
                id, user_id, app_type, action, sub_type, delta_micro,
                balance_after_micro, task_id, ref_no, remark, operator_id, created_at
            )
            VALUES (?, ?, ?, ?, '', ?, ?, NULL, ?, ?, ?, ?)
            """,
            (
                f"ldg_{uuid.uuid4().hex[:12]}",
                user_id,
                app_type,
                action,
                delta_micro,
                new_balance,
                ref_no,
                remark,
                operator_id,
                now,
            ),
        )
        updated_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        qs = get_quota_settings(conn)
        conn.execute("COMMIT")
        return {"already_processed": False, "user": format_user_with_quota(updated_row, qs)}
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def list_ledger(
    user_id: Optional[str] = None,
    app_type: Optional[str] = None,
    action: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    clauses: list[str] = []
    params: list[Any] = []
    if user_id:
        clauses.append("l.user_id = ?")
        params.append(user_id)
    if app_type:
        clauses.append("l.app_type = ?")
        params.append(app_type)
    if action:
        clauses.append("l.action = ?")
        params.append(action)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with _get_conn() as conn:
        total = conn.execute(f"SELECT COUNT(*) AS cnt FROM quota_ledger l {where}", params).fetchone()["cnt"]
        rows = conn.execute(
            f"""
            SELECT l.*, u.username, u.nickname
            FROM quota_ledger l
            LEFT JOIN users u ON l.user_id = u.id
            {where}
            ORDER BY l.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

    items = []
    for r in rows:
        items.append(
            {
                "id": r["id"],
                "user_id": r["user_id"],
                "username": r["username"],
                "nickname": r["nickname"],
                "app_type": r["app_type"],
                "action": r["action"],
                "sub_type": r["sub_type"],
                "delta_units": micro_to_units(int(r["delta_micro"])),
                "balance_after_units": micro_to_units(int(r["balance_after_micro"])),
                "task_id": r["task_id"],
                "ref_no": r["ref_no"],
                "remark": r["remark"],
                "created_at": r["created_at"],
            }
        )
    return {"total": total, "items": items}


# ==================== 兑换码（卡密） ====================

def _gen_redeem_code(app_type: str) -> str:
    prefix = "3D" if app_type == "3d" else "MU"
    p1 = "".join(secrets.choice(REDEEM_ALPHABET) for _ in range(4))
    p2 = "".join(secrets.choice(REDEEM_ALPHABET) for _ in range(4))
    return f"{prefix}-{p1}-{p2}"


def create_redeem_codes(
    *,
    app_type: str,
    units: float,
    count: int,
    batch_note: str = "",
    created_by: Optional[str] = None,
    valid_days: int = 365,
) -> list[dict[str, Any]]:
    _wallet_column(app_type)
    units_micro = units_to_micro(units)
    if units_micro <= 0:
        raise ValueError("兑换码面额必须大于 0")
    now_dt = datetime.now(timezone.utc)
    now = now_dt.isoformat()
    expires_at = (now_dt + timedelta(days=max(1, valid_days))).isoformat()
    created: list[dict[str, Any]] = []

    with _get_conn() as conn:
        for _ in range(count):
            for _attempt in range(10):
                code = _gen_redeem_code(app_type)
                exists = conn.execute("SELECT 1 FROM redeem_codes WHERE code = ?", (code,)).fetchone()
                if not exists:
                    break
            else:
                raise RuntimeError("生成唯一兑换码失败，请重试")

            conn.execute(
                """
                INSERT INTO redeem_codes (code, app_type, units_micro, status, batch_note, created_by, created_at, expires_at)
                VALUES (?, ?, ?, 'unused', ?, ?, ?, ?)
                """,
                (code, app_type, units_micro, batch_note.strip(), created_by, now, expires_at),
            )
            created.append(
                {
                    "code": code,
                    "app_type": app_type,
                    "units": micro_to_units(units_micro),
                    "status": "unused",
                    "batch_note": batch_note.strip(),
                    "created_at": now,
                    "expires_at": expires_at,
                    "task_id": None,
                }
            )
        conn.commit()
    return created


def _is_code_expired(row: sqlite3.Row) -> bool:
    expires_raw = row["expires_at"] if "expires_at" in row.keys() else None
    if expires_raw:
        try:
            return datetime.now(timezone.utc) > datetime.fromisoformat(str(expires_raw))
        except ValueError:
            pass
    created_raw = row["created_at"]
    if created_raw:
        try:
            return datetime.now(timezone.utc) > datetime.fromisoformat(str(created_raw)) + timedelta(days=365)
        except ValueError:
            pass
    return False


def _sanitize_task_result(task: Optional[dict[str, Any]]) -> Optional[dict[str, Any]]:
    if not task:
        return None
    result = task.get("result")
    if isinstance(result, dict) and "provider" in result:
        cleaned_result = {k: v for k, v in result.items() if k != "provider"}
        task = {**task, "result": cleaned_result}
    inp = task.get("input")
    if isinstance(inp, dict) and "provider" in inp:
        cleaned_inp = {k: v for k, v in inp.items() if k != "provider"}
        task = {**task, "input": cleaned_inp}
    return task


def get_music_pass(raw_code: str) -> Optional[dict[str, Any]]:
    """查询音乐单曲兑换码状态及关联作品（只校验不核销）。"""
    code = raw_code.strip().upper()
    if not code:
        return None
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM redeem_codes WHERE code = ? AND app_type = 'music'",
            (code,),
        ).fetchone()
    if not row:
        return None

    expired = _is_code_expired(row) if row["status"] == "unused" else False
    task_id = row["task_id"] if "task_id" in row.keys() else None
    task = _sanitize_task_result(get_task(task_id)) if task_id else None
    expires_at = row["expires_at"] if "expires_at" in row.keys() else None
    if not expires_at and row["created_at"]:
        try:
            expires_at = (datetime.fromisoformat(str(row["created_at"])) + timedelta(days=365)).isoformat()
        except ValueError:
            expires_at = None

    return {
        "code": row["code"],
        "status": "expired" if expired else row["status"],
        "expired": expired,
        "batch_note": row["batch_note"],
        "created_at": row["created_at"],
        "expires_at": expires_at,
        "used_at": row["used_at"],
        "task_id": task_id,
        "task": task,
    }


def acquire_music_pass(raw_code: str, task_id: str) -> dict[str, Any]:
    """原子锁定单曲兑换码为 in_use 并绑定 task_id，防止并发重复生成。"""
    code = raw_code.strip().upper()
    if not code:
        raise ValueError("CODE_INVALID:请输入有效的兑换码")

    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT * FROM redeem_codes WHERE code = ?", (code,)).fetchone()
        if not row:
            raise ValueError("CODE_NOT_FOUND:兑换码不存在，请核对后重试")
        if row["app_type"] != "music":
            raise ValueError("CODE_WRONG_APP:该兑换码不适用于 AI 音乐应用")
        if row["status"] == "revoked":
            raise ValueError("CODE_REVOKED:该兑换码已作废")
        if row["status"] == "in_use":
            raise ValueError("CODE_IN_USE:该兑换码正在生成音乐中，请等待当前任务完成")
        if row["status"] != "unused":
            raise ValueError("CODE_USED:该兑换码已核销使用，每个兑换码仅支持生成 1 首歌曲")
        if _is_code_expired(row):
            raise ValueError("CODE_EXPIRED:该兑换码已超过 12 个月有效期")

        cur = conn.execute(
            """
            UPDATE redeem_codes
            SET status = 'in_use', task_id = ?, used_at = ?
            WHERE code = ? AND status = 'unused'
            """,
            (task_id, now, code),
        )
        if cur.rowcount != 1:
            raise ValueError("CODE_USED:该兑换码已被占用，请刷新页面查看状态")
        conn.execute("COMMIT")
        return {"code": code, "task_id": task_id}
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def complete_music_pass(raw_code: str, task_id: str) -> None:
    """音乐生成成功后正式核销兑换码。"""
    code = raw_code.strip().upper()
    now = _now_iso()
    with _get_conn() as conn:
        conn.execute(
            """
            UPDATE redeem_codes
            SET status = 'used', used_by = 'pass', used_at = ?
            WHERE code = ? AND task_id = ? AND status = 'in_use'
            """,
            (now, code, task_id),
        )
        conn.commit()


def release_music_pass(raw_code: str, task_id: str) -> None:
    """音乐生成失败或触发后置审核拦截时自动释放兑换码，允许用户重新发起生成。"""
    code = raw_code.strip().upper()
    with _get_conn() as conn:
        conn.execute(
            """
            UPDATE redeem_codes
            SET status = 'unused', task_id = NULL, used_at = NULL
            WHERE code = ? AND task_id = ? AND status = 'in_use'
            """,
            (code, task_id),
        )
        conn.commit()


def _parse_iso_utc(raw_ts: Optional[str]) -> Optional[datetime]:
    if not raw_ts:
        return None
    try:
        dt = datetime.fromisoformat(str(raw_ts))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt
    except ValueError:
        return None


def recover_stale_music_passes(max_age_minutes: Optional[int] = None) -> dict[str, int]:
    """
    恢复卡在 in_use 中间态的音乐兑换码：
    - max_age_minutes is None：用于服务启动时清理上次进程异常退出留下的孤立 in_use 状态；
    - max_age_minutes 不为空：用于运行期看门狗清理超时未更新的卡死任务。
    若关联任务已实际成功（succeeded），则补齐兑换码为 used，避免重复发放；
    否则将未结束的任务标为 failed，并把兑换码退回 unused。
    """
    now = _now_iso()
    cutoff = (
        datetime.now(timezone.utc) - timedelta(minutes=max_age_minutes)
        if max_age_minutes is not None
        else None
    )
    released_unused = 0
    reconciled_used = 0

    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        in_use_rows = conn.execute(
            "SELECT * FROM redeem_codes WHERE app_type = 'music' AND status = 'in_use'"
        ).fetchall()

        for row in in_use_rows:
            code = row["code"]
            task_id = row["task_id"] if "task_id" in row.keys() else None
            task_row = (
                conn.execute(
                    "SELECT id, status, updated_at FROM tasks WHERE id = ?",
                    (task_id,),
                ).fetchone()
                if task_id
                else None
            )

            if task_row and task_row["status"] == "succeeded":
                conn.execute(
                    """
                    UPDATE redeem_codes
                    SET status = 'used', used_by = 'pass', used_at = COALESCE(used_at, ?)
                    WHERE code = ? AND status = 'in_use'
                    """,
                    (now, code),
                )
                reconciled_used += 1
                continue

            if cutoff is not None:
                ref_ts = _parse_iso_utc(task_row["updated_at"] if task_row else None) or _parse_iso_utc(
                    row["used_at"]
                )
                if ref_ts is not None and ref_ts > cutoff:
                    continue

            err_msg = (
                "服务重启导致生成中断，已自动退回兑换码，请重新发起创作"
                if max_age_minutes is None
                else f"生成任务超过 {max_age_minutes} 分钟未响应，已自动退回兑换码，请重试"
            )
            if task_row and task_row["status"] not in ("succeeded", "failed"):
                conn.execute(
                    """
                    UPDATE tasks
                    SET status = 'failed', stage_label = '生成中断（已退回兑换码）', error = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (err_msg, now, task_id),
                )

            cur = conn.execute(
                """
                UPDATE redeem_codes
                SET status = 'unused', task_id = NULL, used_at = NULL
                WHERE code = ? AND status = 'in_use'
                """,
                (code,),
            )
            if cur.rowcount == 1:
                released_unused += 1

        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()

    return {"released_unused": released_unused, "reconciled_used": reconciled_used}


def force_release_music_pass(raw_code: str) -> bool:
    """管理员手动将卡在 in_use 状态的音乐兑换码释放回 unused。"""
    code = raw_code.strip().upper()
    if not code:
        return False

    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            "SELECT * FROM redeem_codes WHERE code = ? AND app_type = 'music' AND status = 'in_use'",
            (code,),
        ).fetchone()
        if not row:
            conn.execute("ROLLBACK")
            return False

        task_id = row["task_id"] if "task_id" in row.keys() else None
        if task_id:
            conn.execute(
                """
                UPDATE tasks
                SET status = 'failed', stage_label = '管理员释放（已退回兑换码）',
                    error = '管理员手动释放卡滞任务，兑换码已退回', updated_at = ?
                WHERE id = ? AND status NOT IN ('succeeded', 'failed')
                """,
                (now, task_id),
            )

        cur = conn.execute(
            """
            UPDATE redeem_codes
            SET status = 'unused', task_id = NULL, used_at = NULL
            WHERE code = ? AND status = 'in_use'
            """,
            (code,),
        )
        conn.execute("COMMIT")
        return cur.rowcount == 1
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def redeem_code_for_user(
    user_id: str,
    raw_code: str,
    expected_app_type: Optional[str] = None,
) -> dict[str, Any]:
    code = raw_code.strip().upper()
    if not code:
        raise ValueError("CODE_INVALID:请输入兑换码")

    now = _now_iso()
    conn = _get_conn(manual_tx=True)
    try:
        conn.execute("BEGIN IMMEDIATE")
        code_row = conn.execute("SELECT * FROM redeem_codes WHERE code = ?", (code,)).fetchone()
        if not code_row:
            raise ValueError("CODE_NOT_FOUND:兑换码不存在，请核对后重试")
        if code_row["status"] != "unused":
            raise ValueError("CODE_USED:该兑换码已被使用或已作废")
        if expected_app_type and code_row["app_type"] != expected_app_type:
            target_name = "3D 模型工坊" if code_row["app_type"] == "3d" else "AI 音乐工坊"
            raise ValueError(f"CODE_WRONG_APP:该兑换码仅适用于【{target_name}】，请前往对应应用兑换")

        user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if not user_row or user_row["status"] != "active":
            raise ValueError("USER_INVALID:当前账户状态异常")

        cur = conn.execute(
            """
            UPDATE redeem_codes
            SET status = 'used', used_by = ?, used_at = ?
            WHERE code = ? AND status = 'unused'
            """,
            (user_id, now, code),
        )
        if cur.rowcount != 1:
            raise ValueError("CODE_USED:该兑换码已被使用")

        app_type = code_row["app_type"]
        col = _wallet_column(app_type)
        units_micro = int(code_row["units_micro"])
        conn.execute(
            f"UPDATE users SET {col} = {col} + ?, updated_at = ? WHERE id = ?",
            (units_micro, now, user_id),
        )
        new_balance = conn.execute(f"SELECT {col} AS balance FROM users WHERE id = ?", (user_id,)).fetchone()["balance"]

        app_label = "3D 模型" if app_type == "3d" else "AI 音乐"
        units_val = micro_to_units(units_micro)
        conn.execute(
            """
            INSERT INTO quota_ledger (
                id, user_id, app_type, action, sub_type, delta_micro,
                balance_after_micro, task_id, ref_no, remark, operator_id, created_at
            )
            VALUES (?, ?, ?, 'redeem', '', ?, ?, NULL, ?, ?, ?, ?)
            """,
            (
                f"ldg_{uuid.uuid4().hex[:12]}",
                user_id,
                app_type,
                units_micro,
                new_balance,
                f"redeem:{code}",
                f"兑换码充值 {app_label} {units_val} 份 ({code})",
                user_id,
                now,
            ),
        )
        updated_user = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        qs = get_quota_settings(conn)
        conn.execute("COMMIT")
        return {
            "code": code,
            "app_type": app_type,
            "units": units_val,
            "user": format_user_with_quota(updated_user, qs),
            "quota_rules": qs,
        }
    except Exception:
        conn.execute("ROLLBACK")
        raise
    finally:
        conn.close()


def list_redeem_codes(
    app_type: Optional[str] = None,
    status: Optional[str] = None,
    limit: int = 100,
) -> list[dict[str, Any]]:
    clauses: list[str] = []
    params: list[Any] = []
    if app_type:
        clauses.append("r.app_type = ?")
        params.append(app_type)
    if status:
        clauses.append("r.status = ?")
        params.append(status)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with _get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT r.*, u.username AS used_by_username
            FROM redeem_codes r
            LEFT JOIN users u ON r.used_by = u.id
            {where}
            ORDER BY r.created_at DESC
            LIMIT ?
            """,
            [*params, limit],
        ).fetchall()

    return [
        {
            "code": r["code"],
            "app_type": r["app_type"],
            "units": micro_to_units(int(r["units_micro"])),
            "status": r["status"],
            "used_by": r["used_by"],
            "used_by_username": r["used_by_username"],
            "used_at": r["used_at"],
            "batch_note": r["batch_note"],
            "created_at": r["created_at"],
            "task_id": r["task_id"] if "task_id" in r.keys() else None,
            "expires_at": r["expires_at"] if "expires_at" in r.keys() else None,
        }
        for r in rows
    ]


def revoke_redeem_code(code: str) -> bool:
    with _get_conn() as conn:
        cur = conn.execute(
            "UPDATE redeem_codes SET status = 'revoked' WHERE code = ? AND status = 'unused'",
            (code.strip().upper(),),
        )
        conn.commit()
    return cur.rowcount == 1


def export_redeem_codes_ledger(
    app_type: Optional[str] = None,
    status: Optional[str] = None,
    batch_note: Optional[str] = None,
) -> list[dict[str, Any]]:
    """全量导出兑换码状态台账（无条数上限，附带关联作品及过期状态）。"""
    clauses: list[str] = []
    params: list[Any] = []
    if app_type:
        clauses.append("r.app_type = ?")
        params.append(app_type)
    if status and status != "expired":
        clauses.append("r.status = ?")
        params.append(status)
    elif status == "expired":
        clauses.append("r.status = 'unused'")
    if batch_note and batch_note.strip():
        clauses.append("r.batch_note LIKE ?")
        params.append(f"%{batch_note.strip()}%")
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with _get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT r.*, u.username AS used_by_username,
                   t.status AS task_status, t.input_json AS task_input_json,
                   t.result_json AS task_result_json, t.assets_purged AS task_assets_purged
            FROM redeem_codes r
            LEFT JOIN users u ON r.used_by = u.id
            LEFT JOIN tasks t ON r.task_id = t.id
            {where}
            ORDER BY r.created_at DESC
            """,
            params,
        ).fetchall()

    items: list[dict[str, Any]] = []
    for r in rows:
        keys = set(r.keys())
        expired = _is_code_expired(r) if r["status"] == "unused" else False
        effective_status = "expired" if expired else r["status"]
        if status and effective_status != status:
            continue

        expires_at = r["expires_at"] if "expires_at" in keys else None
        if not expires_at and r["created_at"]:
            try:
                expires_at = (
                    datetime.fromisoformat(str(r["created_at"])) + timedelta(days=365)
                ).isoformat()
            except ValueError:
                expires_at = None

        task_title = ""
        preview_url = ""
        if "task_result_json" in keys and r["task_result_json"]:
            try:
                res_obj = json.loads(r["task_result_json"])
                if isinstance(res_obj, dict):
                    task_title = str(res_obj.get("title") or "")
                    preview_url = str(res_obj.get("preview_url") or "")
            except Exception:
                pass
        if not task_title and "task_input_json" in keys and r["task_input_json"]:
            try:
                inp_obj = json.loads(r["task_input_json"])
                if isinstance(inp_obj, dict):
                    task_title = str(inp_obj.get("title") or inp_obj.get("prompt") or "")[:40]
            except Exception:
                pass

        items.append(
            {
                "code": r["code"],
                "app_type": r["app_type"],
                "units": micro_to_units(int(r["units_micro"])),
                "status": effective_status,
                "batch_note": r["batch_note"],
                "created_at": r["created_at"],
                "expires_at": expires_at,
                "used_at": r["used_at"],
                "used_by": r["used_by"],
                "used_by_username": r["used_by_username"],
                "task_id": r["task_id"] if "task_id" in keys else None,
                "task_status": r["task_status"] if "task_status" in keys else None,
                "task_title": task_title,
                "preview_url": preview_url,
                "assets_purged": bool(r["task_assets_purged"]) if "task_assets_purged" in keys else False,
            }
        )
    return items


# ==================== 任务管理与数据清理 ====================

def create_task(
    task_id: str,
    task_type: str,
    input_payload: dict[str, Any],
    stage_label: str = "排队中",
    *,
    user_id: Optional[str] = None,
    sub_type: str = "",
    cost_micro: int = 0,
    redeem_code: Optional[str] = None,
) -> dict[str, Any]:
    now = _now_iso()
    with _get_conn() as conn:
        conn.execute(
            """
            INSERT INTO tasks (
                id, type, status, progress, stage_label, input_json, result_json,
                error, created_at, updated_at, user_id, sub_type, cost_micro, refunded, deleted,
                redeem_code, assets_purged
            )
            VALUES (?, ?, 'queued', 5, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, 0, 0, ?, 0)
            """,
            (
                task_id,
                task_type,
                stage_label,
                json.dumps(input_payload, ensure_ascii=False),
                now,
                now,
                user_id,
                sub_type,
                cost_micro,
                redeem_code,
            ),
        )
        conn.commit()
    return get_task(task_id)  # type: ignore[return-value]


def update_task(
    task_id: str,
    *,
    status: Optional[str] = None,
    progress: Optional[int] = None,
    stage_label: Optional[str] = None,
    result: Optional[dict[str, Any]] = None,
    error: Optional[str] = None,
) -> None:
    fields: list[str] = ["updated_at = ?"]
    values: list[Any] = [_now_iso()]

    if status is not None:
        fields.append("status = ?")
        values.append(status)
    if progress is not None:
        fields.append("progress = ?")
        values.append(progress)
    if stage_label is not None:
        fields.append("stage_label = ?")
        values.append(stage_label)
    if result is not None:
        fields.append("result_json = ?")
        values.append(json.dumps(result, ensure_ascii=False))
    if error is not None:
        fields.append("error = ?")
        values.append(error)

    values.append(task_id)
    with _get_conn() as conn:
        conn.execute(f"UPDATE tasks SET {', '.join(fields)} WHERE id = ?", values)
        conn.commit()


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    keys = set(row.keys())
    cost_micro = int(row["cost_micro"]) if "cost_micro" in keys and row["cost_micro"] is not None else 0
    return {
        "task_id": row["id"],
        "type": row["type"],
        "sub_type": row["sub_type"] if "sub_type" in keys else "",
        "status": row["status"],
        "progress": row["progress"],
        "stage_label": row["stage_label"],
        "input": json.loads(row["input_json"]) if row["input_json"] else {},
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "error": row["error"],
        "user_id": row["user_id"] if "user_id" in keys else None,
        "username": row["username"] if "username" in keys else None,
        "cost_units": micro_to_units(cost_micro),
        "refunded": bool(row["refunded"]) if "refunded" in keys else False,
        "redeem_code": row["redeem_code"] if "redeem_code" in keys else None,
        "assets_purged": bool(row["assets_purged"]) if "assets_purged" in keys else False,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def get_task(task_id: str) -> Optional[dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute(
            """
            SELECT t.*, u.username
            FROM tasks t
            LEFT JOIN users u ON t.user_id = u.id
            WHERE t.id = ? AND t.deleted = 0
            """,
            (task_id,),
        ).fetchone()
    return _row_to_dict(row) if row else None


def list_tasks(
    task_type: Optional[str] = None,
    limit: int = 20,
    *,
    user_id: Optional[str] = None,
    sub_type: Optional[str] = None,
    status: Optional[str] = None,
    q: Optional[str] = None,
    offset: int = 0,
) -> list[dict[str, Any]]:
    clauses: list[str] = ["t.deleted = 0"]
    params: list[Any] = []
    if task_type:
        clauses.append("t.type = ?")
        params.append(task_type)
    if user_id:
        clauses.append("t.user_id = ?")
        params.append(user_id)
    if sub_type:
        clauses.append("t.sub_type = ?")
        params.append(sub_type)
    if status:
        clauses.append("t.status = ?")
        params.append(status)
    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(t.id LIKE ? OR t.input_json LIKE ? OR u.username LIKE ?)")
        params.extend([like, like, like])

    where = f"WHERE {' AND '.join(clauses)}"
    with _get_conn() as conn:
        rows = conn.execute(
            f"""
            SELECT t.*, u.username
            FROM tasks t
            LEFT JOIN users u ON t.user_id = u.id
            {where}
            ORDER BY t.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def count_tasks(
    task_type: Optional[str] = None,
    *,
    user_id: Optional[str] = None,
    sub_type: Optional[str] = None,
    status: Optional[str] = None,
    q: Optional[str] = None,
) -> int:
    clauses: list[str] = ["t.deleted = 0"]
    params: list[Any] = []
    if task_type:
        clauses.append("t.type = ?")
        params.append(task_type)
    if user_id:
        clauses.append("t.user_id = ?")
        params.append(user_id)
    if sub_type:
        clauses.append("t.sub_type = ?")
        params.append(sub_type)
    if status:
        clauses.append("t.status = ?")
        params.append(status)
    if q and q.strip():
        like = f"%{q.strip()}%"
        clauses.append("(t.id LIKE ? OR t.input_json LIKE ? OR u.username LIKE ?)")
        params.extend([like, like, like])

    where = f"WHERE {' AND '.join(clauses)}"
    with _get_conn() as conn:
        row = conn.execute(
            f"SELECT COUNT(*) AS cnt FROM tasks t LEFT JOIN users u ON t.user_id = u.id {where}",
            params,
        ).fetchone()
    return int(row["cnt"])


def _dir_size(path: Path) -> int:
    if not path.exists():
        return 0
    return sum(p.stat().st_size for p in path.rglob("*") if p.is_file())


def _remove_task_files(task_id: str, storage_root: Path) -> int:
    freed = 0
    resolved_root = storage_root.resolve()
    for sub in ("uploads", "outputs"):
        sub_root = (resolved_root / sub).resolve()
        folder = (sub_root / task_id).resolve()
        if folder != sub_root and folder.is_relative_to(sub_root) and folder.exists():
            freed += _dir_size(folder)
            shutil.rmtree(folder, ignore_errors=True)
    return freed


def delete_task_and_files(task_id: str, storage_root: Path) -> tuple[bool, int]:
    with _get_conn() as conn:
        cur = conn.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        conn.commit()
    if cur.rowcount == 0:
        return False, 0
    freed = _remove_task_files(task_id, storage_root)
    return True, freed


def batch_cleanup_tasks(
    storage_root: Path,
    *,
    older_than_days: Optional[int] = None,
    status: Optional[str] = None,
) -> dict[str, Any]:
    clauses: list[str] = []
    params: list[Any] = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if older_than_days is not None and older_than_days >= 0:
        cutoff = (datetime.now(timezone.utc) - timedelta(days=older_than_days)).isoformat()
        clauses.append("created_at < ?")
        params.append(cutoff)

    if not clauses:
        raise ValueError("请至少指定清理状态或天数条件")

    where = f"WHERE {' AND '.join(clauses)}"
    with _get_conn() as conn:
        rows = conn.execute(f"SELECT id FROM tasks {where}", params).fetchall()
        task_ids = [r["id"] for r in rows]
        if task_ids:
            conn.execute(f"DELETE FROM tasks {where}", params)
            conn.commit()

    freed = 0
    for tid in task_ids:
        freed += _remove_task_files(tid, storage_root)
    return {"deleted_count": len(task_ids), "freed_bytes": freed}


def cleanup_expired_music_assets(storage_root: Path, retention_days: int = 180) -> dict[str, int]:
    """清理超过保留期（默认 6 个月 / 180 天）的音乐音频文件，同时保留任务与兑换码审计记录。"""
    if retention_days <= 0:
        return {"purged_tasks": 0, "freed_bytes": 0}
    cutoff = (datetime.now(timezone.utc) - timedelta(days=retention_days)).isoformat()
    with _get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id FROM tasks
            WHERE type = 'music' AND assets_purged = 0 AND created_at < ?
            """,
            (cutoff,),
        ).fetchall()
        task_ids = [r["id"] for r in rows]

    freed = 0
    resolved_root = storage_root.resolve()
    outputs_root = (resolved_root / "outputs").resolve()
    purged_ids: list[str] = []
    for tid in task_ids:
        folder = (outputs_root / tid).resolve()
        if folder != outputs_root and folder.is_relative_to(outputs_root) and folder.exists():
            freed += _dir_size(folder)
            shutil.rmtree(folder, ignore_errors=True)
        purged_ids.append(tid)

    if purged_ids:
        now = _now_iso()
        with _get_conn() as conn:
            conn.executemany(
                "UPDATE tasks SET assets_purged = 1, updated_at = ? WHERE id = ?",
                [(now, tid) for tid in purged_ids],
            )
            conn.commit()

    return {"purged_tasks": len(purged_ids), "freed_bytes": freed}


def get_admin_overview(storage_root: Path) -> dict[str, Any]:
    today_prefix = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    with _get_conn() as conn:
        total_users = conn.execute("SELECT COUNT(*) AS c FROM users").fetchone()["c"]
        active_users = conn.execute("SELECT COUNT(*) AS c FROM users WHERE status = 'active'").fetchone()["c"]
        task_rows = conn.execute(
            """
            SELECT type, sub_type, status, COUNT(*) AS cnt
            FROM tasks WHERE deleted = 0
            GROUP BY type, sub_type, status
            """
        ).fetchall()
        today_tasks = conn.execute(
            "SELECT COUNT(*) AS c FROM tasks WHERE deleted = 0 AND created_at LIKE ?",
            (f"{today_prefix}%",),
        ).fetchone()["c"]
        consumed_rows = conn.execute(
            """
            SELECT app_type,
                   COALESCE(SUM(CASE WHEN action = 'consume' THEN -delta_micro ELSE 0 END), 0) AS consumed_micro,
                   COALESCE(SUM(CASE WHEN action = 'refund' THEN delta_micro ELSE 0 END), 0) AS refunded_micro
            FROM quota_ledger
            GROUP BY app_type
            """
        ).fetchall()

    breakdown = {
        "model3d_total": 0,
        "model3d_fast": 0,
        "model3d_pro": 0,
        "music_total": 0,
        "music_instrumental": 0,
        "music_vocal": 0,
        "failed_total": 0,
    }
    total_tasks = 0
    for r in task_rows:
        cnt = int(r["cnt"])
        total_tasks += cnt
        if r["status"] == "failed":
            breakdown["failed_total"] += cnt
        if r["type"] == "3d":
            breakdown["model3d_total"] += cnt
            if r["sub_type"] == "pro":
                breakdown["model3d_pro"] += cnt
            else:
                breakdown["model3d_fast"] += cnt
        elif r["type"] == "music":
            breakdown["music_total"] += cnt
            if r["sub_type"] == "instrumental":
                breakdown["music_instrumental"] += cnt
            else:
                breakdown["music_vocal"] += cnt

    consumed_3d = 0.0
    consumed_music = 0.0
    for r in consumed_rows:
        net = max(0, int(r["consumed_micro"]) - int(r["refunded_micro"]))
        if r["app_type"] == "3d":
            consumed_3d = micro_to_units(net)
        elif r["app_type"] == "music":
            consumed_music = micro_to_units(net)

    storage_bytes = _dir_size(storage_root / "uploads") + _dir_size(storage_root / "outputs")
    return {
        "total_users": total_users,
        "active_users": active_users,
        "total_tasks": total_tasks,
        "today_tasks": today_tasks,
        "breakdown": breakdown,
        "net_consumed_units": {
            "3d": consumed_3d,
            "music": consumed_music,
        },
        "storage_bytes": storage_bytes,
    }


# ==================== 内容安全审核日志与自定义词库 ====================

CUSTOM_BLOCKED_WORDS_KEY = "moderation_custom_words"


def get_custom_blocked_words() -> list[str]:
    with _get_conn() as conn:
        row = conn.execute(
            "SELECT value FROM system_settings WHERE key = ?",
            (CUSTOM_BLOCKED_WORDS_KEY,),
        ).fetchone()
    if not row or not row["value"]:
        return []
    raw = str(row["value"])
    parts = [p.strip() for chunk in raw.replace("，", ",").splitlines() for p in chunk.split(",")]
    return [p for p in parts if p]


def update_custom_blocked_words(words: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for w in words:
        s = w.strip()
        if s and s.lower() not in seen:
            seen.add(s.lower())
            cleaned.append(s)
    now = _now_iso()
    with _get_conn() as conn:
        conn.execute(
            """
            INSERT INTO system_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (CUSTOM_BLOCKED_WORDS_KEY, "\n".join(cleaned), now),
        )
        conn.commit()
    return cleaned


def record_moderation_log(
    *,
    user_id: Optional[str],
    app_type: str,
    stage: str,
    provider: str,
    decision: str,
    category: str,
    reason: str,
    excerpt: str,
    task_id: Optional[str] = None,
) -> dict[str, Any]:
    """写入内容审核拦截日志；普通用户 24 小时内连续触发违规达阈值时自动停用账户。"""
    now = _now_iso()
    log_id = f"mod_{uuid.uuid4().hex[:12]}"
    auto_disabled = False

    with _get_conn() as conn:
        conn.execute(
            """
            INSERT INTO moderation_logs (
                id, user_id, app_type, stage, provider, decision,
                category, reason, excerpt, task_id, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                log_id,
                user_id,
                app_type,
                stage,
                provider,
                decision,
                category,
                reason[:200],
                excerpt[:300],
                task_id,
                now,
            ),
        )

        threshold = int(getattr(settings, "moderation_auto_ban_threshold", 5) or 0)
        if user_id and stage == "input" and threshold > 0:
            cutoff = (datetime.now(timezone.utc) - timedelta(hours=24)).isoformat()
            cnt = conn.execute(
                """
                SELECT COUNT(*) AS c FROM moderation_logs
                WHERE user_id = ? AND stage = 'input' AND created_at >= ?
                """,
                (user_id, cutoff),
            ).fetchone()["c"]
            if int(cnt) >= threshold:
                cur = conn.execute(
                    """
                    UPDATE users SET status = 'disabled', updated_at = ?
                    WHERE id = ? AND role != 'admin' AND status = 'active'
                    """,
                    (now, user_id),
                )
                auto_disabled = cur.rowcount == 1
        conn.commit()

    return {"id": log_id, "auto_disabled": auto_disabled}


def list_moderation_logs(
    *,
    user_id: Optional[str] = None,
    stage: Optional[str] = None,
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    clauses: list[str] = []
    params: list[Any] = []
    if user_id:
        clauses.append("m.user_id = ?")
        params.append(user_id)
    if stage:
        clauses.append("m.stage = ?")
        params.append(stage)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    with _get_conn() as conn:
        total = conn.execute(f"SELECT COUNT(*) AS cnt FROM moderation_logs m {where}", params).fetchone()["cnt"]
        rows = conn.execute(
            f"""
            SELECT m.*, u.username, u.nickname
            FROM moderation_logs m
            LEFT JOIN users u ON m.user_id = u.id
            {where}
            ORDER BY m.created_at DESC
            LIMIT ? OFFSET ?
            """,
            [*params, limit, offset],
        ).fetchall()

    return {
        "total": total,
        "items": [
            {
                "id": r["id"],
                "user_id": r["user_id"],
                "username": r["username"],
                "nickname": r["nickname"],
                "app_type": r["app_type"],
                "stage": r["stage"],
                "provider": r["provider"],
                "decision": r["decision"],
                "category": r["category"],
                "reason": r["reason"],
                "excerpt": r["excerpt"],
                "task_id": r["task_id"],
                "created_at": r["created_at"],
            }
            for r in rows
        ],
    }
