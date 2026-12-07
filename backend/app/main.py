import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.admin import router as admin_router
from app.api.auth import router as auth_router
from app.api.files import router as files_router
from app.api.model3d import router as model3d_router
from app.api.music import router as music_router
from app.api.platform import router as platform_router
from app.api.tasks import router as tasks_router
from app.core.config import settings
from app.core.database import (
    cleanup_expired_music_assets,
    init_db,
    recover_stale_music_passes,
)

STORAGE_ROOT = (Path(__file__).resolve().parents[1] / "storage").resolve()


async def _music_retention_loop() -> None:
    """每日定时清理超过保留期（默认 180 天 / 6 个月）的音乐音频文件。"""
    while True:
        await asyncio.sleep(86400)
        try:
            cleanup_expired_music_assets(STORAGE_ROOT, settings.music_asset_retention_days)
        except Exception:
            pass


async def _stale_music_pass_watchdog() -> None:
    """每 5 分钟巡检一次卡在 in_use 超过 15 分钟的异常任务并自动回滚兑换码。"""
    while True:
        await asyncio.sleep(300)
        try:
            res = recover_stale_music_passes(max_age_minutes=15)
            if res["released_unused"] or res["reconciled_used"]:
                print(
                    f"[music-watchdog] released={res['released_unused']} reconciled={res['reconciled_used']}",
                    flush=True,
                )
        except Exception:
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    try:
        rec = recover_stale_music_passes(max_age_minutes=None)
        if rec["released_unused"] or rec["reconciled_used"]:
            print(
                f"[music-startup-recovery] released={rec['released_unused']} reconciled={rec['reconciled_used']}",
                flush=True,
            )
    except Exception:
        pass
    try:
        cleanup_expired_music_assets(STORAGE_ROOT, settings.music_asset_retention_days)
    except Exception:
        pass
    cleanup_task = asyncio.create_task(_music_retention_loop())
    watchdog_task = asyncio.create_task(_stale_music_pass_watchdog())
    try:
        yield
    finally:
        for bg_task in (cleanup_task, watchdog_task):
            bg_task.cancel()
        for bg_task in (cleanup_task, watchdog_task):
            try:
                await bg_task
            except asyncio.CancelledError:
                pass


app = FastAPI(
    title=settings.app_name,
    version="0.3.0",
    description="轻量级 H5 应用后端：支持三视图转 3D 与文字生成音乐异步任务、账户与份数用量控制",
    lifespan=lifespan,
)

# 允许 H5 前端跨域访问（鉴权走 Bearer Token 而非 Cookie，关闭 allow_credentials）
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.get_cors_origins(),
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"],
    allow_headers=["Authorization", "Content-Type", "X-Platform-Key", "Range"],
    expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
)

app.include_router(auth_router)
app.include_router(admin_router)
app.include_router(platform_router)
app.include_router(model3d_router)
app.include_router(music_router)
app.include_router(tasks_router)
app.include_router(files_router)


@app.get("/api/health")
def health_check():
    """健康检查接口：供 H5 前端确认后端服务是否在线（不暴露内部 Provider 选型）"""
    return {
        "status": "ok",
        "app_name": settings.app_name,
    }
