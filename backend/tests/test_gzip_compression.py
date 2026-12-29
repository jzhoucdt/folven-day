import ast
import asyncio
import gzip
import inspect
from uuid import uuid4

import pytest
from fastapi.responses import StreamingResponse
from fastapi.testclient import TestClient
from test_sync_and_auth import _client, _login

from app.core import gzip_compression
from app.core.gzip_compression import SelectiveGZipMiddleware


BODY = b'{"data":"' + b"x" * 489 + b'"}'


def test_only_public_starlette_types_imported():
    tree = ast.parse(inspect.getsource(gzip_compression))
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and (node.module or "").startswith("starlette"):
            assert node.module == "starlette.types"
        if isinstance(node, ast.Import):
            assert not any(alias.name.startswith("starlette") for alias in node.names)


async def _response(
    *, encoding=b"gzip", path="/api/v1/tasks", method="GET", status=200,
    media=b"application/json; charset=utf-8", extra=(), body=BODY, root_path="",
):
    headers = [(b"content-type", media), (b"content-length", str(len(body)).encode()), *extra]
    scope = {
        "type": "http", "method": method, "path": path, "root_path": root_path,
        "headers": [] if encoding is None else [(b"accept-encoding", encoding)],
    }
    sent = []

    async def send(message):
        sent.append(message)

    async def app(scope, receive, send):
        await send({"type": "http.response.start", "status": status, "headers": headers.copy()})
        await send({"type": "http.response.body", "body": body})

    await SelectiveGZipMiddleware(app)(scope, None, send)
    start, data = sent
    assert start["status"] == status
    return start["headers"], data["body"], headers


@pytest.mark.asyncio
@pytest.mark.parametrize("media", [
    b"application/json; charset=utf-8", b"application/problem+json", b"text/plain",
    b"text/javascript", b"application/javascript", b"application/xml", b"application/feed+xml",
    b"image/svg+xml",
])
async def test_gzip_at_threshold_preserves_raw_headers(media):
    extra = [(b"vary", b"Origin"), (b"link", b"a"), (b"link", b"b")]
    headers, encoded, _ = await _response(media=media, encoding=b"br, GZip; q=0.5", extra=extra)
    assert len(BODY) == 500
    assert gzip.decompress(encoded) == BODY
    assert (b"content-type", media) in headers
    assert (b"content-encoding", b"gzip") in headers
    assert [value for name, value in headers if name == b"content-length"] == [str(len(encoded)).encode()]
    assert [value for name, value in headers if name == b"link"] == [b"a", b"b"]
    assert [value for name, value in headers if name == b"vary"] == [b"Origin", b"Accept-Encoding"]


@pytest.mark.asyncio
@pytest.mark.parametrize("encoding", [
    None, b"identity", b"xgzip", b"gzip;q=0", b"br, gzip; Q=0.00, *;q=1", b"gzip;q=bad",
    b"gzip;q=0.5, identity;q=1", b"*;q=0",
])
async def test_identity_variant_still_varies(encoding):
    headers, body, original = await _response(encoding=encoding)
    assert body == BODY
    assert headers == [*original, (b"vary", b"Accept-Encoding")]


@pytest.mark.asyncio
@pytest.mark.parametrize("vary", [b"Cookie, aCcEpT-EnCoDiNg", b"*"])
async def test_vary_already_covers_encoding(vary):
    extra = [(b"vary", b"Origin"), (b"vary", vary)]
    headers, _, _ = await _response(extra=extra)
    assert [pair for pair in headers if pair[0] == b"vary"] == extra


@pytest.mark.asyncio
@pytest.mark.parametrize("options", [
    {"method": "HEAD"}, {"status": 103}, {"status": 204}, {"status": 205}, {"status": 206},
    {"status": 304}, {"status": 302, "body": b""}, {"body": b'"' + b"x" * 497 + b'"'},
    {"media": b"text/event-stream; charset=utf-8"}, {"media": b"image/png"},
    {"media": b"application/octet-stream"}, {"extra": [(b"content-encoding", b"br")]},
    {"extra": [(b"content-encoding", b"gzip")]}, {"extra": [(b"transfer-encoding", b"chunked")]},
    {"extra": [(b"x-accel-buffering", b"no")]}, {"extra": [(b"content-range", b"bytes 0-499/900")]},
    {"extra": [(b"set-cookie", b"a=1"), (b"set-cookie", b"b=2")]},
    {"extra": [(b"cache-control", b"max-age=1"), (b"cache-control", b"public, NO-STORE")]},
    {"extra": [(b"cache-control", b"private, no-cache")]},
    {"extra": [(b"cache-control", b"no-transform")]},
    {"extra": [(b"authorization", b"Bearer example")]},
    {"extra": [(b"www-authenticate", b"Bearer")]},
    {"path": "/api/v1/auth"}, {"path": "/api/v1/auth/login"}, {"path": "/api/v1/oauth/token"},
    {"path": "/oauth/register"}, {"path": "/mcp/oauth/token"}, {"path": "/api/v1/admin/invites"},
    {"path": "/api/v1/calendar/feed-token"}, {"path": "/prefix/oauth/token", "root_path": "/prefix"},
])
async def test_exclusions_are_byte_for_byte_unchanged(options):
    headers, body, original = await _response(**options)
    assert headers == original
    assert body == options.get("body", BODY)


@pytest.mark.asyncio
@pytest.mark.parametrize("encoding", [b"gzip", b"br, *;q=0.4"])
@pytest.mark.parametrize("path,extra", [
    ("/api/v1/calendar/feed/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.ics", [(b"cache-control", b"no-cache")]),
    ("/api/v1/calendar/export.ics", [(b"cache-control", b"no-store")]),
    ("/prefix/api/v1/calendar/export.ics", [(b"cache-control", b"no-store")]),
])
async def test_calendar_ics_routes_compress_while_preserving_cache_control(path, extra, encoding):
    root_path = "/prefix" if path.startswith("/prefix/") else ""
    headers, encoded, _ = await _response(
        path=path,
        root_path=root_path,
        encoding=encoding,
        media=b"text/calendar; charset=utf-8",
        extra=extra,
    )
    assert gzip.decompress(encoded) == BODY
    assert (b"content-encoding", b"gzip") in headers
    assert (b"vary", b"Accept-Encoding") in headers
    assert extra[0] in headers


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["websocket", "lifespan"])
async def test_non_http_passthrough(kind):
    scope = {"type": kind}
    receive, send = object(), object()
    calls = []

    async def app(*args):
        calls.append(args)

    await SelectiveGZipMiddleware(app)(scope, receive, send)
    assert calls == [(scope, receive, send)]


@pytest.mark.asyncio
@pytest.mark.parametrize("media,headers", [
    ("text/event-stream", {}), ("text/plain", {}), ("text/plain", {"Content-Length": "1000"}),
    ("text/plain", {"X-Accel-Buffering": "no"}), ("text/plain", {"Transfer-Encoding": "chunked"}),
])
async def test_streaming_response_delivers_each_chunk_before_requesting_the_next(media, headers):
    sent = []

    async def send(message):
        sent.append(message)

    async def receive():
        await asyncio.Event().wait()

    async def chunks():
        if "Content-Length" not in headers:
            assert sent[0]["type"] == "http.response.start"
        for index in (1, 2):
            yield BODY
            assert len(sent) == index + 1
            assert sent[-1] == {"type": "http.response.body", "body": BODY, "more_body": True}

    response = StreamingResponse(chunks(), media_type=media, headers=headers)
    scope = {
        "type": "http", "method": "GET", "path": "/stream", "asgi": {"spec_version": "2.4"},
        "headers": [(b"accept-encoding", b"gzip")],
    }
    await SelectiveGZipMiddleware(response)(scope, receive, send)
    assert sent[0]["headers"] == response.raw_headers
    assert sent[-1] == {"type": "http.response.body", "body": b"", "more_body": False}


def _seed_sync_tasks(client: TestClient, token: str, count: int = 12) -> None:
    mutations = [
        {
            "client_mutation_id": str(uuid4()),
            "entity_type": "task",
            "entity_id": str(uuid4()),
            "op": "upsert",
            "payload": {
                "title": f"Low-bandwidth sync task {idx}",
                "description": (
                    "Detailed task notes repeated across sync payloads to ensure "
                    "representative JSON structure and high compressibility."
                ),
            },
        }
        for idx in range(count)
    ]
    pushed = client.post(
        "/api/v1/sync/push",
        json={"mutations": mutations},
        headers={"Authorization": f"Bearer {token}"},
    )
    assert pushed.status_code == 200, pushed.text


def test_sync_endpoints_compress_large_json_and_reduce_wire_size(tmp_path) -> None:
    origin = "https://app.example.test"
    with _client(tmp_path, cors_origins=[origin]) as client:
        result, _ = _login(client)
        token = result["access_token"]
        _seed_sync_tasks(client, token, count=12)

        for path in ("/api/v1/sync/snapshot", "/api/v1/sync/pull?since_seq=0"):
            compressed = client.get(
                path,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept-Encoding": "gzip",
                    "Origin": origin,
                },
            )
            assert compressed.status_code == 200, compressed.text
            assert compressed.headers.get("content-encoding") == "gzip"
            vary_tokens = {
                token_part.strip().lower()
                for token_part in compressed.headers.get("vary", "").split(",")
                if token_part.strip()
            }
            assert "accept-encoding" in vary_tokens
            assert compressed.headers.get("access-control-allow-origin") == origin

            raw_uncompressed_bytes = len(compressed.content)
            wire_compressed_bytes = int(compressed.headers["content-length"])
            assert raw_uncompressed_bytes >= 500
            assert wire_compressed_bytes < raw_uncompressed_bytes * 0.5

            plain = client.get(
                path,
                headers={
                    "Authorization": f"Bearer {token}",
                    "Accept-Encoding": "identity",
                },
            )
            assert plain.status_code == 200, plain.text
            assert "content-encoding" not in plain.headers
            assert "accept-encoding" in plain.headers["vary"].lower()
            assert plain.json() == compressed.json()


def test_precompressed_binary_and_range_file_responses_skip_gzip(tmp_path) -> None:
    with _client(tmp_path) as client:
        png = client.get("/icons/dailyos-512.png", headers={"Accept-Encoding": "gzip"})
        assert png.status_code == 200
        assert png.headers.get("content-type", "").startswith("image/png")
        assert len(png.content) >= 500
        assert "content-encoding" not in png.headers

        partial = client.get(
            "/icons/dailyos-logo.svg",
            headers={"Accept-Encoding": "gzip", "Range": "bytes=0-599"},
        )
        assert partial.status_code == 206
        assert "content-encoding" not in partial.headers
        assert partial.headers.get("content-range", "").startswith("bytes 0-599/")
        assert len(partial.content) == 600
