import json
from uuid import UUID

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from starlette.websockets import WebSocketState

from app.core.config import Settings
from app.core.security import decode_access_token
from app.services.auth_verification import (
    AccountDisabledError,
    InvalidSessionError,
    verify_access_session,
)
from app.ws.hub import WebSocketHub

router = APIRouter()


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket, token: str):
    settings: Settings = websocket.app.state.settings
    ws_hub: WebSocketHub = websocket.app.state.ws_hub
    try:
        payload = decode_access_token(token, settings)
        user_id = UUID(payload["sub"])
        session_id = UUID(payload["sid"])
    except Exception:
        await websocket.close(code=4401)
        return
    async def authorization_close_code() -> int | None:
        async with websocket.app.state.session_factory() as db:
            try:
                await verify_access_session(db, user_id, session_id, touch_last_active=False)
            except InvalidSessionError:
                return 4401
            except AccountDisabledError:
                return 4403
            return None

    if not await ws_hub.connect(user_id, session_id, websocket, authorization_close_code):
        return
    try:
        while True:
            text = await websocket.receive_text()
            is_ping = text == "ping"
            if not is_ping:
                try:
                    message = json.loads(text)
                except (TypeError, ValueError):
                    message = None
                is_ping = isinstance(message, dict) and message.get("type") == "ping"
            if is_ping and websocket.application_state == WebSocketState.CONNECTED:
                await ws_hub.send_text(user_id, websocket, "pong")
    except WebSocketDisconnect:
        pass
    finally:
        await ws_hub.disconnect(user_id, websocket)
