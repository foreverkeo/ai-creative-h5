# AI 创作工坊 H5（三视图转 3D + 文字生成音乐）

这是一个面向手机和电脑浏览器的轻量级 H5 应用，采用 **前端（React + Tailwind CSS）+ 后端（Python FastAPI）** 架构。

## 文件夹说明（小白速览）

- `backend/` —— 后端“大脑”，负责接收图片/歌词、管理耗时任务、调用 AI 模型
  - `app/main.py`：后端主入口，提供 `/api/health` 等接口
  - `app/core/config.py`：读取 `.env` 里的配置和 API Key
  - `requirements.txt`：后端需要的 Python 依赖包清单
- `frontend/` —— 前端“脸面”，也就是用户在手机浏览器里看到的 H5 页面
  - `src/App.tsx`：H5 主界面和底部导航栏（3D 建模 / AI 音乐 / 作品记录）
  - `vite.config.ts`：开发时的转发配置（把 `/api` 请求自动转给后端）

## 本地启动方式

1. 启动后端（8000 端口）：
   ```bash
   cd backend
   .venv/bin/uvicorn app.main:app --reload --port 8000
   ```
2. 启动前端（5173 端口）：
   ```bash
   cd frontend
   npm run dev
   ```
