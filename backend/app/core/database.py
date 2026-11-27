import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Optional

DB_PATH = Path(__file__).resolve().parents[2] / "storage" / "tasks.db"


def _get_conn() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """初始化 SQLite 任务表"""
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
        conn.commit()


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def create_task(
    task_id: str,
    task_type: str,
    input_payload: dict[str, Any],
    stage_label: str = "排队中",
) -> dict[str, Any]:
    now = _now_iso()
    with _get_conn() as conn:
        conn.execute(
            """
            INSERT INTO tasks (id, type, status, progress, stage_label, input_json, result_json, error, created_at, updated_at)
            VALUES (?, ?, 'queued', 5, ?, ?, NULL, NULL, ?, ?)
            """,
            (
                task_id,
                task_type,
                stage_label,
                json.dumps(input_payload, ensure_ascii=False),
                now,
                now,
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
    return {
        "task_id": row["id"],
        "type": row["type"],
        "status": row["status"],
        "progress": row["progress"],
        "stage_label": row["stage_label"],
        "input": json.loads(row["input_json"]) if row["input_json"] else {},
        "result": json.loads(row["result_json"]) if row["result_json"] else None,
        "error": row["error"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def get_task(task_id: str) -> Optional[dict[str, Any]]:
    with _get_conn() as conn:
        row = conn.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone()
    return _row_to_dict(row) if row else None


def list_tasks(task_type: Optional[str] = None, limit: int = 20) -> list[dict[str, Any]]:
    with _get_conn() as conn:
        if task_type:
            rows = conn.execute(
                "SELECT * FROM tasks WHERE type = ? ORDER BY created_at DESC LIMIT ?",
                (task_type, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?",
                (limit,),
            ).fetchall()
    return [_row_to_dict(r) for r in rows]
