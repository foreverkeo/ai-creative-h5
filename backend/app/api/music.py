import shutil
import subprocess
import time
import uuid
from pathlib import Path
from typing import Literal, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field

from app.core.config import settings
from app.core.database import (
    consume_quota_for_task,
    create_task,
    get_custom_blocked_words,
    get_task,
    micro_to_units,
    record_moderation_log,
    refund_task_quota,
    update_task,
)
from app.core.deps import get_current_user
from app.services.content_moderation import moderate_music_text, validate_music_input_lengths
from app.services.lyrics_prep import sanitize_lyrics
from app.services.mock_generators import generate_mock_wav
from app.services.providers.domestic_llm import expand_prompt_with_domestic_llm
from app.services.providers.google_lyria import generate_with_google_lyria
from app.services.providers.minimax_music import generate_with_minimax_music

router = APIRouter(prefix="/api/v1/music", tags=["music"])

STORAGE_ROOT = (Path(__file__).resolve().parents[2] / "storage").resolve()


class MusicTaskRequest(BaseModel):
    mode: Literal["simple", "custom"] = Field("simple", description="simple=灵感模式, custom=歌词定制模式")
    prompt: str = Field("", description="灵感模式的一句话描述")
    instrumental: bool = Field(False, description="是否生成纯器乐")
    style_tags: str = Field("", description="定制模式的英文曲风标签")
    lyrics: str = Field("", description="定制模式的分段歌词")
    title: Optional[str] = Field(None, description="可选作品标题")
    model_variant: Optional[Literal["clip", "full"]] = Field(
        None, description="clip=30秒快速片段 (lyria-3-clip-preview), full=完整歌曲 (lyria-3.5)"
    )
    audio_format: Literal["mp3", "wav"] = Field("mp3", description="音频输出格式：mp3 或 wav（仅完整歌曲支持 wav）")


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


def _run_music_pipeline(task_id: str, req: MusicTaskRequest, title: str, user_id: str) -> None:
    """后台异步音乐生成流水线：支持 Google Lyria 3.5 / MiniMax / Mock 模式，含 AI 输出歌词二次合规审核"""
    try:
        provider = settings.music_provider.lower()
        output_dir = STORAGE_ROOT / "outputs" / task_id
        custom_words = get_custom_blocked_words()

        if provider == "google_lyria" and req.mode == "simple":
            # Lyria 3.5 原生内置多语种作词与曲式结构推理，直传用户自然语言效果更自然
            update_task(task_id, status="preprocessing", progress=15, stage_label="准备提示词并连接 Google Lyria...")
            final_style = req.prompt.strip()
            final_lyrics = ""
        else:
            update_task(task_id, status="preprocessing", progress=18, stage_label="正在润色曲风与清洗中文歌词标签...")
            if req.mode == "simple":
                final_style, final_lyrics = expand_prompt_with_domestic_llm(req.prompt, req.instrumental)
                # AI 扩写歌词产出后，先审后唱，避免违规歌词进入音频合成
                if not req.instrumental and final_lyrics:
                    ai_check = moderate_music_text(final_lyrics, custom_words=custom_words, user_id=user_id)
                    if not ai_check.allowed:
                        record_moderation_log(
                            user_id=user_id,
                            app_type="music",
                            stage="ai_output",
                            provider=ai_check.provider,
                            decision=ai_check.decision,
                            category=ai_check.category,
                            reason=ai_check.reason,
                            excerpt=final_lyrics,
                            task_id=task_id,
                        )
                        raise RuntimeError(f"AI 生成歌词未通过合规审核：{ai_check.reason}")
            else:
                final_style = req.style_tags.strip() or "pop, melodic"
                if req.instrumental and "instrumental" not in final_style.lower():
                    final_style = f"{final_style}, instrumental"
                final_lyrics = (
                    "[intro]\n(纯器乐演奏)\n[outro]"
                    if req.instrumental
                    else sanitize_lyrics(req.lyrics)
                )

        if provider == "google_lyria":
            def on_progress(pct: int, label: str) -> None:
                status = "generating" if pct < 80 else "postprocessing"
                update_task(task_id, status=status, progress=pct, stage_label=label)

            model_override = None
            if req.model_variant == "clip":
                model_override = "lyria-3-clip-preview"
            elif req.model_variant == "full":
                model_override = "lyria-3.5"

            audio_path, fmt, lyria_lyrics = generate_with_google_lyria(
                mode=req.mode,
                prompt=req.prompt,
                style_tags=final_style,
                lyrics=final_lyrics,
                instrumental=req.instrumental,
                output_dir=output_dir,
                model_override=model_override,
                audio_format=req.audio_format,
                on_progress=on_progress,
            )
            if lyria_lyrics:
                # Lyria 原生生成的歌词必须二次复检；不通过则立即删除音频并退还份数
                lyria_check = moderate_music_text(lyria_lyrics, custom_words=custom_words, user_id=user_id)
                if not lyria_check.allowed:
                    shutil.rmtree(output_dir, ignore_errors=True)
                    record_moderation_log(
                        user_id=user_id,
                        app_type="music",
                        stage="ai_output",
                        provider=lyria_check.provider,
                        decision=lyria_check.decision,
                        category=lyria_check.category,
                        reason=lyria_check.reason,
                        excerpt=lyria_lyrics,
                        task_id=task_id,
                    )
                    raise RuntimeError(f"生成歌词未通过合规审核，已拦截并退还份数：{lyria_check.reason}")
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
            update_task(task_id, status="generating", progress=55, stage_label="AI 正在编曲与合成音频...")
            time.sleep(1.8)

            update_task(task_id, status="postprocessing", progress=85, stage_label="正在封装音频与准备波形流...")
            wav_rel = f"outputs/{task_id}/song.wav"
            wav_path = STORAGE_ROOT / wav_rel
            generate_mock_wav(wav_path, style_tags=final_style)

            mp3_rel = f"outputs/{task_id}/song.mp3"
            mp3_path = STORAGE_ROOT / mp3_rel
            has_mp3 = _try_transcode_mp3(wav_path, mp3_path)
            time.sleep(0.6)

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
                "provider": provider,
            },
        )
    except Exception as exc:
        update_task(task_id, status="failed", stage_label="生成失败", error=str(exc))
        refund_task_quota(task_id, f"音乐生成失败自动退还: {str(exc)[:80]}")


@router.post("/tasks", status_code=202)
def create_music_task(
    payload: MusicTaskRequest,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user),
):
    if payload.mode == "simple" and not payload.prompt.strip():
        raise HTTPException(status_code=400, detail="灵感模式下请输入场景或曲风描述")
    if payload.mode == "custom" and not payload.style_tags.strip():
        raise HTTPException(status_code=400, detail="歌词定制模式下请至少填写曲风标签")
    if payload.mode == "custom" and not payload.instrumental and not payload.lyrics.strip():
        raise HTTPException(status_code=400, detail="非纯器乐模式下请输入歌词")

    # 1. 输入长度与内容合规前置审核（在扣减份数前执行，违规不扣费、不调外部 API）
    length_err = validate_music_input_lengths(
        title=(payload.title or "").strip(),
        prompt=payload.prompt,
        style_tags=payload.style_tags,
        lyrics=payload.lyrics,
    )
    if length_err:
        raise HTTPException(status_code=400, detail=length_err)

    combined_input = "\n".join(
        part.strip()
        for part in (payload.title or "", payload.prompt, payload.style_tags, payload.lyrics)
        if part and part.strip()
    )
    if combined_input:
        mod_res = moderate_music_text(
            combined_input,
            custom_words=get_custom_blocked_words(),
            user_id=current_user["id"],
        )
        if not mod_res.allowed:
            log_info = record_moderation_log(
                user_id=current_user["id"],
                app_type="music",
                stage="input",
                provider=mod_res.provider,
                decision=mod_res.decision,
                category=mod_res.category,
                reason=mod_res.reason,
                excerpt=combined_input,
            )
            detail = mod_res.reason
            if log_info.get("auto_disabled"):
                detail += "（因多次触发违规，账户已被自动停用，请联系管理员）"
            raise HTTPException(status_code=400, detail=detail)

    task_id = f"mus_{uuid.uuid4().hex[:10]}"
    default_title = (
        payload.prompt.strip()[:14]
        if payload.mode == "simple"
        else payload.style_tags.strip()[:18]
    ) or "未命名音乐"
    title = (payload.title or "").strip() or default_title
    sub_type = "instrumental" if payload.instrumental else "vocal"
    sub_label = "纯音乐" if payload.instrumental else "带歌词"

    try:
        cost_micro, balance_after_micro = consume_quota_for_task(
            user_id=current_user["id"],
            app_type="music",
            sub_type=sub_type,
            task_id=task_id,
            remark=f"AI 音乐({sub_label})生成: {title}",
        )
    except ValueError as exc:
        msg = str(exc)
        detail = msg.split(":", 1)[1] if ":" in msg else msg
        status_code = 402 if msg.startswith("INSUFFICIENT_QUOTA") else 403
        raise HTTPException(status_code=status_code, detail=detail) from exc

    task = create_task(
        task_id=task_id,
        task_type="music",
        input_payload={
            "title": title,
            "mode": payload.mode,
            "prompt": payload.prompt,
            "instrumental": payload.instrumental,
            "sub_type": sub_type,
            "style_tags": payload.style_tags,
            "lyrics": payload.lyrics,
            "provider": settings.music_provider,
        },
        stage_label="任务已提交，排队中...",
        user_id=current_user["id"],
        sub_type=sub_type,
        cost_micro=cost_micro,
    )

    background_tasks.add_task(_run_music_pipeline, task_id, payload, title, current_user["id"])

    return {
        "task_id": task["task_id"],
        "status": task["status"],
        "stage_label": task["stage_label"],
        "sub_type": sub_type,
        "cost_units": micro_to_units(cost_micro),
        "balance_after_units": micro_to_units(balance_after_micro),
    }


@router.get("/tasks/{task_id}")
def get_music_task(task_id: str, current_user: dict = Depends(get_current_user)):
    task = get_task(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="任务不存在")
    if current_user.get("role") != "admin" and task.get("user_id") != current_user["id"]:
        raise HTTPException(status_code=403, detail="无权查看该任务")
    return task
