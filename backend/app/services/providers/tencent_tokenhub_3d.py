import base64
import time
from pathlib import Path
from typing import Any, Callable, Dict, Optional

import httpx

from app.core.config import settings


def _extract_glb_url(payload: Any) -> Optional[str]:
    """兼容 TokenHub 返回的 data 列表结构，提取 .glb 模型下载地址"""
    fallback_url: Optional[str] = None

    def walk(node: Any) -> Optional[str]:
        nonlocal fallback_url
        if isinstance(node, list):
            for item in node:
                found = walk(item)
                if found:
                    return found
            return None
        if not isinstance(node, dict):
            return None

        url = node.get("url") or node.get("Url") or node.get("model_url") or node.get("glb_url")
        ftype = str(node.get("type") or node.get("Type") or node.get("format") or "").upper()
        if isinstance(url, str) and url.startswith(("http://", "https://")):
            if ftype == "GLB" or ".glb" in url.lower():
                return url
            if not fallback_url:
                fallback_url = url

        for key in ("data", "result", "files", "result_file_3ds", "ResultFile3Ds"):
            if key in node:
                found = walk(node[key])
                if found:
                    return found
        return None

    return walk(payload) or fallback_url


def generate_with_tencent_tokenhub(
    view_paths: Dict[str, Path],
    output_glb_path: Path,
    quality: str = "fast",
    on_progress: Optional[Callable[[int, str], None]] = None,
) -> Path:
    """
    调用腾讯云大模型服务平台 TokenHub 混元生 3D 接口（sk-... Bearer Key 鉴权）：
    1. POST {base_url}/v1/api/3d/submit
    2. POST {base_url}/v1/api/3d/query 轮询直到 status == completed
    3. 流式下载 .glb 到本地存储，避免 24 小时链接过期与前端跨域
    """
    if not settings.tokenhub_api_key:
        raise RuntimeError(
            "未配置腾讯云 TokenHub 密钥，请在 backend/.env 中填写 TOKENHUB_API_KEY (sk-...)"
        )

    is_pro = quality == "pro"
    base_url = settings.tokenhub_base_url.rstrip("/")
    model_name = settings.tokenhub_3d_model.strip() or "hy-3d-3.1"
    headers = {
        "Authorization": f"Bearer {settings.tokenhub_api_key}",
        "Content-Type": "application/json",
    }

    if on_progress:
        on_progress(18, f"正在上传视图至腾讯云 TokenHub ({model_name})...")

    front_b64 = base64.b64encode(view_paths["front"].read_bytes()).decode("ascii")
    multi_views = []
    if is_pro:
        for view_key in ("left", "back", "right"):
            if view_key in view_paths:
                multi_views.append(
                    {
                        "view_type": view_key,
                        "view_image_base64": base64.b64encode(
                            view_paths[view_key].read_bytes()
                        ).decode("ascii"),
                    }
                )

    submit_payload: dict[str, Any] = {
        "model": model_name,
        "image_base64": front_b64,
        "enable_pbr": is_pro,
    }
    if multi_views:
        submit_payload["multi_view_images"] = multi_views

    glb_remote_url: Optional[str] = None
    with httpx.Client(timeout=60.0) as client:
        resp = client.post(f"{base_url}/v1/api/3d/submit", headers=headers, json=submit_payload)
        if resp.status_code >= 400:
            raise RuntimeError(f"TokenHub 提交失败 (HTTP {resp.status_code}): {resp.text[:400]}")
        submit_body = resp.json()

        if isinstance(submit_body.get("error"), dict):
            err = submit_body["error"]
            raise RuntimeError(f"TokenHub 接口报错 ({err.get('code')}): {err.get('message')}")

        job_id = submit_body.get("job_id") or submit_body.get("id") or submit_body.get("JobId")
        if not job_id:
            raise RuntimeError(f"TokenHub 未返回 job_id：{submit_body}")

        if on_progress:
            on_progress(30, f"TokenHub 已受理 ({str(job_id)[:8]}...)，云端生成 3D 中...")

        for attempt in range(120):
            time.sleep(3.0 if is_pro else 2.0)
            q_resp = client.post(
                f"{base_url}/v1/api/3d/query",
                headers=headers,
                json={"model": model_name, "job_id": job_id},
            )
            if q_resp.status_code >= 400:
                raise RuntimeError(f"TokenHub 查询失败 (HTTP {q_resp.status_code}): {q_resp.text[:400]}")
            q_body = q_resp.json()

            status = str(q_body.get("status") or q_body.get("Status") or "").lower()
            if status in {"completed", "succeeded", "done"}:
                glb_remote_url = _extract_glb_url(q_body)
                break
            if status in {"failed", "fail", "error"}:
                err_info = q_body.get("error") or q_body.get("error_message") or q_body
                raise RuntimeError(f"TokenHub 3D 生成失败：{err_info}")

            if on_progress:
                pct = min(88, 30 + attempt)
                on_progress(pct, f"腾讯云混元 3D 正在云端渲染 ({status or 'in_progress'})...")

    if not glb_remote_url:
        raise RuntimeError("TokenHub 任务超时或未返回 .glb 下载链接")

    if on_progress:
        on_progress(90, "正在将 .glb 模型拉取到本地服务...")

    output_glb_path.parent.mkdir(parents=True, exist_ok=True)
    with httpx.Client(timeout=180.0, follow_redirects=True) as client:
        with client.stream("GET", glb_remote_url) as dl:
            dl.raise_for_status()
            with open(output_glb_path, "wb") as f:
                for chunk in dl.iter_bytes(chunk_size=131072):
                    if chunk:
                        f.write(chunk)

    return output_glb_path
