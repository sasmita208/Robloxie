"""Private in-app notification routes."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Query, Request
from pydantic import BaseModel, ConfigDict, StrictBool, model_validator

from backend.database import connect_database
from backend.groups import CurrentUser
from backend.exchange_settings import utc_now


router = APIRouter(prefix="/notifications", tags=["Notifications"])
NotificationID = Annotated[int, Path(gt=0, le=2**63 - 1)]
NotificationType = Literal[
    "approval_required",
    "repair_required",
    "draw_active",
    "draw_invalidated",
    "exchange_disbanded",
    "restriction_request_received",
    "restriction_request_approved",
    "restriction_request_rejected",
    "redraw_request_received",
    "redraw_request_approved",
    "redraw_request_rejected",
    "wishlist_reminder",
    "gift_deadline_reminder",
    "event_day_reminder",
]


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


class NotificationPreferencesPatch(BaseModel):
    model_config = ConfigDict(extra="forbid")

    wishlist_reminders_enabled: StrictBool | None = None
    gift_deadline_reminders_enabled: StrictBool | None = None
    event_day_reminders_enabled: StrictBool | None = None

    @model_validator(mode="after")
    def require_preference_changes(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one reminder preference.")
        if any(getattr(self, field) is None for field in self.model_fields_set):
            raise ValueError("Reminder preferences cannot be null.")
        return self


def preference_response(row):
    return {
        "wishlist_reminders_enabled": bool(row["wishlist_reminders_enabled"]),
        "gift_deadline_reminders_enabled": bool(row["gift_deadline_reminders_enabled"]),
        "event_day_reminders_enabled": bool(row["event_day_reminders_enabled"]),
    }


def notification_response(row):
    values = dict(row)
    values["created_at"] = datetime.fromtimestamp(values["created_at"], timezone.utc)
    if values["read_at"] is not None:
        values["read_at"] = datetime.fromtimestamp(values["read_at"], timezone.utc)
    return Notification(**values)


@router.get("/preferences")
def get_notification_preferences(request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        row = connection.execute(
            """
            SELECT wishlist_reminders_enabled, gift_deadline_reminders_enabled,
                   event_day_reminders_enabled
            FROM notification_preferences WHERE user_id = ?
            """,
            (user.id,),
        ).fetchone()
    if row is None:
        return {
            "wishlist_reminders_enabled": True,
            "gift_deadline_reminders_enabled": True,
            "event_day_reminders_enabled": True,
        }
    return preference_response(row)


@router.patch("/preferences")
def patch_notification_preferences(
    data: NotificationPreferencesPatch,
    request: Request,
    user: CurrentUser,
):
    changes = data.model_dump(exclude_unset=True)
    with connect_database(request.app.state.database_path, write=True) as connection:
        row = connection.execute(
            """
            SELECT wishlist_reminders_enabled, gift_deadline_reminders_enabled,
                   event_day_reminders_enabled
            FROM notification_preferences WHERE user_id = ?
            """,
            (user.id,),
        ).fetchone()
        preferences = (
            preference_response(row)
            if row is not None
            else {
                "wishlist_reminders_enabled": True,
                "gift_deadline_reminders_enabled": True,
                "event_day_reminders_enabled": True,
            }
        )
        preferences.update(changes)
        connection.execute(
            """
            INSERT INTO notification_preferences (
                user_id, wishlist_reminders_enabled, gift_deadline_reminders_enabled,
                event_day_reminders_enabled
            )
            VALUES (?, ?, ?, ?)
            ON CONFLICT (user_id) DO UPDATE SET
                wishlist_reminders_enabled = excluded.wishlist_reminders_enabled,
                gift_deadline_reminders_enabled = excluded.gift_deadline_reminders_enabled,
                event_day_reminders_enabled = excluded.event_day_reminders_enabled
            """,
            (
                user.id,
                preferences["wishlist_reminders_enabled"],
                preferences["gift_deadline_reminders_enabled"],
                preferences["event_day_reminders_enabled"],
            ),
        )
    return preferences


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
