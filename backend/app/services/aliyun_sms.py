from __future__ import annotations

import json
import logging

import httpx

from app.services.aliyun_acs3 import sign_acs3_request

logger = logging.getLogger(__name__)


def _normalize_domestic_phone(phone: str) -> str:
    cleaned = phone.strip().replace(" ", "").replace("-", "")
    if cleaned.startswith("+86"):
        return cleaned[3:]
    if cleaned.startswith("86") and len(cleaned) == 13:
        return cleaned[2:]
    return cleaned


class AliyunSmsClient:
    """Minimal Dypnsapi HTTP client. """

    def __init__(self, settings):
        self.settings = settings

    async def _post(self, action: str, params: dict[str, str]) -> dict:
        access_key = self.settings.aliyun_sms_access_key_id
        secret = self.settings.aliyun_sms_access_key_secret.get_secret_value()
        if not access_key or not secret:
            raise RuntimeError("Aliyun SMS credentials are not configured")
        url, headers = sign_acs3_request(
            host=self.settings.aliyun_sms_endpoint,
            action=action,
            version="2017-05-25",
            access_key=access_key,
            secret=secret,
            params=params,
        )
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.post(url, headers=headers)
        if response.status_code >= 400:
            logger.error("Aliyun Dypnsapi %s HTTP %s: %s", action, response.status_code, response.text[:300])
            response.raise_for_status()
        data = response.json()
        if data.get("Code") not in ("OK", "ok", None):
            logger.error("Aliyun Dypnsapi %s business error: %s", action, data)
            raise httpx.HTTPStatusError(
                f"Aliyun SMS error: {data.get('Code')} - {data.get('Message')}",
                request=response.request,
                response=response,
            )
        return data

    async def send_sms_verify_code(self, phone: str, code: str, template_code: str | None = None) -> dict:
        sign_name = self.settings.aliyun_sms_sign_name
        chosen_template = template_code or self.settings.aliyun_sms_template_code
        if not sign_name or not chosen_template:
            raise RuntimeError("Aliyun SMS sign name and template are required")
        return await self._post("SendSmsVerifyCode", {
            "PhoneNumber": _normalize_domestic_phone(phone),
            "SignName": sign_name,
            "TemplateCode": chosen_template,
            "TemplateParam": json.dumps({"code": code, "min": "5"}, ensure_ascii=False),
        })

    async def check_sms_verify_code(self, phone: str, code: str) -> dict:
        return await self._post("CheckSmsVerifyCode", {
            "PhoneNumber": _normalize_domestic_phone(phone),
            "VerifyCode": code,
        })
