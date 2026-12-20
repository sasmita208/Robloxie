CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL REFERENCES exchange_activity (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('approval_required', 'repair_required', 'draw_active')),
    dedupe_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE (user_id, activity_id),
    UNIQUE (user_id, dedupe_key)
);

CREATE INDEX notifications_by_user
    ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_by_user
    ON notifications (user_id, id DESC) WHERE read_at IS NULL;
