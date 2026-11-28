import base64
import hashlib
import hmac
import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Callable, Dict, Optional

import httpx

from app.core.config import settings


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _tc3_headers(action: str, payload: dict) -> tuple[dict[str, str], str]:
    """生成腾讯云 TC3-HMAC-SHA256 标准鉴权请求头（无需额外重型 SDK）"""
    if not settings.tencent_secret_id or not settings.tencent_secret_key:
        raise RuntimeError("未配置腾讯云密钥，请在 backend/.env 中填写 TENCENT_SECRET_ID 与 TENCENT_SECRET_KEY")

    service = "ai3d"
    host = settings.tencent_3d_endpoint
    timestamp = int(time.time())
    date = datetime.fromtimestamp(timestamp, tz=timezone.utc).strftime("%Y-%m-%d")
    payload_str = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)

    canonical_headers = f"content-type:application/json; charset=utf-8\nhost:{host}\nx-tc-action:{action.lower()}\n"
    signed_headers = "content-type;host;x-tc-action"
    hashed_payload = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()
    canonical_request = f"POST\n/\n\n{canonical_headers}\n{signed_headers}\n{hashed_payload}"

    credential_scope = f"{date}/{service}/tc3_request"
    hashed_canonical = hashlib.sha256(canonical_request.encode("utf-8")).hexdigest()
    string_to_sign = f"TC3-HMAC-SHA256\n{timestamp}\n{credential_scope}\n{hashed_canonical}"

    secret_date = _hmac_sha256(("TC3" + settings.tencent_secret_key).encode("utf-8"), date)
    secret_service = _hmac_sha256(secret_date, service)
    secret_signing = _hmac_sha256(secret_service, "tc3_request")
    signature = hmac.new(secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    authorization = (
        f"TC3-HMAC-SHA256 Credential={settings.tencent_secret_id}/{credential_scope}, "
        f"SignedHeaders={signed_headers}, Signature={signature}"
    )

    headers = {
        "Authorization": authorization,
        "Content-Type": "application/json; charset=utf-8",
        "Host": host,
        "X-TC-Action": action,
        "X-TC-Timestamp": str(timestamp),
        "X-TC-Version": settings.tencent_3d_version,
        "X-TC-Region": settings.tencent_region,
    }
    return headers, payload_str


def _call_tencent_api(action: str, payload: dict) -> dict:
    headers, payload_str = _tc3_headers(action, payload)
    url = f"https://{settings.tencent_3d_endpoint}/"
    with httpx.Client(timeout=60.0) as client:
        resp = client.post(url, headers=headers, content=payload_str.encode("utf-8"))
        resp.raise_for_status()
        body = resp.json().get("Response", {})
        if "Error" in body:
            err = body["Error"]
            raise RuntimeError(f"腾讯云混元 3D 接口报错 ({err.get('Code')}): {err.get('Message')}")
        return body


def generate_with_tencent_hunyuan3d(
    view_paths: Dict[str, Path],
    output_glb_path: Path,
    on_progress: Optional[Callable[[int, str], None]] = None,
) -> Path:
    """
    调用腾讯云混元生 3D Pro 多视角异步接口：
    1. SubmitHunyuanTo3DProJob 提交正/左/背/(右)视图 Base64
    2. 轮询 QueryHunyuanTo3DProJob 直到状态为 DONE
    3. 下载 .glb 到本地存储，避免前端跨域白屏
    """
    if on_progress:
        on_progress(18, "正在上传多视图至腾讯云混元 3D...")

    front_b64 = base64.b64encode(view_paths["front"].read_bytes()).decode("ascii")
    multi_views = []
    # 腾讯云混元 3D 多视角参数约定：主图放 ImageBase64，其余视角放 MultiViewImages
    for view_key in ("left", "back", "right"):
        if view_key in view_paths:
            multi_views.append(
                {
                    "ViewType": view_key,
                    "ViewImageBase64": base64.b64encode(view_paths[view_key].read_bytes()).decode("ascii"),
                }
            )

    submit_payload: dict = {
        "ImageBase64": front_b64,
        "EnablePBR": True,
    }
    if multi_views:
        submit_payload["MultiViewImages"] = multi_views

    # 腾讯云 TC3 POST 请求体硬上限为 10MB，提前给出可读提示
    encoded_size = len(json.dumps(submit_payload, separators=(",", ":")).encode("utf-8"))
    if encoded_size > int(9.5 * 1024 * 1024):
        raise RuntimeError("多视图总大小超过腾讯云 10MB 接口限制，请减少视图数量或压缩图片后重试")

    submit_resp = _call_tencent_api("SubmitHunyuanTo3DProJob", submit_payload)
    job_id = submit_resp.get("JobId")
    if not job_id:
        raise RuntimeError(f"腾讯云未返回 JobId：{submit_resp}")

    if on_progress:
        on_progress(30, f"混元 3D 已受理任务 ({job_id[:8]}...)，正在生成几何与贴图...")

    # 轮询查询任务状态（放宽至 6 分钟：120 × 3s，充分覆盖多视角 Pro 耗时）
    glb_remote_url: Optional[str] = None
    for attempt in range(120):
        time.sleep(3.0)
        query_resp = _call_tencent_api("QueryHunyuanTo3DProJob", {"JobId": job_id})
        status = str(query_resp.get("Status", "")).upper()

        if status == "DONE":
            for item in query_resp.get("ResultFile3Ds", []):
                file_type = str(item.get("Type", "")).upper()
                url = item.get("Url") or ""
                if file_type == "GLB" or url.lower().endswith(".glb"):
                    glb_remote_url = url
                    break
            if not glb_remote_url and query_resp.get("ResultFile3Ds"):
                glb_remote_url = query_resp["ResultFile3Ds"][0].get("Url")
            break

        if status in {"FAIL", "FAILED"}:
            raise RuntimeError(
                f"混元 3D 生成失败：{query_resp.get('ErrorMessage') or query_resp.get('ErrorCode') or '未知原因'}"
            )

        if on_progress:
            pct = min(88, 30 + attempt)
            on_progress(pct, f"腾讯云混元 3D 正在云端渲染 ({status or 'RUN'})...")

    if not glb_remote_url:
        raise RuntimeError("混元 3D 任务超时或未返回 .glb 下载链接")

    if on_progress:
        on_progress(92, "正在将 .glb 模型拉取到本地服务...")

    output_glb_path.parent.mkdir(parents=True, exist_ok=True)
    with httpx.Client(timeout=120.0, follow_redirects=True) as client:
        dl = client.get(glb_remote_url)
        dl.raise_for_status()
        output_glb_path.write_bytes(dl.content)

    return output_glb_path
