import base64
from pathlib import Path
from typing import Any, Callable, Optional, Tuple

import httpx

from app.core.config import settings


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
        on_progress(35, f"正在调用 Google AI Studio ({model_id}) 创作歌曲...")

    # 按 Google Lyria 3.5 最佳实践构造输入：灵感模式直传自然语言，定制模式将风格与歌词清晰分离
    if mode == "simple":
        base_prompt = prompt.strip() or "一首温暖治愈的轻流行歌曲"
        if instrumental:
            full_input = f"{base_prompt}\n\nInstrumental track only, no vocals."
        else:
            full_input = base_prompt
    else:
        style_part = style_tags.strip() or "pop, melodic"
        if instrumental:
            full_input = f"Style: {style_part}\n\nInstrumental track only, no vocals."
        else:
            full_input = f"Style: {style_part}\n\nLyrics:\n{lyrics.strip()}"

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
    # 官方文档：lyria-3.5 支持通过 response_format 请求无损 WAV
    if audio_format == "wav" and model_id == "lyria-3.5":
        body["response_format"] = {"mime_type": "audio/wav"}

    with httpx.Client(timeout=240.0) as client:
        resp = client.post(url, headers=headers, json=body)
        if resp.status_code >= 400:
            try:
                err_json = resp.json()
                err_msg = err_json.get("error", {}).get("message") or str(err_json)
            except Exception:
                err_msg = resp.text[:400]
            if "safety" in err_msg.lower() or "blocked" in err_msg.lower():
                raise RuntimeError("提示词或歌词触发了 Google 安全过滤，请调整措辞（避免真实艺人姓名或敏感词）后重试")
            raise RuntimeError(f"Google Lyria 接口报错 (HTTP {resp.status_code}): {err_msg}")

        data = resp.json()

    if on_progress:
        on_progress(82, "正在解析 Google Lyria 返回的音频与歌词...")

    audio_b64, mime_type, text_blocks = _extract_audio_and_text(data)
    if not audio_b64:
        raise RuntimeError("Google Lyria 未返回音频内容（可能触发安全过滤），请调整提示词后重试")

    ext = "wav" if "wav" in mime_type.lower() else "mp3"
    output_dir.mkdir(parents=True, exist_ok=True)
    out_path = output_dir / f"song.{ext}"
    out_path.write_bytes(base64.b64decode(audio_b64))

    returned_lyrics = "\n\n".join(text_blocks).strip()
    final_lyrics = returned_lyrics or lyrics or "(由 Google Lyria 自动生成)"
    return out_path, ext, final_lyrics
