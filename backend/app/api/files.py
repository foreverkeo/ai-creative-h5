import mimetypes
from pathlib import Path
from typing import Iterator

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response, StreamingResponse

router = APIRouter(prefix="/api/v1/files", tags=["files"])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()
ALLOWED_SUBDIRS = ("uploads", "outputs")

EXTRA_MIME_TYPES = {
    ".glb": "model/gltf-binary",
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}
ALLOWED_EXTENSIONS = set(EXTRA_MIME_TYPES.keys())


def _iter_file(path: Path, start: int, length: int, chunk_size: int = 65536) -> Iterator[bytes]:
    with open(path, "rb") as f:
        f.seek(start)
        remaining = length
        while remaining > 0:
            data = f.read(min(chunk_size, remaining))
            if not data:
                break
            remaining -= len(data)
            yield data


def _resolve_safe_media_path(subpath: str) -> Path:
    """严格校验文件路径：仅允许访问 storage/uploads 与 storage/outputs 下的白名单媒体文件。"""
    target = (STORAGE_ROOT / subpath).resolve()
    if not target.is_relative_to(STORAGE_ROOT) or not target.is_file():
        raise HTTPException(status_code=404, detail="文件不存在")

    rel_parts = target.relative_to(STORAGE_ROOT).parts
    if len(rel_parts) < 2 or rel_parts[0] not in ALLOWED_SUBDIRS:
        raise HTTPException(status_code=404, detail="文件不存在")

    if any(part.startswith(".") for part in rel_parts):
        raise HTTPException(status_code=404, detail="文件不存在")

    if target.suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=403, detail="不允许访问该文件类型")

    return target


@router.api_route("/{subpath:path}", methods=["GET", "HEAD"])
def serve_file(subpath: str, request: Request):
    """
    本地媒体文件服务：
    - 严格限制在 storage/uploads 与 storage/outputs 白名单目录和媒体后缀内，阻断 .secret_key / tasks.db 泄露
    - 强制返回 Accept-Ranges: bytes 与 206 Partial Content，确保 wavesurfer.js 拖动进度条不卡死重播
    - 返回正确的 model/gltf-binary MIME 类型，确保 <model-viewer> 正常渲染 .glb
    """
    target = _resolve_safe_media_path(subpath)
    file_size = target.stat().st_size
    content_type = EXTRA_MIME_TYPES.get(target.suffix.lower()) or (
        mimetypes.guess_type(str(target))[0] or "application/octet-stream"
    )

    range_header = request.headers.get("range")
    headers = {
        "Accept-Ranges": "bytes",
        "Cache-Control": "public, max-age=3600",
    }

    if file_size == 0:
        if range_header and range_header.startswith("bytes="):
            raise HTTPException(status_code=416, detail="空文件不支持 Range 请求")
        headers["Content-Length"] = "0"
        return Response(content=b"", status_code=200, media_type=content_type, headers=headers)

    if range_header and range_header.startswith("bytes="):
        try:
            range_spec = range_header.replace("bytes=", "").split(",")[0].strip()
            start_str, end_str = range_spec.split("-")
            start = int(start_str) if start_str else 0
            end = int(end_str) if end_str else file_size - 1
            start = max(0, min(start, file_size - 1))
            end = max(start, min(end, file_size - 1))
        except ValueError as exc:
            raise HTTPException(status_code=416, detail="无效的 Range 请求头") from exc

        chunk_length = end - start + 1
        headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"
        headers["Content-Length"] = str(chunk_length)
        return StreamingResponse(
            _iter_file(target, start, chunk_length),
            status_code=206,
            media_type=content_type,
            headers=headers,
        )

    headers["Content-Length"] = str(file_size)
    return StreamingResponse(
        _iter_file(target, 0, file_size),
        status_code=200,
        media_type=content_type,
        headers=headers,
    )
