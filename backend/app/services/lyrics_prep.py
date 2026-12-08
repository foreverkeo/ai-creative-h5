import re
from typing import Tuple

# 中文/全角结构标签映射为音乐模型认可的标准英文标签
METATAG_MAP = {
    "前奏": "intro",
    "引子": "intro",
    "主歌": "verse",
    "副歌": "chorus",
    "高潮": "chorus",
    "桥段": "bridge",
    "过渡": "bridge",
    "间奏": "instrumental",
    "尾奏": "outro",
    "结尾": "outro",
    "说唱": "rap",
}

DIGIT_MAP = {
    "0": "零",
    "1": "一",
    "2": "二",
    "3": "三",
    "4": "四",
    "5": "五",
    "6": "六",
    "7": "七",
    "8": "八",
    "9": "九",
}

EMOJI_PATTERN = re.compile(
    "["
    "\U0001F300-\U0001FAFF"
    "\U00002700-\U000027BF"
    "\U00002600-\U000026FF"
    "]+",
    flags=re.UNICODE,
)

MANDARIN_VOCAL_HINTS = (
    "Mandarin Chinese vocals, native Mandarin pronunciation, crisp enunciation, clear diction"
)
CJK_CHAR_RE = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")


def contains_chinese(text: str) -> bool:
    """判断文本中是否包含中文汉字。"""
    return bool(text and CJK_CHAR_RE.search(text))


def inject_mandarin_vocal_hints(prompt: str, *, instrumental: bool = False) -> str:
    """当输入提示词包含中文且非纯器乐模式时，自动在头部注入标准国语人声发音提示。"""
    cleaned = (prompt or "").strip()
    if instrumental or not cleaned or not contains_chinese(cleaned):
        return cleaned
    if MANDARIN_VOCAL_HINTS.lower() in cleaned.lower():
        return cleaned
    return f"{MANDARIN_VOCAL_HINTS}. {cleaned}"


def _normalize_chinese_numbers(text: str) -> str:
    """将常见阿拉伯数字和百分比转为更适合中文演唱的汉字读法"""
    # 先处理百分比，例如 100% -> 百分之百, 50% -> 百分之五十
    def replace_percent(match: re.Match[str]) -> str:
        num = match.group(1)
        if num == "100":
            return "百分之百"
        return "百分之" + "".join(DIGIT_MAP.get(ch, ch) for ch in num)

    text = re.sub(r"(\d+)%", replace_percent, text)

    # 再处理四位年份或连续数字（逐位转汉字，避免模型吞字）
    def replace_digits(match: re.Match[str]) -> str:
        num = match.group(0)
        return "".join(DIGIT_MAP.get(ch, ch) for ch in num)

    return re.sub(r"\d+", replace_digits, text)


def sanitize_lyrics(raw_lyrics: str) -> str:
    """清洗歌词结构标签、过滤 Emoji，并对中文数字做归一化"""
    if not raw_lyrics:
        return ""

    cleaned = EMOJI_PATTERN.sub("", raw_lyrics)

    # 将【副歌】、（前奏）、［主歌］等统一替换为 [chorus] / [intro] / [verse]
    def replace_tag(match: re.Match[str]) -> str:
        inner = match.group(1).strip()
        lower = inner.lower()
        for cn, en in METATAG_MAP.items():
            if cn in inner:
                return f"[{en}]"
        if lower in {"intro", "verse", "chorus", "bridge", "outro", "instrumental", "rap"}:
            return f"[{lower}]"
        return match.group(0)

    cleaned = re.sub(r"[【\[（(［]\s*([^】\]）)］]{1,20})\s*[】\]）)］]", replace_tag, cleaned)
    cleaned = _normalize_chinese_numbers(cleaned)
    return cleaned.strip()


def expand_simple_prompt(prompt: str, instrumental: bool) -> Tuple[str, str]:
    """
    灵感模式扩写（Mock 版）：
    第 4 步可替换为真实 DeepSeek / Qwen / Ollama LLM 调用。
    """
    text = prompt.strip() or "治愈系夏日微风轻音乐"

    # 根据关键词挑选匹配的英文曲风标签
    tags = ["melodic", "high quality", "warm mix"]
    if any(k in text for k in ["爵士", "咖啡", "雨夜", "慵懒"]):
        tags = ["lofi jazz", "warm piano", "rainy night", "chill", "vinyl texture"]
    elif any(k in text for k in ["摇滚", "燃", "热血", "电吉他"]):
        tags = ["pop rock", "electric guitar", "energetic drums", "anthemic"]
    elif any(k in text for k in ["古风", "江湖", "笛", "古筝"]):
        tags = ["chinese traditional", "guzheng", "bamboo flute", "cinematic"]
    elif any(k in text for k in ["电子", "赛博", "舞曲", "EDM"]):
        tags = ["synthwave", "electronic", "punchy bass", "neon vibes"]
    elif any(k in text for k in ["民谣", "夏天", "校园", "青春"]):
        tags = ["indie folk", "acoustic guitar", "soft vocal", "nostalgic"]

    if instrumental:
        tags.append("instrumental only")
        return ", ".join(tags), "[intro]\n(纯器乐演奏，无人声)\n\n[outro]"

    tags.append("clear vocal")
    lyrics = (
        f"[intro]\n"
        f"\n"
        f"[verse]\n"
        f"窗外微风轻轻吹过，把关于「{text[:16]}」的画面点亮\n"
        f"街角灯光慢慢散开，旋律顺着心跳悄悄流淌\n"
        f"\n"
        f"[chorus]\n"
        f"就让这一刻停在耳边，所有烦恼都随音符消散\n"
        f"穿过人海和星光，唱出心里最温柔的向往\n"
        f"\n"
        f"[outro]\n"
        f"余音缓缓落下，留下温暖的回响"
    )
    return ", ".join(tags), sanitize_lyrics(lyrics)
