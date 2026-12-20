CREATE TEMP TABLE notifications_v15_backup AS
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications;

DROP TABLE notifications;

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    activity_id INTEGER REFERENCES exchange_activity (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'approval_required', 'repair_required', 'draw_active', 'draw_invalidated',
        'exchange_disbanded',
        'restriction_request_received', 'restriction_request_approved',
        'restriction_request_rejected', 'redraw_request_received',
        'redraw_request_approved', 'redraw_request_rejected',
        'wishlist_reminder', 'gift_deadline_reminder', 'event_day_reminder'
    )),
    dedupe_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE (user_id, activity_id),
    UNIQUE (user_id, dedupe_key)
);

INSERT INTO notifications
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications_v15_backup;

DROP TABLE notifications_v15_backup;

CREATE INDEX notifications_by_user
    ON notifications (user_id, id DESC);

CREATE INDEX notifications_unread_by_user
    ON notifications (user_id, id DESC) WHERE read_at IS NULL;
