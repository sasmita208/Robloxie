CREATE TABLE restriction_requests (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL,
    requester_id INTEGER NOT NULL,
    target_id INTEGER NOT NULL CHECK (target_id <> requester_id),
    reason TEXT CHECK (reason IS NULL OR length(reason) <= 500),
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
    behavior TEXT CHECK (behavior IS NULL OR behavior IN ('directional', 'bidirectional')),
    created_at INTEGER NOT NULL,
    decided_at INTEGER,
    CHECK (
        (status = 'pending' AND behavior IS NULL AND decided_at IS NULL)
        OR (status = 'approved' AND behavior IS NOT NULL AND decided_at IS NOT NULL)
        OR (status IN ('rejected', 'cancelled') AND behavior IS NULL AND decided_at IS NOT NULL)
    ),
    FOREIGN KEY (group_id, requester_id) REFERENCES participants (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, target_id) REFERENCES participants (group_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX one_pending_restriction_request_per_pair
    ON restriction_requests (group_id, requester_id, target_id) WHERE status = 'pending';
CREATE INDEX restriction_requests_pending_by_group
    ON restriction_requests (group_id, created_at, id) WHERE status = 'pending';
CREATE INDEX restriction_requests_by_requester
    ON restriction_requests (group_id, requester_id, id DESC);
CREATE INDEX restriction_requests_by_target
    ON restriction_requests (group_id, target_id, status, id);

CREATE TEMP TABLE notifications_v10_backup AS
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications;

DROP TABLE notifications;

ALTER TABLE exchange_activity RENAME TO exchange_activity_v10;
CREATE TABLE exchange_activity (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'exchange_created', 'member_joined', 'member_departed', 'ownership_transferred',
        'invitation_regenerated', 'invitation_revoked', 'exchange_disbanded',
        'wishlist_completed', 'restrictions_submitted', 'draw_completed', 'draw_invalidated',
        'draw_repair_attempted', 'draw_pending_approval', 'draw_approved', 'draw_rejected',
        'replacement_recovered', 'restriction_request_created', 'restriction_request_cancelled',
        'restriction_request_approved', 'restriction_request_rejected'
    )),
    actor_id TEXT NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    participant_id INTEGER,
    participant_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id, participant_id) REFERENCES participants (group_id, id)
);
INSERT INTO exchange_activity SELECT * FROM exchange_activity_v10;
DROP TABLE exchange_activity_v10;
CREATE INDEX exchange_activity_by_group ON exchange_activity (group_id, id);

CREATE TABLE notifications (
    id INTEGER PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL REFERENCES exchange_activity (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'approval_required', 'repair_required', 'draw_active',
        'restriction_request_received', 'restriction_request_approved',
        'restriction_request_rejected'
    )),
    dedupe_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    UNIQUE (user_id, activity_id),
    UNIQUE (user_id, dedupe_key)
);
INSERT INTO notifications
SELECT id, user_id, group_id, activity_id, type, dedupe_key, created_at, read_at
FROM notifications_v10_backup;
DROP TABLE notifications_v10_backup;

CREATE INDEX notifications_by_user
    ON notifications (user_id, id DESC);
CREATE INDEX notifications_unread_by_user
    ON notifications (user_id, id DESC) WHERE read_at IS NULL;
