"""Local SQLite-backed scheduler for private exchange deadline reminders."""

import asyncio
import logging
import sqlite3
from datetime import date, datetime, time, timedelta, timezone
from zoneinfo import ZoneInfo

from backend.database import connect_database
from backend.exchange_settings import utc_now


LOGGER = logging.getLogger(__name__)
REMINDER_POLL_SECONDS = 30

REMINDER_DEFINITIONS = (
    ("wishlist_deadline", "wishlist_reminder", "wishlist_reminders_enabled", True, False),
    (
        "gift_preparation_deadline",
        "gift_deadline_reminder",
        "gift_deadline_reminders_enabled",
        False,
        False,
    ),
    ("exchange_date", "event_day_reminder", "event_day_reminders_enabled", False, True),
)


def scheduled_time(deadline, time_zone, *, event_day):
    reminder_date = deadline if event_day else deadline - timedelta(days=1)
    return datetime.combine(reminder_date, time(9), tzinfo=ZoneInfo(time_zone))


def process_due_reminders(database_path, now=None):
    now = now or utc_now()
    if now.tzinfo is None or now.utcoffset() is None:
        raise ValueError("The scheduler clock must be timezone-aware.")
    now_utc = now.astimezone(timezone.utc)
    now_timestamp = int(now_utc.timestamp())
    delivered = 0
    skipped = 0

    with connect_database(database_path, write=True) as connection:
        groups = connection.execute(
            """
            SELECT id, time_zone, exchange_date, wishlist_deadline, gift_preparation_deadline
            FROM "groups"
            WHERE archived_at IS NULL
            """
        ).fetchall()
        for group in groups:
            members = connection.execute(
                """
                SELECT p.id AS participant_id, p.user_id,
                       p.wishlist_completed_at AS completed_at,
                       COALESCE(np.wishlist_reminders_enabled, 1) AS wishlist_reminders_enabled,
                       COALESCE(np.gift_deadline_reminders_enabled, 1) AS gift_deadline_reminders_enabled,
                       COALESCE(np.event_day_reminders_enabled, 1) AS event_day_reminders_enabled
                FROM participants AS p
                LEFT JOIN notification_preferences AS np ON np.user_id = p.user_id
                WHERE p.group_id = ? AND p.active = 1
                """,
                (group["id"],),
            ).fetchall()
            local_now = now_utc.astimezone(ZoneInfo(group["time_zone"]))

            for deadline_field, reminder_type, preference_field, skip_completed, event_day in REMINDER_DEFINITIONS:
                date_value = group[deadline_field]
                if date_value is None:
                    continue
                deadline = date.fromisoformat(date_value)
                due_at = scheduled_time(deadline, group["time_zone"], event_day=event_day)
                if now_utc < due_at.astimezone(timezone.utc) or local_now.date() > deadline:
                    continue
                for member in members:
                    existing = connection.execute(
                        """
                        SELECT 1 FROM reminder_deliveries
                        WHERE group_id = ? AND user_id = ? AND reminder_type = ? AND deadline_date = ?
                        """,
                        (group["id"], member["user_id"], reminder_type, deadline.isoformat()),
                    ).fetchone()
                    if existing is not None:
                        continue

                    should_skip = not member[preference_field]
                    if skip_completed and member["completed_at"] is not None:
                        should_skip = True
                    status = "skipped" if should_skip else "delivered"
                    if not should_skip:
                        dedupe_key = (
                            f"reminder:{group['id']}:{member['user_id']}:"
                            f"{reminder_type}:{deadline.isoformat()}"
                        )
                        notification = connection.execute(
                            """
                            INSERT INTO notifications (
                                user_id, group_id, activity_id, type, dedupe_key, created_at
                            )
                            VALUES (?, ?, NULL, ?, ?, ?)
                            ON CONFLICT (user_id, dedupe_key) DO NOTHING
                            RETURNING id
                            """,
                            (
                                member["user_id"],
                                group["id"],
                                reminder_type,
                                dedupe_key,
                                now_timestamp,
                            ),
                        ).fetchone()
                        if notification is None:
                            existing_notification = connection.execute(
                                """
                                SELECT 1 FROM notifications
                                WHERE user_id = ? AND dedupe_key = ?
                                """,
                                (member["user_id"], dedupe_key),
                            ).fetchone()
                            status = "delivered" if existing_notification is not None else "skipped"
                        else:
                            delivered += 1
                    connection.execute(
                        """
                        INSERT INTO reminder_deliveries (
                            group_id, user_id, reminder_type, deadline_date, scheduled_for,
                            status, processed_at
                        )
                        VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            group["id"],
                            member["user_id"],
                            reminder_type,
                            deadline.isoformat(),
                            int(due_at.timestamp()),
                            status,
                            now_timestamp,
                        ),
                    )
                    if should_skip:
                        skipped += 1

    return {"delivered": delivered, "skipped": skipped}


async def run_reminder_scheduler(database_path, stop_event):
    while not stop_event.is_set():
        try:
            await asyncio.to_thread(process_due_reminders, database_path)
        except sqlite3.Error:
            LOGGER.exception("Scheduled reminders could not be processed.")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=REMINDER_POLL_SECONDS)
        except asyncio.TimeoutError:
            pass
