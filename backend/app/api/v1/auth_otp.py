from __future__ import annotations

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.session import get_session
from app.services.auth_service import request_ip, send_sms_otp, verify_sms_otp

router = APIRouter()
GENERIC_OTP_RESPONSE = {"message": "If this phone is eligible, a verification code has been sent."}


class SmsSendRequest(BaseModel):
    phone: str
    template_code: str | None = None
    captcha_verify_param: str | None = None


PhoneRequest = SmsSendRequest


class VerifyRequest(BaseModel):
    phone: str
    code: str
    device_name: str = "DailyOS"
    platform: str = "unknown"
    client_id: str | None = Field(default=None, max_length=128)


def normalize_phone(phone: str) -> str:
    value = phone.strip().replace(" ", "").replace("-", "")
    if not value.startswith("+") or not (value[1:].isascii() and value[1:].isdigit()) or not 8 <= len(value) <= 16:
        raise HTTPException(status_code=422, detail="Phone must be in E.164 format")
    return value


async def verify_captcha(request: Request, token: str | None) -> None:
    settings = request.app.state.settings
    if settings.captcha_provider == "none":
        return
    if not token:
        raise HTTPException(400, "CAPTCHA verification is required")
    try:
        if settings.captcha_provider == "aliyun":
            from app.services.aliyun_captcha import AliyunCaptchaClient

            verified, _ = await AliyunCaptchaClient(settings).verify(token)
        else:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(
                    "https://challenges.cloudflare.com/turnstile/v0/siteverify",
                    data={"secret": settings.turnstile_secret_key.get_secret_value(), "response": token},
                )
                response.raise_for_status()
                verified = response.json().get("success") is True
    except Exception:
        raise HTTPException(502, "CAPTCHA provider unavailable") from None
    if not verified:
        raise HTTPException(403, "CAPTCHA verification failed")


@router.get("/captcha/config", include_in_schema=False)
async def captcha_config(request: Request) -> dict:
    settings = request.app.state.settings
    return {
        "auth_mode": settings.auth_mode,
        "allow_signup": settings.signup_mode == "open",
        "provider": settings.captcha_provider,
        "enabled": settings.captcha_provider != "none",
        "prefix": settings.aliyun_captcha_prefix,
        "scene_id": settings.aliyun_captcha_scene_id,
        "region": settings.aliyun_captcha_region,
        "site_key": settings.turnstile_site_key,
    }


@router.post("/sms/send")
@router.post("/request-code")
@router.post("/send-code", include_in_schema=False)
async def request_code(
    payload: SmsSendRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    settings = request.app.state.settings
    if settings.auth_mode != "sms":
        raise HTTPException(404, "SMS login is disabled")
    await verify_captcha(request, payload.captcha_verify_param)
    phone = normalize_phone(payload.phone)
    await send_sms_otp(
        session,
        settings,
        phone=phone,
        template_code=payload.template_code,
        ip=request_ip(request),
    )
    return GENERIC_OTP_RESPONSE.copy()


@router.post("/verify-code")
async def verify_code(
    payload: VerifyRequest,
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> dict:
    settings = request.app.state.settings
    if settings.auth_mode != "sms":
        raise HTTPException(404, "SMS login is disabled")
    phone = normalize_phone(payload.phone)
    return await verify_sms_otp(
        request,
        session,
        settings,
        phone=phone,
        code=payload.code,
        device_name=payload.device_name,
        platform=payload.platform,
        ip=request_ip(request),
        client_id=payload.client_id,
    )
