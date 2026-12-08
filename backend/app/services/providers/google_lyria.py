import base64
from pathlib import Path
from typing import Any, Callable, Optional, Tuple

import httpx

from app.core.config import settings
from app.services.lyrics_prep import (
    MANDARIN_VOCAL_HINTS,
    contains_chinese,
    inject_mandarin_vocal_hints,
)


def _extract_audio_and_text(payload: Any) -> Tuple[Optional[str], str, list[str]]:
    """
    兼容 Google Interactions API 返回的 steps / outputs 结构，
    递归提取 base64 音频数据（audio）、mime_type 以及模型生成的歌词文本（text）。
    """
    audio_b64: Optional[str] = None
    mime_type = "audio/mpeg"
    texts: list[str] = []

    def walk(node: Any) -> None:
        nonlocal audio_b64, mime_type
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return

        node_type = str(node.get("type", "")).lower()
        if node_type == "audio" or (
            isinstance(node.get("mime_type"), str) and node["mime_type"].startswith("audio/")
        ):
            data = node.get("data") or node.get("audio")
            if isinstance(data, str) and len(data) > 64:
                audio_b64 = data
                if isinstance(node.get("mime_type"), str):
                    mime_type = node["mime_type"]
            return

        if node_type == "text" and isinstance(node.get("text"), str) and node["text"].strip():
            texts.append(node["text"].strip())
            return

        inline = node.get("inline_data") or node.get("inlineData")
        if isinstance(inline, dict):
            mt = str(inline.get("mime_type") or inline.get("mimeType") or "")
            data = inline.get("data")
            if mt.startswith("audio/") and isinstance(data, str) and len(data) > 64:
                audio_b64 = data
                mime_type = mt
                return

        for key in ("steps", "outputs", "content", "contents", "parts", "blocks", "model_output"):
            if key in node:
                walk(node[key])

    walk(payload)
    return audio_b64, mime_type, texts


def build_lyria_input(
    *,
    mode: str,
    prompt: str,
    style_tags: str,
    lyrics: str,
    instrumental: bool,
) -> str:
    """构造传给音乐生成模型的输入指令；中文人声模式自动前置标准国语发音提示。"""
    if mode == "simple":
        base_prompt = prompt.strip() or "一首温暖治愈的轻流行歌曲"
        if instrumental:
            return f"{base_prompt}\n\nInstrumental track only, no vocals."
        enhanced_prompt = inject_mandarin_vocal_hints(base_prompt, instrumental=False)
        return (
            f"{enhanced_prompt}\n\n"
            "Create a complete full-length song (around 3 to 3.5 minutes) with clear lead vocals and complete lyrics matching the language of the prompt. "
            "Include structured verse, chorus, and bridge sections with sung lyrics (not instrumental-only)."
        )

    style_part = style_tags.strip() or "pop, melodic"
    if instrumental:
        return f"Style: {style_part}\n\nInstrumental track only, no vocals."

    if (contains_chinese(prompt) or contains_chinese(lyrics)) and (
        MANDARIN_VOCAL_HINTS.lower() not in style_part.lower()
    ):
        style_part = f"{MANDARIN_VOCAL_HINTS}, {style_part}"
    return f"Style: {style_part}\n\nLyrics:\n{lyrics.strip()}"


def generate_with_google_lyria(
    *,
    mode: str,
    prompt: str,
    style_tags: str,
    lyrics: str,
    instrumental: bool,
    output_dir: Path,
    model_override: Optional[str] = None,
    audio_format: str = "mp3",
    on_progress: Optional[Callable[[int, str], None]] = None,
) -> Tuple[Path, str, str]:
    """
    调用 Google AI Studio (Gemini API) Lyria 3.5 / Lyria 3 Clip Text-to-Song 接口：
    POST https://generativelanguage.googleapis.com/v1beta/interactions
    支持 model_override（lyria-3-clip-preview / lyria-3.5）和 WAV 无损输出。
    """
    if not settings.gemini_api_key:
        raise RuntimeError(
            "未配置 Google AI Studio 密钥，请在 backend/.env 中填写 GEMINI_API_KEY"
        )

    model_id = (model_override or settings.gemini_music_model).strip() or "lyria-3.5"
    if on_progress:
        on_progress(35, "正在构思旋律与歌词编排...")

    full_input = build_lyria_input(
        mode=mode,
        prompt=prompt,
        style_tags=style_tags,
        lyrics=lyrics,
        instrumental=instrumental,
    )

    url = f"{settings.gemini_api_base_url.rstrip('/')}/v1beta/interactions"
    headers = {
        "Content-Type": "application/json",
        "x-goog-api-key": settings.gemini_api_key,
        "Api-Revision": settings.gemini_api_revision,
    }
    body: dict[str, Any] = {
        "model": model_id,
        "input": full_input,
    }

    with httpx.Client(timeout=240.0) as client:
        resp = client.post(url, headers=headers, json=body)
        if resp.status_code >= 400:
            try:
                err_json = resp.json()
                err_msg = err_json.get("error", {}).get("message") or str(err_json)
            except Exception:
                err_msg = resp.text[:400]
            print(f"[music-upstream-error] HTTP {resp.status_code}: {err_msg}", flush=True)
            if "safety" in err_msg.lower() or "blocked" in err_msg.lower():
                raise RuntimeError("内容未通过安全过滤，请调整描述措辞（避免真实艺人姓名或敏感词）后重试")
            raise RuntimeError("音乐生成服务暂时繁忙，请稍后重试")

        data = resp.json()

    if on_progress:
        on_progress(82, "正在进行人声合成与母带混音...")

    audio_b64, mime_type, text_blocks = _extract_audio_and_text(data)
    if not audio_b64:
        raise RuntimeError("未能生成有效音频（可能触发安全过滤），请调整描述后重试")

    ext = "wav" if "wav" in mime_type.lower() else "mp3"
    output_dir.mkdir(parents=True, exist_ok=True)
    out_path = output_dir / f"song.{ext}"
    out_path.write_bytes(base64.b64decode(audio_b64))

    returned_lyrics = "\n\n".join(text_blocks).strip()
    if instrumental and (not returned_lyrics or all(line.strip().startswith("[[") for line in returned_lyrics.splitlines() if line.strip())):
        final_lyrics = "(纯器乐伴奏，无人声歌词)"
    else:
        final_lyrics = returned_lyrics or lyrics or "(由 AI 自动生成)"
    return out_path, ext, final_lyrics
