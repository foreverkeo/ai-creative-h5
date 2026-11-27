import hashlib
import json
import math
import struct
import wave
from pathlib import Path
from typing import Tuple


def _vec_sub(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> Tuple[float, float, float]:
    return (a[0] - b[0], a[1] - b[1], a[2] - b[2])


def _vec_cross(a: Tuple[float, float, float], b: Tuple[float, float, float]) -> Tuple[float, float, float]:
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def _vec_norm(v: Tuple[float, float, float]) -> Tuple[float, float, float]:
    length = math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) or 1.0
    return (v[0] / length, v[1] / length, v[2] / length)


def generate_mock_glb(output_path: Path, seed_text: str = "demo") -> Path:
    """
    纯 Python 生成一个 100% 符合 glTF 2.0 规范的 .glb 3D 模型（带 PBR 材质的 3D 菱形晶体）。
    可在 Google <model-viewer> 中流畅旋转、缩放和下载。
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)

    # 根据任务 ID 选一个好看的 PBR 主色调
    palette = [
        [0.39, 0.40, 0.95, 1.0],  # 靛蓝
        [0.85, 0.27, 0.93, 1.0],  # 霓虹紫
        [0.06, 0.73, 0.51, 1.0],  # 翡翠绿
        [0.96, 0.62, 0.04, 1.0],  # 琥珀金
        [0.08, 0.72, 0.65, 1.0],  # 青玉色
    ]
    idx = int(hashlib.md5(seed_text.encode("utf-8")).hexdigest(), 16) % len(palette)
    base_color = palette[idx]

    # 构造一个立体的八面体水晶（上下拉长，更像精致摆件）
    top = (0.0, 1.15, 0.0)
    bottom = (0.0, -1.15, 0.0)
    ring = [
        (0.75, 0.0, 0.0),
        (0.0, 0.0, 0.75),
        (-0.75, 0.0, 0.0),
        (0.0, 0.0, -0.75),
    ]

    triangles = []
    # 上半部分 4 个三角面（逆时针缠绕，法线朝外）
    for i in range(4):
        v0 = top
        v1 = ring[(i + 1) % 4]
        v2 = ring[i]
        triangles.append((v0, v1, v2))
    # 下半部分 4 个三角面
    for i in range(4):
        v0 = bottom
        v1 = ring[i]
        v2 = ring[(i + 1) % 4]
        triangles.append((v0, v1, v2))

    positions: list[float] = []
    normals: list[float] = []
    indices: list[int] = []

    min_pos = [float("inf"), float("inf"), float("inf")]
    max_pos = [float("-inf"), float("-inf"), float("-inf")]

    for tri_idx, (v0, v1, v2) in enumerate(triangles):
        n = _vec_norm(_vec_cross(_vec_sub(v1, v0), _vec_sub(v2, v0)))
        for v in (v0, v1, v2):
            positions.extend(v)
            normals.extend(n)
            for axis in range(3):
                min_pos[axis] = min(min_pos[axis], v[axis])
                max_pos[axis] = max(max_pos[axis], v[axis])
        base = tri_idx * 3
        indices.extend([base, base + 1, base + 2])

    pos_bytes = struct.pack(f"<{len(positions)}f", *positions)
    norm_bytes = struct.pack(f"<{len(normals)}f", *normals)
    idx_bytes = struct.pack(f"<{len(indices)}H", *indices)

    # 保证二进制段按 4 字节对齐
    def pad4(data: bytes, pad_byte: bytes = b"\x00") -> bytes:
        rem = len(data) % 4
        return data if rem == 0 else data + pad_byte * (4 - rem)

    pos_offset = 0
    norm_offset = len(pos_bytes)
    idx_offset = norm_offset + len(norm_bytes)
    bin_chunk = pad4(pos_bytes + norm_bytes + idx_bytes, b"\x00")

    gltf_json = {
        "asset": {"version": "2.0", "generator": "ai-creative-h5-mock"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "GeneratedCrystal"}],
        "materials": [
            {
                "name": "CrystalPBR",
                "pbrMetallicRoughness": {
                    "baseColorFactor": base_color,
                    "metallicFactor": 0.35,
                    "roughnessFactor": 0.25,
                },
            }
        ],
        "meshes": [
            {
                "name": "CrystalMesh",
                "primitives": [
                    {
                        "attributes": {"POSITION": 0, "NORMAL": 1},
                        "indices": 2,
                        "material": 0,
                    }
                ],
            }
        ],
        "buffers": [{"byteLength": len(bin_chunk)}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": pos_offset, "byteLength": len(pos_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": norm_offset, "byteLength": len(norm_bytes), "target": 34962},
            {"buffer": 0, "byteOffset": idx_offset, "byteLength": len(idx_bytes), "target": 34963},
        ],
        "accessors": [
            {
                "bufferView": 0,
                "componentType": 5126,
                "count": len(positions) // 3,
                "type": "VEC3",
                "min": min_pos,
                "max": max_pos,
            },
            {
                "bufferView": 1,
                "componentType": 5126,
                "count": len(normals) // 3,
                "type": "VEC3",
            },
            {
                "bufferView": 2,
                "componentType": 5123,
                "count": len(indices),
                "type": "SCALAR",
            },
        ],
    }

    json_bytes = pad4(json.dumps(gltf_json, separators=(",", ":")).encode("utf-8"), b" ")
    total_length = 12 + 8 + len(json_bytes) + 8 + len(bin_chunk)

    with open(output_path, "wb") as f:
        # GLB Header
        f.write(b"glTF")
        f.write(struct.pack("<II", 2, total_length))
        # JSON Chunk
        f.write(struct.pack("<II", len(json_bytes), 0x4E4F534A))
        f.write(json_bytes)
        # BIN Chunk
        f.write(struct.pack("<II", len(bin_chunk), 0x004E4942))
        f.write(bin_chunk)

    return output_path


def generate_mock_wav(output_path: Path, style_tags: str = "") -> Path:
    """
    纯 Python 合成一段 8 秒的柔和电钢琴和弦进行（.wav），
    用于在 wavesurfer.js 中渲染清晰波形并测试拖拽进度条。
    """
    output_path.parent.mkdir(parents=True, exist_ok=True)
    sample_rate = 22050
    duration_sec = 8.0
    total_samples = int(sample_rate * duration_sec)

    # 根据曲风标签选择不同和弦进行（频率 Hz）
    if "jazz" in style_tags.lower():
        chords = [
            (261.63, 329.63, 392.00, 493.88),  # Cmaj7
            (220.00, 261.63, 329.63, 392.00),  # Am7
            (293.66, 349.23, 440.00, 523.25),  # Dm7
            (196.00, 246.94, 293.66, 349.23),  # G7
        ]
    elif "rock" in style_tags.lower() or "electronic" in style_tags.lower():
        chords = [
            (220.00, 329.63, 440.00, 523.25),  # Am
            (174.61, 261.63, 349.23, 440.00),  # F
            (261.63, 329.63, 392.00, 523.25),  # C
            (196.00, 293.66, 392.00, 493.88),  # G
        ]
    else:
        chords = [
            (261.63, 329.63, 392.00, 523.25),  # C
            (196.00, 246.94, 293.66, 392.00),  # G
            (220.00, 261.63, 329.63, 440.00),  # Am
            (174.61, 220.00, 261.63, 349.23),  # F
        ]

    frames = bytearray()
    chord_len = total_samples // len(chords)

    for i in range(total_samples):
        t = i / sample_rate
        c_idx = min(i // chord_len, len(chords) - 1)
        local_t = (i % chord_len) / sample_rate
        chord = chords[c_idx]

        # 柔和的起音与衰减包络，让波形呈现明显的节奏律动
        attack = min(1.0, local_t / 0.06)
        decay = math.exp(-local_t * 1.4)
        pulse = 0.72 + 0.28 * math.sin(2.0 * math.pi * 2.0 * local_t)
        env = attack * decay * pulse

        # 叠加主音 + 二次泛音 + 轻柔旋律琶音
        sample_val = 0.0
        for freq in chord:
            sample_val += math.sin(2.0 * math.pi * freq * t) * 0.16
            sample_val += math.sin(2.0 * math.pi * (freq * 2.0) * t) * 0.04

        # 每 0.5 秒弹一个高音点缀
        arp_note = chord[int(local_t * 2.0) % len(chord)] * 2.0
        arp_t = local_t % 0.5
        arp_env = math.exp(-arp_t * 6.0)
        sample_val += math.sin(2.0 * math.pi * arp_note * t) * 0.12 * arp_env

        # 整体淡出，避免结尾爆音
        fade_out = min(1.0, (duration_sec - t) / 0.4)
        val = max(-0.95, min(0.95, sample_val * env * fade_out))
        pcm = int(val * 32767)
        frames.extend(struct.pack("<h", pcm))

    with wave.open(str(output_path), "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(bytes(frames))

    return output_path
