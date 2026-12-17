"""Private in-app notification routes."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel

from backend.database import connect_database
from backend.groups import CurrentUser
from backend.exchange_settings import utc_now


router = APIRouter(prefix="/notifications", tags=["Notifications"])
NotificationID = Annotated[int, Path(gt=0, le=2**63 - 1)]
NotificationType = Literal["approval_required", "repair_required", "draw_active"]


class Notification(BaseModel):
    id: int
    type: NotificationType
    group_id: int
    created_at: datetime
    read_at: datetime | None


class NotificationPage(BaseModel):
    notifications: list[Notification]
    next_before_id: int | None


class MarkReadInput(BaseModel):
    read: Literal[True]


class MarkAllReadResult(BaseModel):
    updated_count: int


def notification_response(row):
    values = dict(row)
    values["created_at"] = datetime.fromtimestamp(values["created_at"], timezone.utc)
    if values["read_at"] is not None:
        values["read_at"] = datetime.fromtimestamp(values["read_at"], timezone.utc)
    return Notification(**values)


@router.get("", response_model=NotificationPage)
def list_notifications(
    request: Request,
    user: CurrentUser,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    before_id: Annotated[int | None, Query(gt=0)] = None,
):
    with connect_database(request.app.state.database_path) as connection:
        rows = connection.execute(
            """
            SELECT id, type, group_id, created_at, read_at
            FROM notifications
            WHERE user_id = ? AND (? IS NULL OR id < ?)
            ORDER BY id DESC LIMIT ?
            """,
            (user.id, before_id, before_id, limit + 1),
        ).fetchall()
    has_more = len(rows) > limit
    page_rows = rows[:limit]
    return NotificationPage(
        notifications=[notification_response(row) for row in page_rows],
        next_before_id=page_rows[-1]["id"] if has_more else None,
    )


@router.get("/unread-count")
def unread_count(request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        count = connection.execute(
            "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL",
            (user.id,),
        ).fetchone()[0]
    return {"unread_count": count}


@router.patch("/read-all", response_model=MarkAllReadResult)
def mark_all_read(request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        result = connection.execute(
            """
            UPDATE notifications SET read_at = ?
            WHERE user_id = ? AND read_at IS NULL
            """,
            (int(utc_now().timestamp()), user.id),
        )
    return MarkAllReadResult(updated_count=result.rowcount)


@router.patch("/{notification_id}", response_model=Notification)
def mark_read(
    notification_id: NotificationID,
    data: MarkReadInput,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        row = connection.execute(
            """
            UPDATE notifications SET read_at = COALESCE(read_at, ?)
            WHERE id = ? AND user_id = ?
            RETURNING id, type, group_id, created_at, read_at
            """,
            (int(utc_now().timestamp()), notification_id, user.id),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Notification not found.")
    return notification_response(row)
