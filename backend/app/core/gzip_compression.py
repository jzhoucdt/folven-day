import asyncio
import gzip

from starlette.types import ASGIApp, Message, Receive, Scope, Send


_MINIMUM_SIZE = 500
_SENSITIVE_PREFIXES = (
    "/api/v1/auth", "/api/v1/oauth", "/oauth", "/mcp/oauth",
    "/api/v1/admin", "/api/v1/calendar/feed-token",
)
_NO_STORE_COMPRESSIBLE_PATHS = ("/api/v1/calendar/export.ics",)
_EXCLUDED_HEADERS = {
    b"content-encoding", b"content-range", b"transfer-encoding", b"set-cookie",
    b"authorization", b"www-authenticate",
}


def _accepts_gzip(scope: Scope) -> bool:
    qualities: dict[bytes, float] = {}
    for name, value in scope.get("headers", ()):
        if name.lower() != b"accept-encoding":
            continue
        for item in value.lower().split(b","):
            encoding, *params = item.split(b";")
            encoding = encoding.strip()
            if encoding not in (b"gzip", b"identity", b"*"):
                continue
            weight = 1.0
            for param in params:
                key, _, quality = param.partition(b"=")
                if key.strip() == b"q":
                    try:
                        parsed = float(quality)
                    except ValueError:
                        parsed = 0.0
                    weight = min(weight, parsed if 0 <= parsed <= 1 else 0.0)
            qualities[encoding] = min(qualities.get(encoding, 1.0), weight)
    gzip_quality = qualities.get(b"gzip", qualities.get(b"*", 0.0))
    return gzip_quality > 0 and gzip_quality >= qualities.get(b"identity", 0.0)


def _eligible(start: Message, *, allow_no_store: bool = False) -> bool:
    if start["status"] < 200 or start["status"] in (204, 205, 206, 304):
        return False
    media_type = b""
    fixed_length = False
    blocked_cache = (b"private", b"no-transform") if allow_no_store else (b"private", b"no-store", b"no-transform")
    for name, value in start.get("headers", ()):
        name = name.lower()
        if name in _EXCLUDED_HEADERS:
            return False
        if name == b"content-length":
            fixed_length = value.isdigit()
        if name == b"x-accel-buffering" and value.strip().lower() == b"no":
            return False
        if name == b"cache-control" and any(
            directive.partition(b"=")[0].strip().lower() in blocked_cache
            for directive in value.split(b",")
        ):
            return False
        if name == b"content-type":
            media_type = value.partition(b";")[0].strip().lower()
    return fixed_length and (
        media_type.startswith(b"text/") and media_type != b"text/event-stream"
        or media_type in (b"application/json", b"application/javascript", b"application/xml", b"image/svg+xml")
        or media_type.startswith(b"application/") and media_type.endswith((b"+json", b"+xml"))
    )


async def _negotiate(scope: Scope, start: Message, message: Message) -> tuple[Message, Message]:
    if message["type"] != "http.response.body" or message.get("more_body"):
        return start, message
    body = message.get("body", b"")
    if len(body) < _MINIMUM_SIZE:
        return start, message

    headers = list(start["headers"])
    if not any(
        token.strip().lower() in (b"accept-encoding", b"*")
        for name, value in headers if name.lower() == b"vary"
        for token in value.split(b",")
    ):
        headers.append((b"vary", b"Accept-Encoding"))
    if _accepts_gzip(scope):
        encoded = await asyncio.to_thread(gzip.compress, body, compresslevel=6, mtime=0)
        headers = [(name, value) for name, value in headers if name.lower() != b"content-length"]
        headers.append((b"content-encoding", b"gzip"))
        headers.append((b"content-length", str(len(encoded)).encode()))
        message = {**message, "body": encoded}
    return {**start, "headers": headers}, message


class SelectiveGZipMiddleware:
    """Negotiate gzip for single-message text, JSON, XML, JS and SVG at least 500 bytes.

    Skip non-HTTP, HEAD, 1xx/204/205/206/304, ranges, SSE, missing Content-Length,
    Transfer-Encoding, X-Accel-Buffering: no and any existing Content-Encoding.
    Only hold the start event until the first body; never queue streaming chunks.
    Exclude auth, OAuth, admin and calendar feed-token routes, and responses with
    Set-Cookie, Authorization, WWW-Authenticate or private/no-store/no-transform
    (except /api/v1/calendar/export.ics which keeps Cache-Control: no-store).
    Request Authorization alone is fine: task and sync responses remain eligible.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or scope["method"] == "HEAD":
            await self.app(scope, receive, send)
            return
        path = scope["path"]
        root = scope.get("root_path", "")
        rel_path = path.removeprefix(root)
        if path.startswith(_SENSITIVE_PREFIXES) or rel_path.startswith(_SENSITIVE_PREFIXES):
            await self.app(scope, receive, send)
            return
        allow_no_store = path in _NO_STORE_COMPRESSIBLE_PATHS or rel_path in _NO_STORE_COMPRESSIBLE_PATHS

        pending: Message | None = None

        async def send_response(message: Message) -> None:
            nonlocal pending
            if message["type"] == "http.response.start" and _eligible(message, allow_no_store=allow_no_store):
                pending = message
                return
            if pending is not None:
                start, pending = pending, None
                start, message = await _negotiate(scope, start, message)
                await send(start)
            await send(message)

        await self.app(scope, receive, send_response)
