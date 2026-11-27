from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from app.core.database import get_task, list_tasks

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])


@router.get("")
def get_task_history(
    type: Optional[str] = Query(None, description="按类型过滤：3d 或 music"),
    limit: int = Query(20, ge=1, le=50),
):
    return {"items": list_tasks(task_type=type, limit=limit)}


@router.get("/{task_id}")
def get_task_status(task_id: str):
    task = get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    return task
