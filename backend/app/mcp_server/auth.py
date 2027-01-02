"""Personal access token authentication for the MCP endpoint."""

from __future__ import annotations

from dataclasses import dataclass
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from app.core.security import PAT_TOKEN_PATTERN as TOKEN_PATTERN
from app.services.auth_verification import (
    AccountDisabledError as ServiceAccountDisabledError,
    verify_pat,
)


@dataclass(frozen=True)
class McpPrincipal:
    user_id: UUID
    token_id: UUID
    scopes: frozenset[str]


class AuthenticationError(Exception):
    """Raised when the supplied personal access token is unusable."""


class AccountDisabledError(AuthenticationError):
    """Raised when a credential belongs to a disabled account."""


class ScopeError(Exception):
    """Raised when a token does not grant the required operation."""


async def authenticate_token(
    session: AsyncSession,
    authorization: str | None,
    client_ip: str | None = None,
) -> McpPrincipal:
    parts = (authorization or "").split()
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise AuthenticationError("Missing bearer token")
    token = parts[1]
    try:
        found = await verify_pat(
            token,
            session,
            active_only=False,
            raise_on_disabled=True,
            record_usage=True,
            client_ip=client_ip,
            throttle_seconds=60,
        )
    except ServiceAccountDisabledError as exc:
        raise AccountDisabledError(str(exc)) from None
    if found is None:
        raise AuthenticationError("Invalid token")
    principal = McpPrincipal(found.user_id, found.id, frozenset(found.scopes_json or []))
    if session.dirty:
        await session.commit()
    return principal


def require_scope(principal: McpPrincipal, scope: str) -> None:
    if scope not in principal.scopes and "admin" not in principal.scopes:
        raise ScopeError(f"Token requires the {scope!r} scope")


__all__ = [
    "AccountDisabledError",
    "AuthenticationError",
    "McpPrincipal",
    "ScopeError",
    "TOKEN_PATTERN",
    "authenticate_token",
    "require_scope",
]
