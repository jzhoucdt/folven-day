from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.crud_helpers import dump_model, raise_http_for_domain_error
from app.api.deps import get_current_user
from app.db.session import get_session
from app.services import tasks as task_service
from app.services.domain_common import DomainError
from app.services.sync_engine import TaskStatus

router = APIRouter(tags=["tasks"])


class TaskWrite(BaseModel):
    model_config = ConfigDict(extra="allow")

    status: TaskStatus = "todo"
    completed_at: datetime | None = None


@router.get("/tasks")
async def list_tasks(
    status: TaskStatus | None = None, project_id: UUID | None = None, include_completed: bool = False,
    user=Depends(get_current_user), db: AsyncSession = Depends(get_session),
):
    rows = await task_service.list_tasks(
        db, user.id, status=status, project_id=project_id, include_completed=include_completed,
    )
    return [dump_model(row) for row in rows]


@router.post("/tasks", status_code=201)
async def create_task(data: TaskWrite, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.create_task_from_dict(db, user.id, data.model_dump(exclude_unset=True))
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.get("/tasks/{task_id}")
async def get_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        task, subtasks, comments = await task_service.get_task_with_relations(db, user.id, task_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    result = dump_model(task)
    result["subtasks"] = [dump_model(row) for row in subtasks]
    result["comments"] = [dump_model(row) for row in comments]
    return result


@router.patch("/tasks/{task_id}")
async def patch_task(task_id: UUID, data: TaskWrite, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.update_task_from_dict(db, user.id, task_id, data.model_dump(exclude_unset=True))
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.post("/tasks/{task_id}/abandon")
async def abandon_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.abandon_task(db, user.id, task_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.delete("/tasks/{task_id}", status_code=204)
async def delete_task(task_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await task_service.delete_task(db, user.id, task_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.post("/tasks/{task_id}/subtasks", status_code=201)
async def create_subtask(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.create_subtask_from_dict(db, user.id, task_id, data)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.patch("/subtasks/{subtask_id}")
async def patch_subtask(subtask_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.update_subtask_from_dict(db, user.id, subtask_id, data)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.get("/subtasks/{subtask_id}")
async def get_subtask(subtask_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.get_subtask(db, user.id, subtask_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.delete("/subtasks/{subtask_id}", status_code=204)
async def delete_subtask(subtask_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await task_service.delete_subtask(db, user.id, subtask_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


async def _create_comment(task_id: UUID, data: dict[str, Any], kind: str, user, db: AsyncSession):
    try:
        row = await task_service.create_comment_from_dict(db, user.id, task_id, data, kind=kind)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.post("/tasks/{task_id}/comments", status_code=201)
async def create_comment(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return await _create_comment(task_id, data, "comment", user, db)


@router.post("/tasks/{task_id}/logs", status_code=201)
async def create_task_log(task_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    return await _create_comment(task_id, data, "log", user, db)


@router.patch("/task-comments/{comment_id}")
async def patch_comment(comment_id: UUID, data: dict[str, Any], user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.update_comment(db, user.id, comment_id, data)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.get("/task-comments/{comment_id}")
async def get_comment(comment_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        row = await task_service.get_comment(db, user.id, comment_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)
    return dump_model(row)


@router.delete("/task-comments/{comment_id}", status_code=204)
async def delete_comment(comment_id: UUID, user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    try:
        await task_service.delete_comment(db, user.id, comment_id)
    except DomainError as exc:
        raise_http_for_domain_error(exc)


@router.get("/calendar/week")
async def week_view(start: date = Query(...), user=Depends(get_current_user), db: AsyncSession = Depends(get_session)):
    view = await task_service.get_calendar_week_view(db, user.id, start)
    mode = view["color_mode"]
    projects = view["projects"]
    tags = view["tags"]
    palette = {0: "#8A8A8A", 1: "#3B82F6", 2: "#F59E0B", 3: "#EF4444"}
    task_rows = []
    for task in view["tasks"]:
        record = dump_model(task)
        color, opacity = None, 1.0
        if mode == "priority":
            color = palette.get(task.priority, palette[0])
        elif mode == "project" and task.project_id in projects:
            color = projects[task.project_id].color_hex
        elif mode == "tag":
            tag_id = str(task.tag_ids_json[0]) if task.tag_ids_json else None
            if tag_id in tags:
                color, opacity = tags[tag_id].color_hex, tags[tag_id].opacity
        record["resolved_color"] = color
        record["resolved_opacity"] = opacity
        task_rows.append(record)
    return {
        "start": view["start_day"].isoformat(),
        "end": (view["end_day"] - timedelta(days=1)).isoformat(),
        "color_mode": mode,
        "tasks": task_rows,
        "timeblocks": [dump_model(row) for row in view["sessions"]],
        "days": view["days"],
    }
