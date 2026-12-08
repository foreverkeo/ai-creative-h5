from pathlib import Path
from typing import Callable, Optional, Tuple

import httpx

from app.core.config import settings
from app.services.lyrics_prep import MANDARIN_VOCAL_HINTS, contains_chinese


def generate_with_minimax_music(
    *,
    prompt: str,
    lyrics: str,
    instrumental: bool,
    output_dir: Path,
    on_progress: Optional[Callable[[int, str], None]] = None,
) -> Tuple[Path, str]:
    """
    调用 MiniMax 国内音乐生成 API（https://api.minimax.cn/v1/music_generation）：
    - 国内直连、支持中文人声与 [verse]/[chorus] 分段结构
    - 自动兼容 MiniMax 返回的音频 URL 或 Hex 音频流，并落盘到本地供 wavesurfer.js 拖拽播放
    返回：(本地音频路径, 格式 'mp3' | 'wav')
    """
    if not settings.minimax_api_key:
        raise RuntimeError("音乐生成服务尚未完成配置，请联系管理员")

    if on_progress:
        on_progress(40, "正在进行编曲与人声合成...")

    url = f"{settings.minimax_base_url.rstrip('/')}/music_generation"
    headers = {
        "Authorization": f"Bearer {settings.minimax_api_key}",
        "Content-Type": "application/json",
    }

    final_prompt = prompt.strip()
    if (
        not instrumental
        and (contains_chinese(final_prompt) or contains_chinese(lyrics))
        and MANDARIN_VOCAL_HINTS.lower() not in final_prompt.lower()
    ):
        final_prompt = (
            f"{MANDARIN_VOCAL_HINTS}, {final_prompt}" if final_prompt else MANDARIN_VOCAL_HINTS
        )

    payload: dict = {
        "model": settings.minimax_music_model,
        "prompt": final_prompt,
        "output_format": "url",
        "audio_setting": {
            "sample_rate": 44100,
            "bitrate": 256000,
            "format": "mp3",
        },
    }

    if instrumental:
        payload["is_instrumental"] = True
    else:
        if lyrics.strip():
            payload["lyrics"] = lyrics.strip()
        else:
            payload["lyrics_optimizer"] = True

    with httpx.Client(timeout=180.0, follow_redirects=True) as client:
        resp = client.post(url, headers=headers, json=payload)
        resp.raise_for_status()
        body = resp.json()

        base_resp = body.get("base_resp") or {}
        if base_resp.get("status_code", 0) not in (0, None):
            print(
                f"[minimax-error] ({base_resp.get('status_code')}): {base_resp.get('status_msg')}",
                flush=True,
            )
            raise RuntimeError("音乐生成服务暂时繁忙，请稍后重试")

        data = body.get("data") or {}
        audio_field = data.get("audio") or data.get("audio_url") or ""
        if not audio_field:
            raise RuntimeError("未能生成有效音频，请调整描述后重试")

        if on_progress:
            on_progress(85, "正在进行音频母带处理...")

        output_dir.mkdir(parents=True, exist_ok=True)
        out_path = output_dir / "song.mp3"

        if isinstance(audio_field, str) and audio_field.startswith(("http://", "https://")):
            dl = client.get(audio_field)
            dl.raise_for_status()
            out_path.write_bytes(dl.content)
        else:
            # 兼容 hex 编码音频流
            out_path.write_bytes(bytes.fromhex(audio_field))

    return out_path, "mp3"
