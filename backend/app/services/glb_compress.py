import io
import json
import struct
from pathlib import Path
from typing import Tuple

from PIL import Image

GLB_MAGIC = b"glTF"
GLB_VERSION = 2
CHUNK_JSON = 0x4E4F534A
CHUNK_BIN = 0x004E4942


def _has_meaningful_alpha(img: Image.Image) -> bool:
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        alpha = img.convert("RGBA").getchannel("A")
        min_a, _ = alpha.getextrema()
        return min_a < 250
    return False


def _compress_image_bytes(
    raw: bytes,
    orig_mime: str,
    max_texture_size: int,
    jpeg_quality: int,
) -> Tuple[bytes, str]:
    try:
        with Image.open(io.BytesIO(raw)) as img:
            img.load()
            w, h = img.size
            if max(w, h) > max_texture_size:
                scale = max_texture_size / float(max(w, h))
                new_size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
                img = img.resize(new_size, Image.Resampling.LANCZOS)

            buf = io.BytesIO()
            if _has_meaningful_alpha(img):
                img.convert("RGBA").save(buf, format="PNG", optimize=True, compress_level=9)
                new_mime = "image/png"
            else:
                img.convert("RGB").save(
                    buf,
                    format="JPEG",
                    quality=jpeg_quality,
                    optimize=True,
                    progressive=True,
                )
                new_mime = "image/jpeg"

            compressed = buf.getvalue()
            if len(compressed) < len(raw):
                return compressed, new_mime
            return raw, orig_mime
    except Exception:
        return raw, orig_mime


def compress_glb_file(
    glb_path: Path,
    max_texture_size: int = 1024,
    jpeg_quality: int = 82,
) -> Tuple[int, int]:
    """
    压缩 .glb 内嵌贴图（缩放超分贴图 + 不透明 PNG 转高质量 JPEG），并按 glTF 2.0 规范
    重新对齐打包 BIN/JSON chunk。无需 Draco/外部 WASM 解码器，国内 H5 浏览器 100% 兼容。
    返回 (压缩前字节数, 压缩后字节数)。若无压缩收益或结构不适用则保持原文件不变。
    """
    raw_file = glb_path.read_bytes()
    orig_size = len(raw_file)
    if orig_size < 28 or raw_file[:4] != GLB_MAGIC:
        return orig_size, orig_size

    _, version, total_length = struct.unpack_from("<4sII", raw_file, 0)
    if version != GLB_VERSION or total_length > orig_size:
        return orig_size, orig_size

    # 解析 chunks
    offset = 12
    json_bytes = None
    bin_bytes = None
    while offset + 8 <= total_length:
        chunk_len, chunk_type = struct.unpack_from("<II", raw_file, offset)
        chunk_data = raw_file[offset + 8 : offset + 8 + chunk_len]
        if chunk_type == CHUNK_JSON:
            json_bytes = chunk_data
        elif chunk_type == CHUNK_BIN:
            bin_bytes = chunk_data
        offset += 8 + chunk_len

    if json_bytes is None or bin_bytes is None:
        return orig_size, orig_size

    gltf = json.loads(json_bytes.decode("utf-8"))
    images = gltf.get("images") or []
    buffer_views = gltf.get("bufferViews") or []
    buffers = gltf.get("buffers") or []
    if not images or not buffer_views or not buffers:
        return orig_size, orig_size

    # 收集被 accessor 使用的 bufferView，避免误改非纯图片视图
    accessor_bvs = {
        acc["bufferView"]
        for acc in (gltf.get("accessors") or [])
        if isinstance(acc, dict) and "bufferView" in acc
    }

    image_bv_map: dict[int, list[dict]] = {}
    for im in images:
        bv_idx = im.get("bufferView")
        if isinstance(bv_idx, int) and 0 <= bv_idx < len(buffer_views) and bv_idx not in accessor_bvs:
            if buffer_views[bv_idx].get("buffer", 0) == 0:
                image_bv_map.setdefault(bv_idx, []).append(im)

    if not image_bv_map:
        return orig_size, orig_size

    # 压缩每个图片 bufferView
    replaced_bvs: dict[int, bytes] = {}
    any_changed = False
    for bv_idx, im_list in image_bv_map.items():
        bv = buffer_views[bv_idx]
        bv_offset = bv.get("byteOffset", 0)
        bv_len = bv.get("byteLength", 0)
        orig_slice = bin_bytes[bv_offset : bv_offset + bv_len]
        orig_mime = im_list[0].get("mimeType") or "image/png"
        new_slice, new_mime = _compress_image_bytes(
            orig_slice, orig_mime, max_texture_size=max_texture_size, jpeg_quality=jpeg_quality
        )
        if len(new_slice) < len(orig_slice):
            replaced_bvs[bv_idx] = new_slice
            for im in im_list:
                im["mimeType"] = new_mime
            any_changed = True

    if not any_changed:
        return orig_size, orig_size

    # 重新打包 buffer 0 中的所有 bufferViews（4 字节对齐）
    new_bin = bytearray()
    for idx, bv in enumerate(buffer_views):
        if bv.get("buffer", 0) != 0:
            continue
        if idx in replaced_bvs:
            chunk = replaced_bvs[idx]
        else:
            bv_offset = bv.get("byteOffset", 0)
            bv_len = bv.get("byteLength", 0)
            chunk = bin_bytes[bv_offset : bv_offset + bv_len]

        # 4 字节对齐
        pad = (-len(new_bin)) % 4
        if pad:
            new_bin.extend(b"\x00" * pad)

        bv["byteOffset"] = len(new_bin)
        bv["byteLength"] = len(chunk)
        new_bin.extend(chunk)

    bin_pad = (-len(new_bin)) % 4
    if bin_pad:
        new_bin.extend(b"\x00" * bin_pad)

    buffers[0]["byteLength"] = len(new_bin)

    new_json_raw = json.dumps(gltf, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    json_pad = (-len(new_json_raw)) % 4
    if json_pad:
        new_json_raw += b" " * json_pad

    new_total_len = 12 + 8 + len(new_json_raw) + 8 + len(new_bin)
    if new_total_len >= orig_size:
        return orig_size, orig_size

    out = bytearray()
    out.extend(struct.pack("<4sII", GLB_MAGIC, GLB_VERSION, new_total_len))
    out.extend(struct.pack("<II", len(new_json_raw), CHUNK_JSON))
    out.extend(new_json_raw)
    out.extend(struct.pack("<II", len(new_bin), CHUNK_BIN))
    out.extend(new_bin)

    tmp_path = glb_path.with_suffix(".glb.tmp")
    tmp_path.write_bytes(out)
    tmp_path.replace(glb_path)
    return orig_size, len(out)
