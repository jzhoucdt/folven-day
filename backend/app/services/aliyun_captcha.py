from __future__ import annotations

import logging

import httpx

from app.services.aliyun_acs3 import sign_acs3_request

logger = logging.getLogger(__name__)


class AliyunCaptchaClient:
    """Async Aliyun Captcha 2.0 client using ACS3-HMAC-SHA256."""

    def __init__(self, settings):
        self.settings = settings

    async def verify(self, captcha_verify_param: str, scene_id: str | None = None) -> tuple[bool, str]:
        access_key = self.settings.aliyun_captcha_access_key_id or self.settings.aliyun_sms_access_key_id
        captcha_secret = self.settings.aliyun_captcha_access_key_secret.get_secret_value()
        secret = captcha_secret or self.settings.aliyun_sms_access_key_secret.get_secret_value()
        if not access_key or not secret:
            raise RuntimeError("Aliyun Captcha credentials are not configured")

        params = {
            "CaptchaVerifyParam": captcha_verify_param,
            "SceneId": scene_id or self.settings.aliyun_captcha_scene_id,
        }
        url, headers = sign_acs3_request(
            host=self.settings.aliyun_captcha_endpoint,
            action="VerifyIntelligentCaptcha",
            version="2023-03-05",
            access_key=access_key,
            secret=secret,
            params=params,
        )

        try:
            async with httpx.AsyncClient(timeout=10) as client:
                response = await client.post(url, headers=headers)
            if response.status_code >= 400:
                logger.error("Aliyun Captcha VerifyIntelligentCaptcha HTTP %s", response.status_code)
                response.raise_for_status()
            data = response.json()
        except httpx.HTTPError as exc:
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha request failed: %s", type(exc).__name__)
            raise
        except ValueError as exc:
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha returned invalid JSON")
            raise RuntimeError("Invalid Aliyun Captcha response") from exc

        if data.get("Success") is not True or data.get("Code") != "Success":
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha returned an unsuccessful response")
            raise RuntimeError("Aliyun Captcha verification request failed")
        result = data.get("Result")
        if not isinstance(result, dict):
            logger.error("Aliyun Captcha VerifyIntelligentCaptcha response omitted Result")
            raise RuntimeError("Invalid Aliyun Captcha response")
        verify_code = str(result.get("VerifyCode") or data.get("Code") or "")
        return result.get("VerifyResult") is True, verify_code
