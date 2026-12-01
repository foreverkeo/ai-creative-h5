import shutil
import time
import uuid
from pathlib import Path
from typing import Dict, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile

from app.core.config import settings
from app.core.database import (
    consume_quota_for_task,
    create_task,
    micro_to_units,
    refund_task_quota,
    update_task,
)
from app.core.deps import get_current_user
from app.services.glb_compress import compress_glb_file
from app.services.mock_generators import generate_mock_glb
from app.services.providers.tencent_hunyuan3d import generate_with_tencent_hunyuan3d
from app.services.providers.tencent_tokenhub_3d import generate_with_tencent_tokenhub

router = APIRouter(prefix="/api/v1/3d", tags=["3d"])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()
MAX_FILE_BYTES = 5 * 1024 * 1024  # 5MB 单张限制


def _run_3d_pipeline(task_id: str, view_paths: Dict[str, Path], title: str, quality: str) -> None:
    """后台异步 3D 生成流水线：根据 .env 自动切换 mock / tencent_tokenhub / tencent_hunyuan3d"""
    try:
        output_rel = f"outputs/{task_id}/model.glb"
        output_path = STORAGE_ROOT / output_rel
        provider = settings.model3d_provider.lower()
        norm_quality = "pro" if quality == "pro" else "fast"

        if provider == "tencent_tokenhub":
            def on_progress(pct: int, label: str) -> None:
                status = "preprocessing" if pct < 30 else ("generating" if pct < 90 else "postprocessing")
                update_task(task_id, status=status, progress=pct, stage_label=label)

            generate_with_tencent_tokenhub(
                view_paths=view_paths,
                output_glb_path=output_path,
                quality=norm_quality,
                on_progress=on_progress,
            )
        elif provider == "tencent_hunyuan3d":
            def on_progress(pct: int, label: str) -> None:
                status = "preprocessing" if pct < 30 else ("generating" if pct < 90 else "postprocessing")
                update_task(task_id, status=status, progress=pct, stage_label=label)

            generate_with_tencent_hunyuan3d(
                view_paths=view_paths,
                output_glb_path=output_path,
                quality=norm_quality,
                on_progress=on_progress,
            )
        else:
            update_task(task_id, status="preprocessing", progress=20, stage_label="图像去背与视角坐标系对齐中...")
            time.sleep(1.2)

            update_task(task_id, status="generating", progress=55, stage_label="正在重建 3D 网格几何体...")
            time.sleep(1.8)

            update_task(task_id, status="postprocessing", progress=85, stage_label="正在烘焙 PBR 材质并导出 .glb...")
            generate_mock_glb(output_path, seed_text=f"{task_id}-{title}")
            time.sleep(0.8)

        # 自动压缩 .glb 内嵌贴图，显著降低 H5 下载与渲染耗时
        update_task(task_id, status="postprocessing", progress=95, stage_label="正在压缩优化 .glb 模型体积...")
        orig_bytes, final_bytes = compress_glb_file(
            output_path,
            max_texture_size=1536 if norm_quality == "pro" else 1024,
            jpeg_quality=86 if norm_quality == "pro" else 82,
        )

        views_used = list(view_paths.keys()) if norm_quality == "pro" else ["front"]
        mode_text = "高精模式" if norm_quality == "pro" else "极速模式"
        size_mb = final_bytes / (1024 * 1024)
        stage_done = f"3D 模型生成完成 ({mode_text} · {size_mb:.1f} MB)"

        update_task(
            task_id,
            status="succeeded",
            progress=100,
            stage_label=stage_done,
            result={
                "glb_url": f"/api/v1/files/{output_rel}",
                "views_used": views_used,
                "title": title,
                "provider": provider,
                "quality": norm_quality,
                "file_size_bytes": final_bytes,
                "original_size_bytes": orig_bytes,
            },
        )
    except Exception as exc:
        update_task(task_id, status="failed", stage_label="生成失败", error=str(exc))
        refund_task_quota(task_id, f"3D 生成失败自动退还: {str(exc)[:80]}")


@router.post("/tasks", status_code=202)
async def create_3d_task(
    background_tasks: BackgroundTasks,
    front: UploadFile = File(..., description="正面视图（必填，支持单图直接生 3D）"),
    left: Optional[UploadFile] = File(None, description="左侧面视图（可选，观察者视角左侧）"),
    back: Optional[UploadFile] = File(None, description="背面视图（可选）"),
    right: Optional[UploadFile] = File(None, description="右侧面视图（可选）"),
    title: str = Form("未命名 3D 作品"),
    quality: str = Form("fast", description="生成模式：fast(极速) | pro(高精多视图+PBR)"),
    current_user: dict = Depends(get_current_user),
):
    norm_quality = "pro" if quality.strip().lower() == "pro" else "fast"
    task_id = f"3d_{uuid.uuid4().hex[:10]}"
    upload_dir = STORAGE_ROOT / "uploads" / task_id
    upload_dir.mkdir(parents=True, exist_ok=True)

    uploads: list[tuple[str, UploadFile]] = [("front", front)]
    for view_key, file_obj in (("left", left), ("back", back), ("right", right)):
        if file_obj is not None:
            uploads.append((view_key, file_obj))

    saved_views: dict[str, str] = {}
    saved_paths: dict[str, Path] = {}
    try:
        for view_key, file_obj in uploads:
            content = await file_obj.read()
            if not content:
                raise HTTPException(status_code=400, detail=f"{view_key} 视图文件为空")
            if len(content) > MAX_FILE_BYTES:
                raise HTTPException(status_code=400, detail=f"{view_key} 视图超过 5MB 限制，请压缩后重试")

            ext = Path(file_obj.filename or f"{view_key}.png").suffix.lower() or ".png"
            if ext not in {".png", ".jpg", ".jpeg", ".webp"}:
                ext = ".png"
            rel_path = f"uploads/{task_id}/{view_key}{ext}"
            abs_path = STORAGE_ROOT / rel_path
            abs_path.write_bytes(content)
            saved_views[view_key] = f"/api/v1/files/{rel_path}"
            saved_paths[view_key] = abs_path

        clean_title = title.strip() or "未命名 3D 作品"
        mode_label = "高精模式" if norm_quality == "pro" else "极速模式"
        try:
            cost_micro, balance_after_micro = consume_quota_for_task(
                user_id=current_user["id"],
                app_type="3d",
                sub_type=norm_quality,
                task_id=task_id,
                remark=f"3D {mode_label}生成: {clean_title}",
            )
        except ValueError as exc:
            msg = str(exc)
            detail = msg.split(":", 1)[1] if ":" in msg else msg
            status_code = 402 if msg.startswith("INSUFFICIENT_QUOTA") else 403
            raise HTTPException(status_code=status_code, detail=detail) from exc
    except Exception:
        shutil.rmtree(upload_dir, ignore_errors=True)
        raise

    task = create_task(
        task_id=task_id,
        task_type="3d",
        input_payload={
            "title": clean_title,
            "views": saved_views,
            "provider": settings.model3d_provider,
            "quality": norm_quality,
        },
        stage_label="任务已提交，排队中...",
        user_id=current_user["id"],
        sub_type=norm_quality,
        cost_micro=cost_micro,
    )

    background_tasks.add_task(_run_3d_pipeline, task_id, saved_paths, clean_title, norm_quality)

    return {
        "task_id": task["task_id"],
        "status": task["status"],
        "stage_label": task["stage_label"],
        "quality": norm_quality,
        "cost_units": micro_to_units(cost_micro),
        "balance_after_units": micro_to_units(balance_after_micro),
    }
