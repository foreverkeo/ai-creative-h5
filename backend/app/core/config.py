from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "AI 创作工坊 H5"
    debug: bool = True

    # Provider 开关：
    # - model3d_provider: mock | tencent_tokenhub | tencent_hunyuan3d
    # - music_provider:   mock | google_lyria | minimax
    model3d_provider: str = "mock"
    music_provider: str = "mock"

    # Google AI Studio (Gemini / Lyria 3.5 Text-to-Song)
    gemini_api_key: str = ""
    gemini_music_model: str = "lyria-3.5"
    gemini_api_base_url: str = "https://generativelanguage.googleapis.com"
    gemini_api_revision: str = "2026-05-20"

    # 腾讯云 TokenHub 混元生 3D（使用单个 sk-... API Key 鉴权）
    tokenhub_api_key: str = ""
    tokenhub_base_url: str = "https://tokenhub.tencentmaas.com"
    tokenhub_3d_model: str = "hy-3d-3.1"

    # 腾讯云传统 CAM 密钥版混元 3D API（SecretId + SecretKey）
    tencent_secret_id: str = ""
    tencent_secret_key: str = ""
    tencent_region: str = "ap-guangzhou"
    tencent_3d_endpoint: str = "ai3d.tencentcloudapi.com"
    tencent_3d_version: str = "2025-05-13"

    # MiniMax 音乐生成 API（国内直连）
    minimax_api_key: str = ""
    minimax_base_url: str = "https://api.minimax.cn/v1"
    minimax_music_model: str = "music-2.5"

    # 国内 LLM 灵感扩写（DeepSeek / 通义千问 / 智谱，OpenAI 兼容格式）
    llm_api_key: str = ""
    llm_base_url: str = "https://api.deepseek.com/v1"
    llm_model: str = "deepseek-chat"

    # 账户认证、初始管理员、CORS 与平台对接
    auth_secret_key: str = ""
    token_expire_hours: int = 168
    admin_username: str = "admin"
    admin_password: str = "admin123456"
    platform_api_key: str = ""
    cors_origins: str = ""

    # 内容安全审核（音乐歌词 / 提示词合规管控）
    # - content_moderation_provider: local | tencent_tms | off
    content_moderation_provider: str = "local"
    content_moderation_fail_closed: bool = True
    tencent_tms_endpoint: str = "tms.tencentcloudapi.com"
    tencent_tms_version: str = "2020-12-29"
    tencent_tms_biz_type: str = ""
    moderation_auto_ban_threshold: int = 5

    # 音乐应用保留期与直达链接配置
    music_asset_retention_days: int = 180
    music_public_base_url: str = "https://music.foreverkeo.com"

    def get_cors_origins(self) -> list[str]:
        if self.cors_origins.strip():
            return [o.strip() for o in self.cors_origins.split(",") if o.strip()]
        return ["*"]

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
