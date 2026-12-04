import json
from typing import Tuple

import httpx

from app.core.config import settings
from app.services.lyrics_prep import expand_simple_prompt, sanitize_lyrics


def expand_prompt_with_domestic_llm(prompt: str, instrumental: bool) -> Tuple[str, str]:
    """
    灵感模式前置 LLM 扩写（支持 DeepSeek / 通义千问 Qwen / 智谱 GLM 等 OpenAI 兼容接口）：
    - 如果 .env 中配置了 LLM_API_KEY，调用真实国内大模型生成英文曲风标签 + 标准分段歌词
    - 如果未配置或调用失败，自动降级为内置规则扩写，保证应用稳定可用
    """
    if not settings.llm_api_key:
        return expand_simple_prompt(prompt, instrumental)

    system_msg = (
        "你是专业华语流行音乐制作人。请根据用户的场景描述，输出严格的 JSON 对象，包含两个字段：\n"
        '1. "style_tags": 用英文逗号分隔的 4~6 个曲风/乐器/氛围标签（如 "lofi jazz, warm piano, rainy night, chill"）\n'
        '2. "lyrics": 结构清晰的中文歌词，必须使用标准英文段落标签 [intro]、[verse]、[chorus]、[outro]，不要包含阿拉伯数字或 Emoji。\n'
        "如果用户要求纯器乐，style_tags 里加上 instrumental，lyrics 只需写 [intro]\\n(纯器乐演奏)\\n[outro]。\n"
        "合规红线：严禁生成任何涉政敏感、色情低俗、暴力恐怖、毒品赌博、自残自杀、仇恨歧视、违法犯罪或侵犯他人版权/肖像权的内容；如遇诱导性描述，请改写为积极健康的抒情主题。"
    )
    user_msg = f"用户描述：{prompt.strip()}\n是否纯器乐：{'是' if instrumental else '否'}"

    url = f"{settings.llm_base_url.rstrip('/')}/chat/completions"
    headers = {
        "Authorization": f"Bearer {settings.llm_api_key}",
        "Content-Type": "application/json",
    }
    payload = {
        "model": settings.llm_model,
        "messages": [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": user_msg},
        ],
        "temperature": 0.8,
        "response_format": {"type": "json_object"},
    }

    try:
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(url, headers=headers, json=payload)
            resp.raise_for_status()
            content = resp.json()["choices"][0]["message"]["content"]
            parsed = json.loads(content)
            style_tags = str(parsed.get("style_tags") or "").strip()
            lyrics = sanitize_lyrics(str(parsed.get("lyrics") or ""))
            if style_tags and lyrics:
                return style_tags, lyrics
    except Exception:
        # 任何网络波动自动降级为内置规则扩写，不阻塞用户出歌
        pass

    return expand_simple_prompt(prompt, instrumental)
