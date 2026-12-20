CREATE TABLE redraw_requests (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL,
    requester_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    CHECK (
        (status = 'pending' AND decided_at IS NULL)
        OR (status IN ('approved', 'rejected', 'cancelled') AND decided_at IS NOT NULL)
    ),
    FOREIGN KEY (group_id) REFERENCES "groups" (id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, requester_id) REFERENCES participants (group_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX one_pending_redraw_request_per_participant
    ON redraw_requests (group_id, requester_id) WHERE status = 'pending';
CREATE INDEX redraw_requests_by_group
    ON redraw_requests (group_id, status, id DESC);
CREATE INDEX redraw_requests_by_requester
    ON redraw_requests (group_id, requester_id, id DESC);

ALTER TABLE draw_versions ADD COLUMN redraw_reason TEXT
    CHECK (redraw_reason IS NULL OR length(redraw_reason) BETWEEN 1 AND 500);

CREATE TEMP TABLE notifications_v12_backup AS
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications;

DROP TABLE notifications;

ALTER TABLE exchange_activity RENAME TO exchange_activity_v12;
CREATE TABLE exchange_activity (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'exchange_created', 'member_joined', 'member_departed', 'ownership_transferred',
        'invitation_regenerated', 'invitation_revoked', 'exchange_disbanded',
        'wishlist_completed', 'restrictions_submitted', 'draw_completed', 'draw_invalidated',
        'draw_repair_attempted', 'draw_pending_approval', 'draw_approved', 'draw_rejected',
        'replacement_recovered', 'restriction_request_created', 'restriction_request_cancelled',
        'restriction_request_approved', 'restriction_request_rejected', 'draw_redrawn',
        'redraw_request_created', 'redraw_request_cancelled', 'redraw_request_approved',
        'redraw_request_rejected'
    )),
    actor_id TEXT NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    participant_id INTEGER,
    participant_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id, participant_id) REFERENCES participants (group_id, id)
);
INSERT INTO exchange_activity SELECT * FROM exchange_activity_v12;
DROP TABLE exchange_activity_v12;
CREATE INDEX exchange_activity_by_group ON exchange_activity (group_id, id);

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL REFERENCES exchange_activity (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'approval_required', 'repair_required', 'draw_active', 'draw_invalidated',
        'restriction_request_received', 'restriction_request_approved',
        'restriction_request_rejected', 'redraw_request_received',
        'redraw_request_approved', 'redraw_request_rejected'
    )),
    dedupe_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE (user_id, activity_id),
    UNIQUE (user_id, dedupe_key)
);
INSERT INTO notifications
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications_v12_backup;
DROP TABLE notifications_v12_backup;

CREATE INDEX notifications_by_user
    ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_by_user
    ON notifications (user_id, id DESC) WHERE read_at IS NULL;
