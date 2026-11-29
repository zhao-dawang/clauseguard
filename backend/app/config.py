from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    ai_api_key: str = ""
    ai_base_url: str = "https://api.deepseek.com/v1"
    ai_model: str = "deepseek-chat"
    ai_vision_model: str = ""

    embedding_api_key: str = ""
    embedding_base_url: str = ""
    embedding_model: str = ""

    rate_limit_per_hour: int = 20
    trust_proxy_headers: bool = False
    port: int = 7860

    max_upload_bytes: int = 5 * 1024 * 1024
    max_text_chars: int = 30_000
    llm_timeout_seconds: float = 60.0

    @property
    def online_ready(self) -> bool:
        return bool(self.ai_api_key.strip())


def get_settings() -> Settings:
    return Settings()
