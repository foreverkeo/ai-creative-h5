from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query

from app.core.database import delete_task_and_files, get_task, list_tasks
from app.core.deps import get_current_user

router = APIRouter(prefix="/api/v1/tasks", tags=["tasks"])
STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()


@router.get("")
def get_task_history(
    type: Optional[str] = Query(None, description="按类型过滤：3d 或 music"),
    limit: int = Query(20, ge=1, le=50),
    current_user: dict = Depends(get_current_user),
):
    return {"items": list_tasks(task_type=type, user_id=current_user["id"], limit=limit)}


@router.get("/{task_id}")
def get_task_status(task_id: str, current_user: dict = Depends(get_current_user)):
    task = get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if current_user.get("role") != "admin" and task.get("user_id") != current_user["id"]:
        raise HTTPException(status_code=403, detail="无权查看该任务")
    return task


@router.delete("/{task_id}")
def delete_my_task(task_id: str, current_user: dict = Depends(get_current_user)):
    task = get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if current_user.get("role") != "admin" and task.get("user_id") != current_user["id"]:
        raise HTTPException(status_code=403, detail="无权删除该任务")
    deleted, freed_bytes = delete_task_and_files(task_id, STORAGE_ROOT)
    if not deleted:
        raise HTTPException(status_code=404, detail="任务不存在")
    return {"ok": True, "freed_bytes": freed_bytes}
