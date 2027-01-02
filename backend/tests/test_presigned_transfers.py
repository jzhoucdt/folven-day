from __future__ import annotations

import base64
import hashlib
import hmac
from functools import partial
from io import BytesIO
from urllib.parse import parse_qs, unquote, urlsplit
from uuid import uuid4

import httpx
import pytest
from PIL import Image
from pydantic import SecretStr
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import Settings
from app.services.avatar_image import AVATAR_MAX_BYTES
from app.services.object_storage import (
    OBJECT_STORAGE_PREFIX,
    presign_get_url,
    presign_put_url,
    validate_attachment_metadata,
)
from test_sync_and_auth import _client, _login

OSS_FILES_SETTINGS = {
    "files_storage_provider": "oss",
    "files_storage_bucket": "files-bucket",
    "files_storage_endpoint": "oss-cn-hangzhou.aliyuncs.com",
    "files_storage_prefix": "attachments",
    "files_storage_access_key_id": "oss-key-id",
    "files_storage_access_key_secret": "oss-secret-value",
    "files_storage_presign_ttl_seconds": 300,
}

R2_FILES_SETTINGS = {
    "files_storage_provider": "r2",
    "files_storage_bucket": "dailyos-files",
    "files_storage_endpoint": "https://acct123.r2.cloudflarestorage.com",
    "files_storage_region": "auto",
    "files_storage_prefix": "attachments",
    "files_storage_access_key_id": "r2-key-id",
    "files_storage_access_key_secret": "r2-secret-value",
    "files_storage_presign_ttl_seconds": 180,
}

AVATAR_OSS_SETTINGS = {
    "avatar_oss_bucket": "avatar-bucket",
    "avatar_oss_endpoint": "oss.test",
    "avatar_cdn_base_url": "https://cdn.test/media/",
    "avatar_oss_access_key_id": "avatar-id",
    "avatar_oss_access_key_secret": "avatar-secret",
}

_img = BytesIO()
Image.new("RGB", (4, 4), "teal").save(_img, "PNG")
PNG_BYTES = _img.getvalue()
PNG_SHA256 = hashlib.sha256(PNG_BYTES).hexdigest()


class FakeObjectStore:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.objects: dict[str, tuple[bytes, str]] = {}
        self.head_override_size: int | None = None
        self.fail_head: bool = False

    def put_object(self, path: str, body: bytes, content_type: str = "application/octet-stream") -> None:
        self.objects[unquote(path)] = (body, content_type)

    @staticmethod
    def etag(body: bytes) -> str:
        return f'"{hashlib.sha256(body).hexdigest()}"'

    def handle(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = unquote(request.url.path)
        if request.method == "PUT":
            body = request.content
            content_type = request.headers.get("Content-Type", "application/octet-stream")
            for prefix in ("x-amz", "x-oss"):
                copy_source = request.headers.get(f"{prefix}-copy-source")
                if copy_source is None:
                    continue
                source_path = unquote(copy_source)
                if prefix == "x-oss":
                    source_path = "/" + source_path.lstrip("/").split("/", 1)[1]
                elif not source_path.startswith("/"):
                    source_path = "/" + source_path
                source = self.objects.get(source_path)
                if source is None:
                    return httpx.Response(404)
                if request.headers.get(f"{prefix}-copy-source-if-match") != self.etag(source[0]):
                    return httpx.Response(412)
                assert request.headers[f"{prefix}-metadata-directive"] == "REPLACE"
                self.put_object(path, source[0], content_type)
                return httpx.Response(200, content=b"<CopyObjectResult/>")
            self.put_object(path, body, content_type)
            return httpx.Response(200)
        if request.method in ("HEAD", "GET"):
            if request.method == "HEAD" and self.fail_head:
                raise httpx.ConnectError("storage unreachable", request=request)
            if path not in self.objects:
                return httpx.Response(404)
            body, content_type = self.objects[path]
            size = len(body)
            if request.method == "HEAD" and self.head_override_size is not None:
                size = self.head_override_size
            return httpx.Response(
                200,
                headers={"Content-Length": str(size), "Content-Type": content_type, "ETag": self.etag(body)},
                content=body if request.method == "GET" else b"",
            )
        if request.method == "DELETE":
            self.objects.pop(path, None)
            return httpx.Response(204)
        return httpx.Response(405)


@pytest.fixture
def fake_store(monkeypatch):
    store = FakeObjectStore()
    transport = httpx.MockTransport(store.handle)
    monkeypatch.setattr(httpx, "AsyncClient", partial(httpx.AsyncClient, transport=transport))
    return store


def _register_second_user(client) -> dict[str, str]:
    signup = client.post(
        "/api/v1/auth/signup",
        json={"username": "otheruser", "password": "other-password-123"},
    )
    assert signup.status_code == 201, signup.text
    login = client.post(
        "/api/v1/auth/login",
        json={"identifier": "otheruser", "password": "other-password-123"},
    )
    assert login.status_code == 200, login.text
    return {"Authorization": f"Bearer {login.json()['access_token']}"}


def test_oss_presigned_attachment_upload_confirm_and_redirect(tmp_path, fake_store):
    with _client(tmp_path, **OSS_FILES_SETTINGS) as client:
        login, headers = _login(client)
        user_id = login["user"]["id"]
        payload = b"hello presigned oss attachment"
        digest = hashlib.sha256(payload).hexdigest()

        presign = client.post(
            "/api/v1/files/presign",
            json={
                "filename": "report 2026.pdf",
                "mime_type": "application/pdf",
                "size_bytes": len(payload),
                "sha256": digest,
            },
            headers=headers,
        )
        assert presign.status_code == 200, presign.text
        data = presign.json()
        assert data["method"] == "PUT"
        assert data["expires_in"] == 300
        assert data["headers"]["Content-Type"] == "application/pdf"
        assert "attachment;" in data["headers"]["Content-Disposition"]
        assert data["headers"]["X-Content-Type-Options"] == "nosniff"

        parsed = urlsplit(data["upload_url"])
        assert parsed.scheme == "https"
        assert parsed.netloc == "files-bucket.oss-cn-hangzhou.aliyuncs.com"
        query = parse_qs(parsed.query)
        assert query["OSSAccessKeyId"] == ["oss-key-id"]
        assert "Expires" in query and "Signature" in query

        # Verify OSS V1 query signature matches canonical string.
        object_key = unquote(parsed.path.lstrip("/"))
        assert object_key == f"dailyos-pending/{user_id}/{data['file_id']}"
        canonical = f"PUT\n\napplication/pdf\n{query['Expires'][0]}\n/files-bucket/{object_key}"
        expected_sig = base64.b64encode(
            hmac.new(b"oss-secret-value", canonical.encode(), hashlib.sha1).digest()
        ).decode("ascii")
        assert query["Signature"][0] == expected_sig

        # Simulate client direct PUT to OSS.
        fake_store.put_object(parsed.path, payload, "application/pdf")

        confirm = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert confirm.status_code == 200, confirm.text
        confirmed = confirm.json()
        assert confirmed["id"] == data["file_id"]
        assert confirmed["filename"] == "report 2026.pdf"
        assert confirmed["mime_type"] == "application/pdf"
        assert confirmed["size_bytes"] == len(payload)
        assert confirmed["sha256"] == digest
        expected_path = f"/attachments/{user_id}/{data['file_id']}_report_2026.pdf"
        assert fake_store.objects == {expected_path: (payload, "application/pdf")}
        assert [req.method for req in fake_store.requests] == ["HEAD", "PUT", "DELETE"]

        # A late PUT can recreate the staging object without changing the published one.
        fake_store.put_object(parsed.path, b"x" * len(payload), "application/pdf")
        confirm_again = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert confirm_again.status_code == 200
        assert confirm_again.json() == confirmed
        assert fake_store.objects[expected_path] == (payload, "application/pdf")
        assert [req.method for req in fake_store.requests] == ["HEAD", "PUT", "DELETE"]

        # Download redirects to short-lived presigned OSS GET URL.
        download = client.get(
            f"/api/v1/files/{confirmed['id']}",
            headers=headers,
            follow_redirects=False,
        )
        assert download.status_code == 302
        assert download.headers["Cache-Control"] == "private, no-cache"
        assert download.headers["X-Content-Type-Options"] == "nosniff"
        location = urlsplit(download.headers["Location"])
        assert location.netloc == "files-bucket.oss-cn-hangzhou.aliyuncs.com"
        assert location.path == expected_path
        dl_query = parse_qs(location.query)
        assert dl_query["OSSAccessKeyId"] == ["oss-key-id"]
        assert "Signature" in dl_query
        assert "response-content-disposition" in dl_query
        assert not client.app.state.settings.files_root.exists()


def test_r2_sigv4_presigned_attachment_upload_confirm_and_redirect(tmp_path, fake_store):
    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        login, headers = _login(client)
        user_id = login["user"]["id"]
        payload = b"cloudflare r2 direct upload bytes"
        digest = hashlib.sha256(payload).hexdigest()

        presign = client.post(
            "/api/v1/files/presign",
            json={
                "filename": "notes.txt",
                "mime_type": "text/plain",
                "size_bytes": len(payload),
                "sha256": digest,
            },
            headers=headers,
        )
        assert presign.status_code == 200, presign.text
        data = presign.json()
        parsed = urlsplit(data["upload_url"])
        assert parsed.scheme == "https"
        assert parsed.netloc == "acct123.r2.cloudflarestorage.com"
        assert parsed.path == f"/dailyos-files/dailyos-pending/{user_id}/{data['file_id']}"
        query = parse_qs(parsed.query)
        assert query["X-Amz-Algorithm"] == ["AWS4-HMAC-SHA256"]
        assert query["X-Amz-Expires"] == ["180"]
        assert query["X-Amz-SignedHeaders"] == ["content-length;content-type;host"]
        assert query["X-Amz-Credential"][0].startswith("r2-key-id/")
        assert query["X-Amz-Credential"][0].endswith("/auto/s3/aws4_request")
        assert len(query["X-Amz-Signature"][0]) == 64

        fake_store.put_object(parsed.path, payload, "text/plain")
        confirm = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": data["upload_token"], "sha256": digest},
            headers=headers,
        )
        assert confirm.status_code == 200, confirm.text
        assert [req.method for req in fake_store.requests] == ["HEAD", "PUT", "DELETE"]
        assert fake_store.requests[0].headers["Authorization"].startswith("AWS4-HMAC-SHA256 ")
        assert fake_store.objects == {
            f"/dailyos-files/attachments/{user_id}/{data['file_id']}_notes.txt": (payload, "text/plain"),
        }

        download = client.get(
            f"/api/v1/files/{confirm.json()['id']}",
            headers=headers,
            follow_redirects=False,
        )
        assert download.status_code == 302
        assert download.headers["Cache-Control"] == "private, no-cache"
        dl_url = urlsplit(download.headers["Location"])
        assert dl_url.netloc == "acct123.r2.cloudflarestorage.com"
        dl_query = parse_qs(dl_url.query)
        assert dl_query["X-Amz-Algorithm"] == ["AWS4-HMAC-SHA256"]
        assert dl_query["X-Amz-SignedHeaders"] == ["host"]
        assert "response-content-disposition" in dl_query


def test_presigned_avatar_oss_and_replacement(tmp_path, fake_store):
    with _client(tmp_path, **AVATAR_OSS_SETTINGS) as client:
        _, headers = _login(client)

        first_pre = client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": len(PNG_BYTES), "sha256": PNG_SHA256},
            headers=headers,
        )
        assert first_pre.status_code == 200, first_pre.text
        first_data = first_pre.json()
        first_path = urlsplit(first_data["upload_url"]).path
        assert first_path.startswith("/dailyos-pending/")
        fake_store.put_object(first_path, PNG_BYTES, "image/png")

        first_confirm = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": first_data["upload_token"]},
            headers=headers,
        )
        assert first_confirm.status_code == 200, first_confirm.text
        first_res = first_confirm.json()
        assert first_res["avatar_file_id"] == first_data["file_id"]
        assert first_res["avatar_url"].startswith("https://cdn.test/media/avatars/")
        assert first_res["avatar_url"].endswith(".webp")
        first_published_path = urlsplit(first_res["avatar_url"]).path.removeprefix("/media")
        assert first_published_path in fake_store.objects
        assert fake_store.objects[first_published_path][1] == "image/webp"
        assert first_path not in fake_store.objects

        redirect = client.get(
            f"/api/v1/files/{first_res['avatar_file_id']}",
            headers=headers,
            follow_redirects=False,
        )
        assert redirect.status_code == 302
        assert redirect.headers["Cache-Control"] == "private, max-age=31536000, immutable"
        assert redirect.headers["Location"] == first_res["avatar_url"]

        # Second presigned avatar replaces and deletes the previous OSS object.
        second_pre = client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": len(PNG_BYTES)},
            headers=headers,
        )
        assert second_pre.status_code == 200
        second_data = second_pre.json()
        second_path = urlsplit(second_data["upload_url"]).path
        fake_store.put_object(second_path, PNG_BYTES, "image/png")

        second_confirm = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": second_data["upload_token"]},
            headers=headers,
        )
        assert second_confirm.status_code == 200, second_confirm.text
        assert [req.method for req in fake_store.requests] == [
            "HEAD", "GET", "PUT", "DELETE", "HEAD", "GET", "PUT", "DELETE", "DELETE",
        ]
        assert first_published_path not in fake_store.objects
        assert second_path not in fake_store.objects
        latest_published_path = urlsplit(second_confirm.json()["avatar_url"]).path.removeprefix("/media")
        assert set(fake_store.objects) == {latest_published_path}


def test_presigned_avatar_via_r2_files_storage(tmp_path, fake_store):
    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)

        pre = client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": len(PNG_BYTES), "sha256": PNG_SHA256},
            headers=headers,
        )
        assert pre.status_code == 200, pre.text
        data = pre.json()
        fake_store.put_object(urlsplit(data["upload_url"]).path, PNG_BYTES, "image/png")

        confirmed = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert confirmed.status_code == 200, confirmed.text
        file_id = confirmed.json()["avatar_file_id"]
        assert "avatar_url" not in confirmed.json()
        assert [req.method for req in fake_store.requests] == ["HEAD", "GET", "PUT", "DELETE"]
        repeated = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert repeated.status_code == 200, repeated.text
        assert repeated.json() == confirmed.json()
        assert [req.method for req in fake_store.requests] == ["HEAD", "GET", "PUT", "DELETE"]

        download = client.get(f"/api/v1/files/{file_id}", headers=headers, follow_redirects=False)
        assert download.status_code == 302
        assert "X-Amz-Signature=" in download.headers["Location"]
        assert "inline%3B" in download.headers["Location"]


@pytest.mark.parametrize(
    ("body", "sha256"),
    [(b"PNG type without PNG contents", None), (PNG_BYTES, "0" * 64)],
    ids=["invalid-image", "digest-mismatch"],
)
def test_presigned_avatar_rejects_invalid_content(tmp_path, fake_store, body, sha256):
    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)
        presign = client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": len(body), "sha256": sha256},
            headers=headers,
        )
        assert presign.status_code == 200, presign.text
        data = presign.json()
        fake_store.put_object(urlsplit(data["upload_url"]).path, body, "image/png")

        rejected = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert rejected.status_code == 400, rejected.text
        assert not fake_store.objects
        assert [req.method for req in fake_store.requests] == ["HEAD", "GET", "DELETE"]
        assert client.get("/api/v1/me", headers=headers).json()["avatar_file_id"] is None


def test_selecting_an_attachment_as_avatar_keeps_its_private_download(tmp_path, fake_store):
    with _client(tmp_path, files_storage_cdn_base_url="https://cdn.test/media", **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)
        uploaded = client.post(
            "/api/v1/files/upload",
            files={"file": ("attachment.png", PNG_BYTES, "image/png")},
            headers=headers,
        )
        assert uploaded.status_code == 200, uploaded.text
        attachment_id = uploaded.json()["id"]
        attachment_path = fake_store.requests[0].url.path
        profile = client.patch("/api/v1/me", json={"avatar_file_id": attachment_id}, headers=headers)
        assert profile.status_code == 200, profile.text
        assert profile.json()["avatar_file_id"] == attachment_id
        assert "avatar_url" not in profile.json()
        assert "avatar_url" not in client.get("/api/v1/me", headers=headers).json()

        download = client.get(f"/api/v1/files/{attachment_id}", headers=headers, follow_redirects=False)
        assert download.status_code == 302, download.text
        assert urlsplit(download.headers["Location"]).hostname == "acct123.r2.cloudflarestorage.com"
        assert "attachment%3B" in download.headers["Location"]

        avatar = client.post(
            "/api/v1/me/avatar",
            files={"file": ("avatar.png", PNG_BYTES, "image/png")},
            headers=headers,
        )
        assert avatar.status_code == 200, avatar.text
        assert avatar.json()["avatar_url"].startswith("https://cdn.test/media/attachments/avatars/")
        assert avatar.json()["avatar_url"].endswith(".webp")
        replacement = client.post(
            "/api/v1/me/avatar",
            files={"file": ("avatar.png", PNG_BYTES, "image/png")},
            headers=headers,
        )
        assert replacement.status_code == 200, replacement.text
        assert replacement.json()["avatar_url"].endswith(".webp")
        assert fake_store.objects[attachment_path] == (PNG_BYTES, "image/png")
        assert [req.method for req in fake_store.requests] == ["PUT", "PUT", "PUT", "DELETE"]
        assert avatar.json()["avatar_file_id"] in fake_store.requests[-1].url.path
        assert replacement.json()["avatar_file_id"] not in fake_store.requests[-1].url.path

        avatar_redirect = client.get(
            f"/api/v1/files/{replacement.json()['avatar_file_id']}",
            headers=headers,
            follow_redirects=False,
        )
        assert avatar_redirect.status_code == 302
        assert avatar_redirect.headers["Cache-Control"] == "private, max-age=31536000, immutable"
        assert avatar_redirect.headers["Location"] == replacement.json()["avatar_url"]


def test_backward_compatible_multipart_upload_uses_r2_when_enabled(tmp_path, fake_store):
    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)
        uploaded = client.post(
            "/api/v1/files/upload",
            files={"file": ("legacy-client.txt", b"multipart bytes", "text/plain")},
            headers=headers,
        )
        assert uploaded.status_code == 200, uploaded.text
        assert [req.method for req in fake_store.requests] == ["PUT"]
        assert not client.app.state.settings.files_root.exists()

        download = client.get(
            f"/api/v1/files/{uploaded.json()['id']}",
            headers=headers,
            follow_redirects=False,
        )
        assert download.status_code == 302
        assert "acct123.r2.cloudflarestorage.com" in download.headers["Location"]


def test_local_disk_fallback_when_unconfigured_and_for_legacy_local_files(tmp_path, fake_store):
    with _client(tmp_path) as client:
        _, headers = _login(client)
        assert client.post(
            "/api/v1/files/presign",
            json={"filename": "a.txt", "mime_type": "text/plain", "size_bytes": 5},
            headers=headers,
        ).status_code == 501
        assert client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": 100},
            headers=headers,
        ).status_code == 501

        # Upload a file to local disk before enabling R2.
        uploaded = client.post(
            "/api/v1/files/upload",
            files={"file": ("local.txt", b"on-disk", "text/plain")},
            headers=headers,
        )
        assert uploaded.status_code == 200
        local_id = uploaded.json()["id"]
        avatar = client.post(
            "/api/v1/me/avatar",
            files={"file": ("avatar.png", PNG_BYTES, "image/png")},
            headers=headers,
        )
        assert avatar.status_code == 200, avatar.text
        assert set(avatar.json()) == {"avatar_file_id"}
        avatar_id = avatar.json()["avatar_file_id"]
        avatar_bytes = client.get(f"/api/v1/files/{avatar_id}", headers=headers)
        assert avatar_bytes.status_code == 200, avatar_bytes.text
        assert avatar_bytes.headers["Content-Disposition"] == 'inline; filename="avatar.webp"'
        assert avatar_bytes.headers["Cache-Control"] == "private, max-age=31536000, immutable"
        cleared = client.patch("/api/v1/me", json={"avatar_file_id": None}, headers=headers)
        assert cleared.status_code == 200, cleared.text
        assert cleared.json()["avatar_file_id"] is None
        assert "avatar_url" not in cleared.json()

        # Now enable R2 on the running app; legacy local file must still download from local disk.
        settings = client.app.state.settings
        settings.files_storage_provider = "r2"
        settings.files_storage_bucket = "dailyos-files"
        settings.files_storage_endpoint = "https://acct123.r2.cloudflarestorage.com"
        settings.files_storage_access_key_id = "r2-key-id"
        settings.files_storage_access_key_secret = SecretStr("r2-secret")
        assert settings.files_storage_enabled

        download = client.get(f"/api/v1/files/{local_id}", headers=headers, follow_redirects=False)
        assert download.status_code == 200
        assert download.content == b"on-disk"
        deleted = client.post("/api/v1/sync/push", json={"mutations": [{
            "client_mutation_id": str(uuid4()),
            "entity_type": "attachment",
            "entity_id": local_id,
            "base_version": 1,
            "op": "delete",
        }]}, headers=headers)
        assert deleted.status_code == 200, deleted.text
        assert deleted.json()["results"][0]["status"] == "applied"
        assert client.get(f"/api/v1/files/{local_id}", headers=headers).status_code == 404
        assert not fake_store.requests


def test_security_limits_mime_and_ownership_enforcement(tmp_path, fake_store):
    with _client(
        tmp_path,
        allow_signup=True,
        max_upload_bytes=100,
        max_user_storage_bytes=150,
        **R2_FILES_SETTINGS,
    ) as client:
        _, user1_headers = _login(client)
        user2_headers = _register_second_user(client)

        # Disallowed MIME types and extensions rejected on presign.
        for bad_name, bad_mime in [
            ("evil.html", "text/html"),
            ("vector.svg", "image/svg+xml"),
            ("script.js", "application/javascript"),
            ("payload.exe", "application/octet-stream"),
            ("ok.txt", "invalid mime"),
        ]:
            resp = client.post(
                "/api/v1/files/presign",
                json={"filename": bad_name, "mime_type": bad_mime, "size_bytes": 10},
                headers=user1_headers,
            )
            assert resp.status_code == 400, (bad_name, bad_mime, resp.text)

        # Disallowed avatar MIME and oversized avatar rejected on presign.
        assert client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/svg+xml", "size_bytes": 10},
            headers=user1_headers,
        ).status_code == 400
        assert client.post(
            "/api/v1/me/avatar/presign",
            json={"mime_type": "image/png", "size_bytes": AVATAR_MAX_BYTES + 1},
            headers=user1_headers,
        ).status_code == 413

        # Per-file limit enforced on presign.
        assert client.post(
            "/api/v1/files/presign",
            json={"filename": "big.bin", "mime_type": "application/octet-stream", "size_bytes": 101},
            headers=user1_headers,
        ).status_code == 413

        # Nonexistent / foreign task_id rejected with 404.
        assert client.post(
            "/api/v1/files/presign",
            json={"filename": "ok.txt", "mime_type": "text/plain", "size_bytes": 10, "task_id": str(uuid4())},
            headers=user1_headers,
        ).status_code == 404

        # Presign a valid 80-byte file, then test confirm edge cases.
        pre = client.post(
            "/api/v1/files/presign",
            json={"filename": "doc.txt", "mime_type": "text/plain", "size_bytes": 80},
            headers=user1_headers,
        )
        assert pre.status_code == 200
        token = pre.json()["upload_token"]
        upload_path = urlsplit(pre.json()["upload_url"]).path

        # Cross-user confirm is rejected with 403.
        assert client.post(
            "/api/v1/files/confirm",
            json={"upload_token": token},
            headers=user2_headers,
        ).status_code == 403

        # Confirm before uploading returns 400.
        assert client.post(
            "/api/v1/files/confirm",
            json={"upload_token": token},
            headers=user1_headers,
        ).status_code == 400

        # Client uploads an actually oversized object (> max_upload_bytes): confirm deletes it and returns 413.
        fake_store.put_object(upload_path, b"x" * 200, "text/plain")
        oversized_confirm = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": token},
            headers=user1_headers,
        )
        assert oversized_confirm.status_code == 413
        assert unquote(upload_path) not in fake_store.objects

        for contents, content_type in [(b"x" * 79, "text/plain"), (b"x" * 80, "application/pdf")]:
            fake_store.put_object(upload_path, contents, content_type)
            mismatch = client.post(
                "/api/v1/files/confirm",
                json={"upload_token": token},
                headers=user1_headers,
            )
            assert mismatch.status_code == 400, mismatch.text
            assert unquote(upload_path) not in fake_store.objects

        # Now upload an actual 80-byte object and confirm.
        fake_store.put_object(upload_path, b"x" * 80, "text/plain")
        ok_confirm = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": token},
            headers=user1_headers,
        )
        assert ok_confirm.status_code == 200
        file_id = ok_confirm.json()["id"]

        # Cross-user download is 404; unauthenticated download is 401.
        assert client.get(f"/api/v1/files/{file_id}", headers=user2_headers).status_code == 404
        assert client.get(f"/api/v1/files/{file_id}").status_code == 401

        # Cumulative user storage limit (80 + 80 = 160 > 150) rejected with 413.
        assert client.post(
            "/api/v1/files/presign",
            json={"filename": "second.txt", "mime_type": "text/plain", "size_bytes": 80},
            headers=user1_headers,
        ).status_code == 413

        # Tampered token rejected with 400.
        assert client.post(
            "/api/v1/files/confirm",
            json={"upload_token": "not-a-valid-jwt"},
            headers=user1_headers,
        ).status_code == 400


def test_confirm_deletes_remote_object_on_db_commit_failure(tmp_path, fake_store, monkeypatch):
    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)
        pre = client.post(
            "/api/v1/files/presign",
            json={"filename": "rollback.txt", "mime_type": "text/plain", "size_bytes": 12},
            headers=headers,
        )
        assert pre.status_code == 200
        upload_path = urlsplit(pre.json()["upload_url"]).path
        fake_store.put_object(upload_path, b"x" * 12, "text/plain")

        with monkeypatch.context() as patch:
            patch.setattr(AsyncSession, "commit", lambda *a, **kw: (_ for _ in ()).throw(SQLAlchemyError("boom")))
            with pytest.raises(SQLAlchemyError, match="boom"):
                client.post(
                    "/api/v1/files/confirm",
                    json={"upload_token": pre.json()["upload_token"]},
                    headers=headers,
                )

        assert fake_store.objects == {unquote(upload_path): (b"x" * 12, "text/plain")}
        assert [req.method for req in fake_store.requests] == ["HEAD", "PUT", "DELETE"]
        retry = client.post(
            "/api/v1/files/confirm",
            json={"upload_token": pre.json()["upload_token"]},
            headers=headers,
        )
        assert retry.status_code == 200, retry.text


def test_unit_presign_helpers_and_validation():
    settings = Settings.model_construct(
        files_storage_provider="r2",
        files_storage_bucket="bucket",
        files_storage_endpoint="https://acct.r2.cloudflarestorage.com",
        files_storage_region="auto",
        files_storage_prefix="attachments",
        files_storage_access_key_id="ak",
        files_storage_access_key_secret=SecretStr("sk"),
        files_storage_presign_ttl_seconds=120,
    )
    put = presign_put_url(settings, "attachments/u/f.pdf", content_type="application/pdf", filename="f.pdf")
    assert put.expires_in == 120
    assert "X-Amz-Signature=" in put.url
    get_url = presign_get_url(settings, "attachments/u/f.pdf", filename="f.pdf", content_type="application/pdf")
    assert "X-Amz-Signature=" in get_url
    assert validate_attachment_metadata("  report.pdf ", "Application/PDF; charset=utf-8") == ("report.pdf", "application/pdf")
    assert OBJECT_STORAGE_PREFIX == "obj:"


@pytest.mark.parametrize(
    ("image_format", "mime_type"),
    [("PNG", "image/png"), ("AVIF", "image/avif"), ("GIF", "image/gif")],
)
def test_presigned_avatar_downscales_4096_to_512_webp_under_200kb(
    tmp_path, fake_store, image_format, mime_type
):
    image = Image.linear_gradient("L").resize((4096, 4096)).convert("RGB")
    buf = BytesIO()
    if image_format == "GIF":
        image.convert("P", palette=Image.Palette.ADAPTIVE, colors=64).save(buf, "GIF")
    else:
        image.save(buf, image_format)
    payload = buf.getvalue()
    assert len(payload) <= AVATAR_MAX_BYTES

    with _client(tmp_path, **R2_FILES_SETTINGS) as client:
        _, headers = _login(client)
        pre = client.post(
            "/api/v1/me/avatar/presign",
            json={
                "mime_type": mime_type,
                "size_bytes": len(payload),
                "sha256": hashlib.sha256(payload).hexdigest(),
            },
            headers=headers,
        )
        assert pre.status_code == 200, pre.text
        data = pre.json()
        fake_store.put_object(urlsplit(data["upload_url"]).path, payload, mime_type)

        confirm = client.post(
            "/api/v1/me/avatar/confirm",
            json={"upload_token": data["upload_token"]},
            headers=headers,
        )
        assert confirm.status_code == 200, confirm.text
        assert len(fake_store.objects) == 1
        published_key, (stored_bytes, stored_mime) = next(iter(fake_store.objects.items()))
        assert published_key.endswith(".webp")
        assert stored_mime == "image/webp"
        assert len(stored_bytes) < 200 * 1024
        with Image.open(BytesIO(stored_bytes)) as resized:
            assert resized.format == "WEBP"
            assert resized.size == (512, 512)
