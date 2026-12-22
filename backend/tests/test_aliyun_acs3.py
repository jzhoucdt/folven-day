from __future__ import annotations

import hashlib
import hmac
import json
import re
from functools import partial
from types import SimpleNamespace

import httpx
import pytest
from pydantic import SecretStr

from app.services import aliyun_acs3, aliyun_captcha, aliyun_sms
from app.services.aliyun_acs3 import _canonical_query, _encode, _signature, sign_acs3_request
from app.services.aliyun_captcha import AliyunCaptchaClient
from app.services.aliyun_sms import AliyunSmsClient

EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


def test_encode_preserves_rfc3986_unreserved_and_encodes_special_and_non_ascii():
    assert _encode("abcXYZ012-_.~") == "abcXYZ012-_.~"
    assert _encode("a b+c/d=e&f") == "a%20b%2Bc%2Fd%3De%26f"
    assert _encode("行板") == "%E8%A1%8C%E6%9D%BF"


def test_canonical_query_sorts_keys_and_encodes_non_ascii_json():
    template_param = json.dumps({"code": "123456", "name": "行板 · Folven Day"}, ensure_ascii=False)
    qs = _canonical_query({
        "TemplateParam": template_param,
        "SignName": "行板",
        "PhoneNumber": "13800138000",
        "A-Key_1.2~": "val/with space+plus",
    })
    assert qs == (
        "A-Key_1.2~=val%2Fwith%20space%2Bplus"
        "&PhoneNumber=13800138000"
        "&SignName=%E8%A1%8C%E6%9D%BF"
        f"&TemplateParam={_encode(template_param)}"
    )


def test_acs3_aliyun_run_instances_reference_vector():
    """Alibaba Cloud V3 request structure and signature, RunInstances example."""
    secret = "YourAccessKeySecret"
    query = "ImageId=win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd&RegionId=cn-shanghai"
    empty_hash = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    signed_headers = "host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version"
    canonical_request = (
        f"POST\n/\n{query}\n"
        "host:ecs.cn-shanghai.aliyuncs.com\n"
        "x-acs-action:RunInstances\n"
        f"x-acs-content-sha256:{empty_hash}\n"
        "x-acs-date:2023-10-26T10:22:32Z\n"
        "x-acs-signature-nonce:3156853299f313e23d1673dc12e1703d\n"
        "x-acs-version:2014-05-26\n\n"
        f"{signed_headers}\n{empty_hash}"
    )
    string_to_sign = "ACS3-HMAC-SHA256\n7ea06492da5221eba5297e897ce16e55f964061054b7695beedaac1145b1e259"
    signature = "06563a9e1b43f5dfe96b81484da74bceab24a1d853912eee15083a6f0f3283c0"
    assert "ACS3-HMAC-SHA256\n" + hashlib.sha256(canonical_request.encode()).hexdigest() == string_to_sign
    assert hmac.digest(secret.encode(), string_to_sign.encode(), "sha256").hex() == signature

    url, headers = sign_acs3_request(
        host="ecs.cn-shanghai.aliyuncs.com",
        action="RunInstances",
        version="2014-05-26",
        access_key="YourAccessKeyId",
        secret=secret,
        params={"RegionId": "cn-shanghai", "ImageId": "win2019_1809_x64_dtc_zh-cn_40G_alibase_20230811.vhd"},
        timestamp="2023-10-26T10:22:32Z",
        nonce="3156853299f313e23d1673dc12e1703d",
    )
    assert url == f"https://ecs.cn-shanghai.aliyuncs.com/?{query}"
    assert headers["Authorization"] == (
        f"ACS3-HMAC-SHA256 Credential=YourAccessKeyId,SignedHeaders={signed_headers},Signature={signature}"
    )


def test_sign_acs3_request_sorted_headers_and_deterministic_signature():
    host = "dypnsapi.aliyuncs.com"
    action = "SendSmsVerifyCode"
    version = "2017-05-25"
    access_key = "ak-test-123"
    secret = "sk-test-secret"
    params = {
        "TemplateParam": json.dumps({"code": "654321", "min": "5"}, ensure_ascii=False),
        "SignName": "行板",
        "PhoneNumber": "13800138000",
    }
    timestamp = "2026-01-02T03:04:05Z"
    nonce = "0123456789abcdef0123456789abcdef"

    url, headers = sign_acs3_request(
        host=host,
        action=action,
        version=version,
        access_key=access_key,
        secret=secret,
        params=params,
        timestamp=timestamp,
        nonce=nonce,
    )

    expected_qs = _canonical_query(params)
    assert url == f"https://{host}/?{expected_qs}"

    expected_signed_headers = (
        "host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version"
    )
    canonical_headers = "\n".join([
        f"host:{host}",
        f"x-acs-action:{action}",
        f"x-acs-content-sha256:{EMPTY_SHA256}",
        f"x-acs-date:{timestamp}",
        f"x-acs-signature-nonce:{nonce}",
        f"x-acs-version:{version}",
    ])
    canonical_request = (
        f"POST\n/\n{expected_qs}\n{canonical_headers}\n\n{expected_signed_headers}\n{EMPTY_SHA256}"
    )
    string_to_sign = "ACS3-HMAC-SHA256\n" + hashlib.sha256(canonical_request.encode()).hexdigest()
    expected_sig = hmac.new(secret.encode(), string_to_sign.encode(), hashlib.sha256).hexdigest()

    assert _signature(secret, canonical_request) == expected_sig
    assert headers["host"] == host
    assert headers["x-acs-action"] == action
    assert headers["x-acs-version"] == version
    assert headers["x-acs-date"] == timestamp
    assert headers["x-acs-signature-nonce"] == nonce
    assert headers["x-acs-content-sha256"] == EMPTY_SHA256
    assert headers["Authorization"] == (
        f"ACS3-HMAC-SHA256 Credential={access_key},"
        f"SignedHeaders={expected_signed_headers},"
        f"Signature={expected_sig}"
    )

    url_again, headers_again = sign_acs3_request(
        host, action, version, access_key, secret, params, timestamp=timestamp, nonce=nonce
    )
    assert url_again == url
    assert headers_again == headers


def test_sign_acs3_request_generates_default_timestamp_and_nonce():
    url, headers = sign_acs3_request(
        host="captcha.cn-shanghai.aliyuncs.com",
        action="VerifyIntelligentCaptcha",
        version="2023-03-05",
        access_key="ak-1",
        secret="sk-1",
        params={"CaptchaVerifyParam": "token-abc", "SceneId": "scene-1"},
    )
    assert url.startswith("https://captcha.cn-shanghai.aliyuncs.com/?CaptchaVerifyParam=token-abc&SceneId=scene-1")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", headers["x-acs-date"])
    assert re.fullmatch(r"[0-9a-f]{32}", headers["x-acs-signature-nonce"])
    assert headers["Authorization"].startswith(
        "ACS3-HMAC-SHA256 Credential=ak-1,"
        "SignedHeaders=host;x-acs-action;x-acs-content-sha256;x-acs-date;x-acs-signature-nonce;x-acs-version,"
        "Signature="
    )


def _captcha_settings(**overrides):
    defaults = {
        "aliyun_captcha_access_key_id": "cap-ak",
        "aliyun_captcha_access_key_secret": SecretStr("cap-sk"),
        "aliyun_captcha_endpoint": "captcha.cn-shanghai.aliyuncs.com",
        "aliyun_captcha_scene_id": "default-scene",
        "aliyun_sms_access_key_id": "sms-ak",
        "aliyun_sms_access_key_secret": SecretStr("sms-sk"),
    }
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


def _sms_settings(**overrides):
    defaults = {
        "aliyun_sms_access_key_id": "sms-ak",
        "aliyun_sms_access_key_secret": SecretStr("sms-sk"),
        "aliyun_sms_endpoint": "dypnsapi.aliyuncs.com",
        "aliyun_sms_sign_name": "行板",
        "aliyun_sms_template_code": "SMS_123456",
    }
    defaults.update(overrides)
    return SimpleNamespace(**defaults)


@pytest.mark.asyncio
async def test_captcha_client_delegates_to_shared_signer_and_falls_back_to_sms_credentials(monkeypatch):
    sign_calls: list[dict] = []
    real_sign = aliyun_acs3.sign_acs3_request

    def spy_sign(**kwargs):
        sign_calls.append(kwargs)
        return real_sign(**kwargs, timestamp="2026-01-02T03:04:05Z", nonce="a" * 32)

    monkeypatch.setattr(aliyun_captcha, "sign_acs3_request", spy_sign)

    outbound_requests: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        outbound_requests.append(request)
        return httpx.Response(
            200,
            json={"Success": True, "Code": "Success", "Result": {"VerifyResult": True, "VerifyCode": "T001"}},
        )

    transport = httpx.MockTransport(handle)
    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=transport))

    settings = _captcha_settings(
        aliyun_captcha_access_key_id="",
        aliyun_captcha_access_key_secret=SecretStr(""),
    )
    verified, code = await AliyunCaptchaClient(settings).verify("verify+param/1")

    assert (verified, code) == (True, "T001")
    assert len(sign_calls) == 1
    assert sign_calls[0] == {
        "host": "captcha.cn-shanghai.aliyuncs.com",
        "action": "VerifyIntelligentCaptcha",
        "version": "2023-03-05",
        "access_key": "sms-ak",
        "secret": "sms-sk",
        "params": {
            "CaptchaVerifyParam": "verify+param/1",
            "SceneId": "default-scene",
        },
    }
    assert len(outbound_requests) == 1
    req = outbound_requests[0]
    assert req.method == "POST"
    assert req.content == b""
    assert str(req.url) == (
        "https://captcha.cn-shanghai.aliyuncs.com/?CaptchaVerifyParam=verify%2Bparam%2F1&SceneId=default-scene"
    )
    assert req.headers["x-acs-action"] == "VerifyIntelligentCaptcha"
    assert req.headers["x-acs-version"] == "2023-03-05"
    assert req.headers["Authorization"].startswith("ACS3-HMAC-SHA256 Credential=sms-ak,")


@pytest.mark.asyncio
async def test_captcha_client_raises_distinct_error_when_credentials_missing():
    settings = _captcha_settings(
        aliyun_captcha_access_key_id="",
        aliyun_captcha_access_key_secret=SecretStr(""),
        aliyun_sms_access_key_id="",
        aliyun_sms_access_key_secret=SecretStr(""),
    )
    with pytest.raises(RuntimeError, match="^Aliyun Captcha credentials are not configured$"):
        await AliyunCaptchaClient(settings).verify("param")


@pytest.mark.asyncio
async def test_sms_client_delegates_to_shared_signer_for_send_and_check(monkeypatch):
    sign_calls: list[dict] = []
    real_sign = aliyun_acs3.sign_acs3_request

    def spy_sign(**kwargs):
        sign_calls.append(kwargs)
        return real_sign(**kwargs, timestamp="2026-01-02T03:04:05Z", nonce="b" * 32)

    monkeypatch.setattr(aliyun_sms, "sign_acs3_request", spy_sign)

    outbound_requests: list[httpx.Request] = []

    def handle(request: httpx.Request) -> httpx.Response:
        outbound_requests.append(request)
        return httpx.Response(200, json={"Code": "OK", "Message": "OK"})

    transport = httpx.MockTransport(handle)
    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=transport))

    client = AliyunSmsClient(_sms_settings())
    send_res = await client.send_sms_verify_code("+86 138-0013-8000", "246810")
    check_res = await client.check_sms_verify_code("8613800138000", "246810")

    assert send_res == {"Code": "OK", "Message": "OK"}
    assert check_res == {"Code": "OK", "Message": "OK"}
    assert len(sign_calls) == 2
    assert sign_calls[0] == {
        "host": "dypnsapi.aliyuncs.com",
        "action": "SendSmsVerifyCode",
        "version": "2017-05-25",
        "access_key": "sms-ak",
        "secret": "sms-sk",
        "params": {
            "PhoneNumber": "13800138000",
            "SignName": "行板",
            "TemplateCode": "SMS_123456",
            "TemplateParam": json.dumps({"code": "246810", "min": "5"}, ensure_ascii=False),
        },
    }
    assert sign_calls[1] == {
        "host": "dypnsapi.aliyuncs.com",
        "action": "CheckSmsVerifyCode",
        "version": "2017-05-25",
        "access_key": "sms-ak",
        "secret": "sms-sk",
        "params": {
            "PhoneNumber": "13800138000",
            "VerifyCode": "246810",
        },
    }
    assert len(outbound_requests) == 2
    assert all(request.method == "POST" and request.content == b"" for request in outbound_requests)
    assert outbound_requests[0].headers["x-acs-action"] == "SendSmsVerifyCode"
    assert outbound_requests[0].headers["x-acs-version"] == "2017-05-25"
    assert "SignName=%E8%A1%8C%E6%9D%BF" in str(outbound_requests[0].url)
    assert outbound_requests[1].headers["x-acs-action"] == "CheckSmsVerifyCode"
    assert outbound_requests[1].headers["x-acs-version"] == "2017-05-25"


@pytest.mark.asyncio
async def test_sms_client_raises_distinct_error_when_credentials_missing():
    settings = _sms_settings(
        aliyun_sms_access_key_id="",
        aliyun_sms_access_key_secret=SecretStr(""),
    )
    with pytest.raises(RuntimeError, match="^Aliyun SMS credentials are not configured$"):
        await AliyunSmsClient(settings).send_sms_verify_code("13800138000", "123456")
