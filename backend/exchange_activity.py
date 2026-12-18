"""Record safe exchange activity in the caller's database transaction."""

from backend.exchange_settings import utc_now


def record_activity(
    connection, group_id, event_type, actor_id, participant_id=None, draw_version_id=None
):
    result = connection.execute(
        """
        INSERT INTO exchange_activity (
            group_id, type, actor_id, actor_name, participant_id, participant_name,
            created_at, draw_version_id
        )
        SELECT ?, ?, u.id, u.name, p.id, member.name, ?, ?
        FROM users AS u
        LEFT JOIN participants AS p ON p.group_id = ? AND p.id = ?
        LEFT JOIN users AS member ON member.id = p.user_id
        WHERE u.id = ?
        """,
        (
            group_id, event_type, int(utc_now().timestamp()), draw_version_id,
            group_id, participant_id, actor_id,
        ),
    )
    if result.rowcount != 1:
        raise RuntimeError("Activity event could not be recorded.")
    return result.lastrowid


def record_notification(connection, user_id, group_id, activity_id, notification_type, dedupe_key):
    connection.execute(
        """
        INSERT INTO notifications (
            user_id, group_id, activity_id, type, dedupe_key, created_at
        )
        SELECT ?, ?, id, ?, ?, created_at
        FROM exchange_activity
        WHERE id = ? AND group_id = ?
        ON CONFLICT DO NOTHING
        """,
        (user_id, group_id, notification_type, dedupe_key, activity_id, group_id),
    )


def notify_organiser(connection, group_id, activity_id, notification_type, dedupe_key):
    organiser = connection.execute(
        'SELECT owner_id FROM "groups" WHERE id = ?', (group_id,)
    ).fetchone()
    if organiser is not None:
        record_notification(
            connection, organiser["owner_id"], group_id, activity_id, notification_type, dedupe_key
        )


def notify_active_members(connection, group_id, activity_id, notification_type, dedupe_key):
    members = connection.execute(
        "SELECT user_id FROM participants WHERE group_id = ? AND active = 1", (group_id,)
    )
    for member in members:
        record_notification(
            connection, member["user_id"], group_id, activity_id, notification_type, dedupe_key
        )
