from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.models import User
from app.db.session import get_session
from app.services.auth_service import create_user_pat, list_user_pats, revoke_user_pat

router = APIRouter()


class PatCreateRequest(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    scopes: list[str] = ["read"]
    expires_at: datetime | None = None


@router.get("/pats")
async def list_pats(
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> list[dict]:
    return await list_user_pats(session, user.id)


@router.post("/pats", status_code=201)
async def create_pat(
    payload: PatCreateRequest,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> dict:
    return await create_user_pat(
        session,
        user.id,
        name=payload.name,
        scopes=payload.scopes,
        expires_at=payload.expires_at,
    )


@router.delete("/pats/{pat_id}", status_code=204)
async def delete_pat(
    pat_id: UUID,
    user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
) -> Response:
    await revoke_user_pat(session, user.id, pat_id)
    return Response(status_code=204)
