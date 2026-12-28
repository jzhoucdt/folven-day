from fastapi import Request

from app.core.security import get_current_user
from app.ws.hub import WebSocketHub


def get_ws_hub(request: Request) -> WebSocketHub:
    ws_hub = getattr(request.app.state, "ws_hub", None)
    if ws_hub is None:
        raise RuntimeError("WebSocketHub is not initialized on application.state.ws_hub")
    return ws_hub


__all__ = ["get_current_user", "get_ws_hub"]
