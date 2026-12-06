# Owner: Vaidik (P3 / environment configuration)
from functools import lru_cache
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")
    app_env: str = "development"
    database_readonly_url: str = ""
    database_service_url: str = ""
    openai_api_key: str = ""
    openai_model: str = "gpt-4.1-mini"
    openai_base_url: str = "https://api.openai.com/v1"
    rx_token_secret: str = ""
    cors_origins: str = "http://localhost:3000,http://localhost:3001"
    enable_reservations: bool = False

    def validate_runtime(self):
        if self.app_env == "production":
            if len(self.rx_token_secret) < 32 or not self.database_readonly_url:
                raise RuntimeError("Production requires live DB and a 32+ character Rx secret")


@lru_cache
def settings():
    result = Settings()
    result.validate_runtime()
    return result
