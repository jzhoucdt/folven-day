from __future__ import annotations

from uuid import UUID

import jwt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import decode_access_token
from app.db.models import User
from app.db.session import get_session
from app.services.auth_verification import (
    AccountDisabledError,
    InvalidSessionError,
    verify_access_session,
)
from app.ws.hub import WebSocketHub

bearer = HTTPBearer(auto_error=False)


async def get_current_user(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    session: AsyncSession = Depends(get_session),
) -> User:
    unauthorized = HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired access token")
    if credentials is None:
        raise unauthorized
    try:
        claims = decode_access_token(credentials.credentials, request.app.state.settings)
        user_id, session_id = UUID(claims["sub"]), UUID(claims["sid"])
    except (jwt.PyJWTError, KeyError, ValueError, TypeError):
        raise unauthorized from None
    try:
        user, device = await verify_access_session(
            session, user_id, session_id, touch_last_active=True
        )
    except InvalidSessionError:
        raise unauthorized from None
    except AccountDisabledError:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Account is disabled") from None
    request.state.current_session_id = device.id
    return user


def get_ws_hub(request: Request) -> WebSocketHub:
    ws_hub = getattr(request.app.state, "ws_hub", None)
    if ws_hub is None:
        raise RuntimeError("WebSocketHub is not initialized on application.state.ws_hub")
    return ws_hub


__all__ = ["bearer", "get_current_user", "get_ws_hub"]
