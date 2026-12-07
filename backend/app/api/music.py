import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Request
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import (
    acquire_music_pass,
    complete_music_pass,
    create_task,
    get_custom_blocked_words,
    get_music_pass,
    get_task,
    record_moderation_log,
    release_music_pass,
    update_task,
)
from app.core.security import decode_access_token
from app.services.content_moderation import moderate_music_text, validate_music_input_lengths
from app.services.mock_generators import generate_mock_wav
from app.services.providers.domestic_llm import expand_prompt_with_domestic_llm
from app.services.providers.google_lyria import generate_with_google_lyria
from app.services.providers.minimax_music import generate_with_minimax_music

router = APIRouter(prefix="/api/v1/music", tags=["music"])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()


class MusicTaskRequest(BaseModel):
    code: str = Field(..., min_length=4, max_length=40, description="单曲兑换码")
    prompt: str = Field("", description="一句话创作灵感描述")
    instrumental: bool = Field(False, description="是否生成纯器乐")
    audio_format: Literal["mp3", "wav"] = Field("mp3", description="音频输出格式：mp3 或 wav")
    title: Optional[str] = Field(None, description="可选作品标题")


def _try_transcode_mp3(wav_path: Path, mp3_path: Path) -> bool:
    if not shutil.which("ffmpeg"):
        return False
    res = subprocess.run(
        ["ffmpeg", "-y", "-i", str(wav_path), "-b:a", "192k", str(mp3_path)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    return res.returncode == 0 and mp3_path.exists()


def _sanitize_task_for_public(task: dict) -> dict:
    cleaned = dict(task)
    if isinstance(cleaned.get("result"), dict):
        cleaned["result"] = {k: v for k, v in cleaned["result"].items() if k != "provider"}
    if isinstance(cleaned.get("input"), dict):
        cleaned["input"] = {k: v for k, v in cleaned["input"].items() if k != "provider"}
    return cleaned


def _run_music_pipeline(task_id: str, req: MusicTaskRequest, title: str, code: str) -> None:
    """后台异步音乐生成流水线（仅灵感模式 + 约 3.5 分钟完整歌曲，含 AI 输出二次审核，失败自动释放兑换码）"""
    try:
        provider = settings.music_provider.lower()
        output_dir = STORAGE_ROOT / "outputs" / task_id
        custom_words = get_custom_blocked_words()
        audit_actor = f"code:{code}"

        if provider == "google_lyria":
            update_task(task_id, status="preprocessing", progress=15, stage_label="正在解析创作灵感...")
            final_style = req.prompt.strip()
            final_lyrics = ""
        else:
            update_task(task_id, status="preprocessing", progress=18, stage_label="正在构思旋律与歌词...")
            final_style, final_lyrics = expand_prompt_with_domestic_llm(req.prompt, req.instrumental)
            if not req.instrumental and final_lyrics:
                ai_check = moderate_music_text(final_lyrics, custom_words=custom_words, user_id=audit_actor)
                if not ai_check.allowed:
                    record_moderation_log(
                        user_id=audit_actor,
                        app_type="music",
                        stage="ai_output",
                        provider=ai_check.provider,
                        decision=ai_check.decision,
                        category=ai_check.category,
                        reason=ai_check.reason,
                        excerpt=final_lyrics,
                        task_id=task_id,
                    )
                    raise RuntimeError(f"生成歌词未通过合规审核：{ai_check.reason}")

        if provider == "google_lyria":
            def on_progress(pct: int, label: str) -> None:
                status = "generating" if pct < 80 else "postprocessing"
                update_task(task_id, status=status, progress=pct, stage_label=label)

            audio_path, fmt, lyria_lyrics = generate_with_google_lyria(
                mode="simple",
                prompt=req.prompt,
                style_tags=final_style,
                lyrics=final_lyrics,
                instrumental=req.instrumental,
                output_dir=output_dir,
                model_override="lyria-3.5",
                audio_format=req.audio_format,
                on_progress=on_progress,
            )
            if lyria_lyrics:
                ai_check = moderate_music_text(lyria_lyrics, custom_words=custom_words, user_id=audit_actor)
                if not ai_check.allowed:
                    shutil.rmtree(output_dir, ignore_errors=True)
                    record_moderation_log(
                        user_id=audit_actor,
                        app_type="music",
                        stage="ai_output",
                        provider=ai_check.provider,
                        decision=ai_check.decision,
                        category=ai_check.category,
                        reason=ai_check.reason,
                        excerpt=lyria_lyrics,
                        task_id=task_id,
                    )
                    raise RuntimeError(f"生成歌词未通过合规审核，已拦截并退回兑换码：{ai_check.reason}")
                final_lyrics = lyria_lyrics

            rel_audio = f"outputs/{task_id}/{audio_path.name}"
            preview_url = f"/api/v1/files/{rel_audio}"
            lossless_url = preview_url
            preview_format = fmt
        elif provider == "minimax":
            def on_progress(pct: int, label: str) -> None:
                status = "generating" if pct < 80 else "postprocessing"
                update_task(task_id, status=status, progress=pct, stage_label=label)

            audio_path, fmt = generate_with_minimax_music(
                prompt=final_style,
                lyrics=final_lyrics,
                instrumental=req.instrumental,
                output_dir=output_dir,
                on_progress=on_progress,
            )
            rel_audio = f"outputs/{task_id}/{audio_path.name}"
            preview_url = f"/api/v1/files/{rel_audio}"
            lossless_url = preview_url
            preview_format = fmt
        else:
            update_task(task_id, status="generating", progress=55, stage_label="正在编曲与人声合成...")
            time.sleep(1.8)

            update_task(task_id, status="postprocessing", progress=85, stage_label="正在进行音频母带处理...")
            wav_rel = f"outputs/{task_id}/song.wav"
            wav_path = STORAGE_ROOT / wav_rel
            generate_mock_wav(wav_path, style_tags=final_style)

            mp3_rel = f"outputs/{task_id}/song.mp3"
            mp3_path = STORAGE_ROOT / mp3_rel
            has_mp3 = _try_transcode_mp3(wav_path, mp3_path)
            time.sleep(0.6)

            if req.audio_format == "wav":
                preview_url = f"/api/v1/files/{wav_rel}"
                lossless_url = preview_url
                preview_format = "wav"
            else:
                preview_url = f"/api/v1/files/{mp3_rel}" if has_mp3 else f"/api/v1/files/{wav_rel}"
                lossless_url = f"/api/v1/files/{wav_rel}"
                preview_format = "mp3" if has_mp3 else "wav"

        update_task(
            task_id,
            status="succeeded",
            progress=100,
            stage_label="音乐生成完成",
            result={
                "title": title,
                "preview_url": preview_url,
                "lossless_url": lossless_url,
                "preview_format": preview_format,
                "style_tags": final_style,
                "lyrics": final_lyrics,
                "instrumental": req.instrumental,
            },
        )
        complete_music_pass(code, task_id)
    except Exception as exc:
        update_task(task_id, status="failed", stage_label="生成失败", error=str(exc))
        release_music_pass(code, task_id)


@router.get("/pass/{code}")
def check_music_pass(code: str):
    """免登录校验单曲兑换码状态，并返回已关联的任务/音频信息（仅查询不核销）。"""
    info = get_music_pass(code)
    if not info:
        raise HTTPException(status_code=404, detail="兑换码不存在，请核对链接或兑换码是否正确")
    return {
        **info,
        "retention_days": settings.music_asset_retention_days,
    }


@router.post("/tasks", status_code=202)
def create_music_task(
    payload: MusicTaskRequest,
    background_tasks: BackgroundTasks,
):
    norm_code = payload.code.strip().upper()
    if not payload.prompt.strip():
        raise HTTPException(status_code=400, detail="请输入你想要的歌曲灵感或场景描述")

    # 1. 输入长度与内容合规前置审核（在锁定兑换码前执行，违规不废码）
    length_err = validate_music_input_lengths(
        title=(payload.title or "").strip(),
        prompt=payload.prompt,
    )
    if length_err:
        raise HTTPException(status_code=400, detail=length_err)

    combined_input = "\n".join(
        part.strip()
        for part in (payload.title or "", payload.prompt)
        if part and part.strip()
    )
    if combined_input:
        audit_actor = f"code:{norm_code}"
        mod_res = moderate_music_text(
            combined_input,
            custom_words=get_custom_blocked_words(),
            user_id=audit_actor,
        )
        if not mod_res.allowed:
            record_moderation_log(
                user_id=audit_actor,
                app_type="music",
                stage="input",
                provider=mod_res.provider,
                decision=mod_res.decision,
                category=mod_res.category,
                reason=mod_res.reason,
                excerpt=combined_input,
            )
            raise HTTPException(status_code=400, detail=mod_res.reason)

    task_id = f"mus_{uuid.uuid4().hex[:10]}"

    # 2. 原子锁定单曲兑换码（防止并发重复提交）
    try:
        acquire_music_pass(norm_code, task_id)
    except ValueError as exc:
        msg = str(exc)
        detail = msg.split(":", 1)[1] if ":" in msg else msg
        status_code = 404 if msg.startswith("CODE_NOT_FOUND") else 400
        raise HTTPException(status_code=status_code, detail=detail) from exc

    title = (payload.title or "").strip() or payload.prompt.strip()[:16] or "AI 原创歌曲"
    sub_type = "instrumental" if payload.instrumental else "vocal"

    task = create_task(
        task_id=task_id,
        task_type="music",
        input_payload={
            "title": title,
            "mode": "simple",
            "prompt": payload.prompt.strip(),
            "instrumental": payload.instrumental,
            "audio_format": payload.audio_format,
            "sub_type": sub_type,
        },
        stage_label="正在解析创作灵感...",
        sub_type=sub_type,
        redeem_code=norm_code,
    )

    background_tasks.add_task(_run_music_pipeline, task_id, payload, title, norm_code)

    return {
        "task_id": task["task_id"],
        "status": task["status"],
        "stage_label": task["stage_label"],
        "sub_type": sub_type,
        "code": norm_code,
    }


@router.get("/tasks/{task_id}")
def get_music_task(
    task_id: str,
    request: Request,
    code: Optional[str] = Query(None, description="单曲兑换码"),
):
    task = get_task(task_id)
    if not task or task.get("type") != "music":
        raise HTTPException(status_code=404, detail="任务不存在")

    is_admin = False
    auth_header = request.headers.get("Authorization", "")
    if auth_header.startswith("Bearer "):
        token_payload = decode_access_token(auth_header[7:].strip())
        if token_payload and token_payload.get("role") == "admin":
            is_admin = True

    if not is_admin:
        norm_code = (code or "").strip().upper()
        if not norm_code or task.get("redeem_code") != norm_code:
            raise HTTPException(status_code=403, detail="无权查看该任务，请通过有效的兑换码链接访问")

    return _sanitize_task_for_public(task)
