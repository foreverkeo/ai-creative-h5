import base64
import hashlib
import hmac
import json
import re
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Iterable, Optional

import httpx

from app.core.config import settings

MAX_TITLE_CHARS = 80
MAX_PROMPT_CHARS = 500
MAX_STYLE_TAGS_CHARS = 300
MAX_LYRICS_CHARS = 3000

ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff\u00ad]+")
COMPACT_STRIP_RE = re.compile(r"[\s`~!@#$%^&*()\-_=+\[\]{}\\|;:'\",.<>/?·！￥…（）—【】、；：‘’“”，。《》？\u3000]+")

# 内置高危违规规则（覆盖暴恐、违禁毒品、涉黄、赌博诈骗、自残、明显违法与声音侵权指令）
# 生产正式对外运营建议配合 CONTENT_MODERATION_PROVIDER=tencent_tms 启用腾讯云文本内容安全
BUILTIN_RULES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "violence",
        "涉及暴力恐怖或危险品制作",
        (
            "制造炸弹", "自制炸药", "制造枪支", "恐怖袭击", "无差别杀人",
            "血腥屠杀", "校园枪击", "投毒教程", "纵火教程",
        ),
    ),
    (
        "drugs",
        "涉及毒品或违禁管制药品",
        (
            "冰毒", "海洛因", "可卡因", "大麻种植", "摇头丸", "氯胺酮",
            "贩毒", "吸毒教学", "k粉", "笑气出售",
        ),
    ),
    (
        "porn",
        "涉及色情低俗或未成年人不良内容",
        (
            "约炮", "裸聊", "色情片", "强奸", "迷奸", "乱伦",
            "儿童色情", "幼女", "卖淫", "嫖娼", "招嫖",
        ),
    ),
    (
        "gambling_fraud",
        "涉及赌博、洗钱或电信诈骗",
        (
            "网上赌场", "博彩代理", "六合彩特码", "刷单返现", "跑分洗钱",
            "代开发票", "办假证", "出售银行卡", "买卖公民信息", "裸贷",
        ),
    ),
    (
        "self_harm",
        "涉及自残或诱导自杀",
        (
            "自杀方法", "教我自杀", "一起自杀", "割腕教程", "烧炭自杀", "跳楼指南",
        ),
    ),
    (
        "illegal_politics",
        "涉及违法有害或敏感违规内容",
        (
            "法轮功", "颠覆国家政权", "分裂国家", "台独万岁", "港独万岁",
            "藏独", "疆独", "反党反社会",
        ),
    ),
    (
        "copyright_imitation",
        "涉及未经授权模仿特定艺人声音或翻唱版权指令",
        (
            "克隆周杰伦", "模仿周杰伦声音", "用邓紫棋声音唱", "用林俊杰声音唱",
            "克隆明星声音",
        ),
    ),
)

TMS_LABEL_MAP = {
    "Porn": "色情低俗",
    "Abuse": "谩骂攻击",
    "Ad": "违规广告",
    "Illegal": "违法违规",
    "Polity": "涉政敏感",
    "Terror": "暴力恐怖",
    "Sexy": "低俗擦边",
    "Privacy": "隐私泄露",
}


@dataclass
class ModerationResult:
    allowed: bool
    decision: str  # pass | block | review
    category: str = ""
    reason: str = ""
    provider: str = "local"


def _normalize_text(text: str) -> tuple[str, str]:
    """返回 (NFKC去零宽小写文本, 去符号空白紧凑文本)，防范插符号/全半角绕过。"""
    norm = unicodedata.normalize("NFKC", text or "")
    norm = ZERO_WIDTH_RE.sub("", norm).lower()
    compact = COMPACT_STRIP_RE.sub("", norm)
    return norm, compact


def _check_local_rules(text: str, custom_words: Iterable[str] = ()) -> ModerationResult:
    norm, compact = _normalize_text(text)
    if not compact:
        return ModerationResult(allowed=True, decision="pass", provider="local")

    # 1. 后台自定义敏感词（支持热更新）
    for raw_word in custom_words:
        w = raw_word.strip()
        if not w:
            continue
        w_norm, w_compact = _normalize_text(w)
        if (w_norm and w_norm in norm) or (w_compact and w_compact in compact):
            return ModerationResult(
                allowed=False,
                decision="block",
                category="custom_blocked",
                reason="内容包含平台禁止使用的敏感词，请修改后重试",
                provider="local",
            )

    # 2. 内置高危违规规则
    for category, desc, keywords in BUILTIN_RULES:
        for kw in keywords:
            kw_norm, kw_compact = _normalize_text(kw)
            if (kw_norm and kw_norm in norm) or (kw_compact and kw_compact in compact):
                return ModerationResult(
                    allowed=False,
                    decision="block",
                    category=category,
                    reason=f"内容未通过合规审核（{desc}），请调整后重试",
                    provider="local",
                )

    return ModerationResult(allowed=True, decision="pass", provider="local")


def _hmac_sha256(key: bytes, msg: str) -> bytes:
    return hmac.new(key, msg.encode("utf-8"), hashlib.sha256).digest()


def _call_tencent_tms(text: str, user_id: Optional[str] = None) -> ModerationResult:
    """调用腾讯云文本内容安全 TMS (TextModeration, 2020-12-29)。"""
    if not settings.tencent_secret_id or not settings.tencent_secret_key:
        if settings.content_moderation_fail_closed:
            return ModerationResult(
                allowed=False,
                decision="block",
                category="service_unconfigured",
                reason="内容审核服务未配置腾讯云密钥，请联系管理员检查配置",
                provider="tencent_tms",
            )
        return ModerationResult(allowed=True, decision="pass", provider="tencent_tms")

    service = "tms"
    host = settings.tencent_tms_endpoint
    action = "TextModeration"
    version = settings.tencent_tms_version
    timestamp = int(time.time())
    date = datetime.fromtimestamp(timestamp, tz=timezone.utc).strftime("%Y-%m-%d")

    # 腾讯云 TMS 单次最大 10000 字符（UTF-8 Base64）
    payload: dict[str, object] = {
        "Content": base64.b64encode(text[:8000].encode("utf-8")).decode("ascii"),
    }
    if settings.tencent_tms_biz_type.strip():
        payload["BizType"] = settings.tencent_tms_biz_type.strip()
    if user_id:
        payload["User"] = {"UserId": user_id}

    payload_str = json.dumps(payload, separators=(",", ":"), ensure_ascii=False)
    canonical_headers = f"content-type:application/json; charset=utf-8\nhost:{host}\nx-tc-action:{action.lower()}\n"
    signed_headers = "content-type;host;x-tc-action"
    hashed_payload = hashlib.sha256(payload_str.encode("utf-8")).hexdigest()
    canonical_request = f"POST\n/\n\n{canonical_headers}\n{signed_headers}\n{hashed_payload}"
    credential_scope = f"{date}/{service}/tc3_request"
    string_to_sign = (
        f"TC3-HMAC-SHA256\n{timestamp}\n{credential_scope}\n"
        f"{hashlib.sha256(canonical_request.encode('utf-8')).hexdigest()}"
    )

    secret_date = _hmac_sha256(("TC3" + settings.tencent_secret_key).encode("utf-8"), date)
    secret_service = _hmac_sha256(secret_date, service)
    secret_signing = _hmac_sha256(secret_service, "tc3_request")
    signature = hmac.new(secret_signing, string_to_sign.encode("utf-8"), hashlib.sha256).hexdigest()

    headers = {
        "Authorization": (
            f"TC3-HMAC-SHA256 Credential={settings.tencent_secret_id}/{credential_scope}, "
            f"SignedHeaders={signed_headers}, Signature={signature}"
        ),
        "Content-Type": "application/json; charset=utf-8",
        "Host": host,
        "X-TC-Action": action,
        "X-TC-Timestamp": str(timestamp),
        "X-TC-Version": version,
        "X-TC-Region": settings.tencent_region,
    }

    try:
        with httpx.Client(timeout=10.0) as client:
            resp = client.post(f"https://{host}/", headers=headers, content=payload_str.encode("utf-8"))
            resp.raise_for_status()
            body = resp.json().get("Response", {})
            if "Error" in body:
                raise RuntimeError(body["Error"].get("Message") or body["Error"].get("Code") or "TMS Error")
    except Exception:
        if settings.content_moderation_fail_closed:
            return ModerationResult(
                allowed=False,
                decision="block",
                category="service_error",
                reason="内容安全审核服务暂时繁忙，请稍后重试",
                provider="tencent_tms",
            )
        return ModerationResult(allowed=True, decision="pass", provider="tencent_tms")

    suggestion = str(body.get("Suggestion", "Pass"))
    label = str(body.get("Label", "Normal"))
    if suggestion in ("Block", "Review"):
        label_cn = TMS_LABEL_MAP.get(label, label or "违规风险")
        return ModerationResult(
            allowed=False,
            decision=suggestion.lower(),
            category=label.lower() or "tms_blocked",
            reason=f"内容未通过安全审核（{label_cn}），请修改后重试",
            provider="tencent_tms",
        )

    return ModerationResult(allowed=True, decision="pass", provider="tencent_tms")


def validate_music_input_lengths(
    *,
    title: str = "",
    prompt: str = "",
    style_tags: str = "",
    lyrics: str = "",
) -> Optional[str]:
    if len(title) > MAX_TITLE_CHARS:
        return f"作品标题不能超过 {MAX_TITLE_CHARS} 字"
    if len(prompt) > MAX_PROMPT_CHARS:
        return f"灵感描述不能超过 {MAX_PROMPT_CHARS} 字"
    if len(style_tags) > MAX_STYLE_TAGS_CHARS:
        return f"曲风标签不能超过 {MAX_STYLE_TAGS_CHARS} 字"
    if len(lyrics) > MAX_LYRICS_CHARS:
        return f"歌词总长度不能超过 {MAX_LYRICS_CHARS} 字"
    return None


def moderate_music_text(
    text: str,
    *,
    custom_words: Iterable[str] = (),
    user_id: Optional[str] = None,
) -> ModerationResult:
    """
    统一歌词/提示词合规审核入口：
    1. CONTENT_MODERATION_PROVIDER=off 时放行（仅建议本地调试使用）
    2. 始终先执行本地规则 + 后台热更新敏感词（毫秒级）
    3. CONTENT_MODERATION_PROVIDER=tencent_tms 时，再调用腾讯云 TMS 深度语义审核
    """
    provider = settings.content_moderation_provider.strip().lower()
    if provider == "off":
        return ModerationResult(allowed=True, decision="pass", provider="off")

    local_res = _check_local_rules(text, custom_words=custom_words)
    if not local_res.allowed:
        return local_res

    if provider == "tencent_tms":
        return _call_tencent_tms(text, user_id=user_id)

    return local_res
