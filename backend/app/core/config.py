from pathlib import Path
from typing import Annotated, Literal, Self

from pydantic import (
    AliasChoices,
    BeforeValidator,
    Field,
    SecretStr,
    StringConstraints,
    field_validator,
    model_validator,
)
from pydantic_settings import BaseSettings, NoDecode, SettingsConfigDict

from app.core.release_policy import DEFAULT_RELEASE_DOWNLOAD_HOSTS


def _split_csv(value: object) -> object:
    if isinstance(value, str):
        return [item for entry in value.split(",") if (item := entry.strip())]
    return value


CommaSeparatedList = Annotated[list[str], NoDecode, BeforeValidator(_split_csv)]
NonEmptyString = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
SignupMode = Literal["closed", "invite", "open"]


class EnvironmentSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        hide_input_in_errors=True,
    )


class DatabaseSettings(EnvironmentSettings):
    database_url: NonEmptyString = Field(repr=False)


class CorsSettings(EnvironmentSettings):
    cors_origins: CommaSeparatedList = [
        "https://localhost",
        "http://localhost",
        "http://tauri.localhost",
        "tauri://localhost",
    ]


DEFAULT_MAX_UPLOAD_BYTES = 10 * 1024 * 1024
DEFAULT_MAX_USER_STORAGE_BYTES = 250 * 1024 * 1024


class Settings(DatabaseSettings, CorsSettings):
    jwt_secret: SecretStr
    auth_mode: Literal["password", "sms", "oidc"] = "password"
    signup_mode: SignupMode = "closed"
    allow_signup: bool = False

    max_seats: int | None = Field(
        default=None,
        ge=0,
        validation_alias=AliasChoices("MAX_SEATS", "SEAT_LIMIT", "max_seats"),
    )
    max_upload_bytes: int | None = Field(
        default=DEFAULT_MAX_UPLOAD_BYTES,
        ge=0,
        validation_alias=AliasChoices("MAX_UPLOAD_BYTES", "max_upload_bytes"),
    )
    max_user_storage_bytes: int | None = Field(
        default=DEFAULT_MAX_USER_STORAGE_BYTES,
        ge=0,
        validation_alias=AliasChoices("MAX_USER_STORAGE_BYTES", "max_user_storage_bytes"),
    )
    sync_compaction_floor: int = Field(
        default=0,
        ge=0,
        validation_alias=AliasChoices("SYNC_COMPACTION_FLOOR", "sync_compaction_floor"),
    )

    oidc_issuer_url: str = ""
    oidc_client_id: str = ""
    oidc_client_secret: str = Field(default="", repr=False)
    oidc_display_name: str = "SSO"
    oidc_scopes: str = "openid email profile"
    oidc_redirect_uri: str = ""

    aliyun_sms_access_key_id: str = ""
    aliyun_sms_access_key_secret: SecretStr = SecretStr("")
    aliyun_sms_sign_name: str = ""
    aliyun_sms_template_code: str = ""
    aliyun_sms_endpoint: str = "dypnsapi.aliyuncs.com"

    captcha_provider: Literal["none", "aliyun", "turnstile"] = "none"
    turnstile_site_key: str = ""
    turnstile_secret_key: SecretStr = SecretStr("")
    aliyun_captcha_prefix: str = ""
    aliyun_captcha_scene_id: str = ""
    aliyun_captcha_region: str = "cn"
    aliyun_captcha_endpoint: str = "captcha.cn-shanghai.aliyuncs.com"
    aliyun_captcha_access_key_id: str = ""
    aliyun_captcha_access_key_secret: SecretStr = SecretStr("")

    files_root: Path = Path("./files")
    release_download_hosts: list[str] = Field(
        default_factory=lambda: list(DEFAULT_RELEASE_DOWNLOAD_HOSTS)
    )
    avatar_oss_bucket: str = ""
    avatar_oss_endpoint: str = ""
    avatar_oss_prefix: str = "avatars"
    avatar_cdn_base_url: str = ""
    avatar_oss_access_key_id: str = ""
    avatar_oss_access_key_secret: SecretStr = SecretStr("")

    files_storage_provider: Literal["oss", "r2", "s3"] = "oss"
    files_storage_bucket: str = ""
    files_storage_endpoint: str = ""
    files_storage_region: str = "auto"
    files_storage_prefix: str = "attachments"
    files_storage_access_key_id: str = ""
    files_storage_access_key_secret: SecretStr = SecretStr("")
    files_storage_cdn_base_url: str = ""
    files_storage_presign_ttl_seconds: int = Field(default=300, ge=30, le=3600)

    @property
    def oidc_configured(self) -> bool:
        return bool(self.oidc_issuer_url.strip() and self.oidc_client_id.strip())

    @property
    def avatar_oss_enabled(self) -> bool:
        return all((
            self.avatar_oss_bucket.strip(),
            self.avatar_oss_endpoint.strip(),
            self.avatar_cdn_base_url.strip(),
            self.avatar_oss_access_key_id.strip(),
            self.avatar_oss_access_key_secret.get_secret_value().strip(),
        ))

    @property
    def files_storage_enabled(self) -> bool:
        return all((
            self.files_storage_bucket.strip(),
            self.files_storage_endpoint.strip(),
            self.files_storage_access_key_id.strip(),
            self.files_storage_access_key_secret.get_secret_value().strip(),
        ))

    @field_validator("files_storage_provider", mode="before")
    @classmethod
    def normalize_files_storage_provider(cls, value: object) -> object:
        return (value.strip().lower() or "oss") if isinstance(value, str) else value

    @field_validator("signup_mode", mode="before")
    @classmethod
    def normalize_signup_mode(cls, value: object) -> object:
        return value.strip().lower() if isinstance(value, str) else value

    @field_validator("max_seats", "max_upload_bytes", "max_user_storage_bytes", mode="before")
    @classmethod
    def normalize_optional_limits(cls, value: object) -> object:
        return None if isinstance(value, str) and not value.strip() else value

    @field_validator("sync_compaction_floor", mode="before")
    @classmethod
    def normalize_sync_compaction_floor(cls, value: object) -> object:
        return 0 if isinstance(value, str) and not value.strip() else value

    @model_validator(mode="after")
    def apply_legacy_signup_setting(self) -> Self:
        if "signup_mode" not in self.model_fields_set and self.allow_signup:
            self.signup_mode = "open"
        return self

    @field_validator("jwt_secret")
    @classmethod
    def require_jwt_secret(cls, value: SecretStr) -> SecretStr:
        if not value.get_secret_value().strip():
            raise ValueError("JWT_SECRET must not be blank")
        return value

    @model_validator(mode="after")
    def require_oidc_configuration(self) -> Self:
        if self.auth_mode == "oidc" and not self.oidc_configured:
            raise ValueError("AUTH_MODE=oidc requires OIDC_ISSUER_URL and OIDC_CLIENT_ID")
        return self

    @model_validator(mode="after")
    def validate_captcha(self) -> Self:
        if self.captcha_provider == "aliyun" and not (
            self.aliyun_captcha_prefix and self.aliyun_captcha_scene_id
        ):
            raise ValueError("Aliyun CAPTCHA requires a prefix and scene ID")
        if self.captcha_provider == "turnstile" and not (
            self.turnstile_site_key and self.turnstile_secret_key.get_secret_value()
        ):
            raise ValueError("Turnstile requires a site key and secret key")
        return self
