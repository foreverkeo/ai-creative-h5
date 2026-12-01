from contextlib import asynccontextmanager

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
from app.core.database import init_db


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title=settings.app_name,
    version="0.3.0",
    description="轻量级 H5 应用后端：支持三视图转 3D 与文字生成音乐异步任务、账户与份数用量控制",
    lifespan=lifespan,
)

# 允许 H5 前端跨域访问（包括加载 .glb 模型、音频文件与 Range 请求头）
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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
    """健康检查接口：供 H5 前端确认后端服务是否在线"""
    return {
        "status": "ok",
        "app_name": settings.app_name,
        "providers": {
            "model3d": settings.model3d_provider,
            "music": settings.music_provider,
        },
    }
