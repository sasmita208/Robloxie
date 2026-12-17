DROP TRIGGER IF EXISTS mark_group_drawn;

CREATE TABLE draw_versions (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    version_number INTEGER NOT NULL CHECK (version_number > 0),
    status TEXT NOT NULL CHECK (status IN ('active', 'pending_approval', 'superseded', 'rejected')),
    created_at INTEGER NOT NULL,
    created_by TEXT REFERENCES users (id),
    approved_at INTEGER,
    rejected_at INTEGER,
    participant_count INTEGER NOT NULL CHECK (participant_count > 0),
    roster_revision INTEGER NOT NULL CHECK (roster_revision >= 0),
    source_version_id INTEGER REFERENCES draw_versions (id),
    UNIQUE (group_id, version_number),
    UNIQUE (group_id, id)
);

CREATE UNIQUE INDEX one_active_draw_version_per_group
    ON draw_versions (group_id) WHERE status = 'active';
CREATE UNIQUE INDEX one_pending_draw_version_per_group
    ON draw_versions (group_id) WHERE status = 'pending_approval';

ALTER TABLE "groups" ADD COLUMN current_draw_version_id INTEGER
    REFERENCES draw_versions (id) ON DELETE SET NULL;
ALTER TABLE "groups" ADD COLUMN pending_draw_version_id INTEGER
    REFERENCES draw_versions (id) ON DELETE SET NULL;
ALTER TABLE "groups" ADD COLUMN recovery_source_version_id INTEGER
    REFERENCES draw_versions (id) ON DELETE SET NULL;
ALTER TABLE "groups" ADD COLUMN draw_revision INTEGER NOT NULL DEFAULT 0
    CHECK (draw_revision >= 0);

CREATE TRIGGER current_draw_version_group_insert
BEFORE INSERT ON "groups"
WHEN NEW.current_draw_version_id IS NOT NULL
 AND NOT EXISTS (
    SELECT 1 FROM draw_versions
    WHERE id = NEW.current_draw_version_id AND group_id = NEW.id
)
BEGIN
    SELECT RAISE(ABORT, 'current draw version belongs to another group');
END;

CREATE TRIGGER current_draw_version_group_update
BEFORE UPDATE OF current_draw_version_id, pending_draw_version_id, recovery_source_version_id ON "groups"
WHEN (NEW.current_draw_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM draw_versions
        WHERE id = NEW.current_draw_version_id AND group_id = NEW.id
    ))
 OR (NEW.pending_draw_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM draw_versions
        WHERE id = NEW.pending_draw_version_id AND group_id = NEW.id
    ))
 OR (NEW.recovery_source_version_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM draw_versions
        WHERE id = NEW.recovery_source_version_id AND group_id = NEW.id
    ))
BEGIN
    SELECT RAISE(ABORT, 'draw version belongs to another group');
END;

CREATE TABLE draw_version_assignments (
    group_id INTEGER NOT NULL,
    draw_version_id INTEGER NOT NULL,
    giver_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL,
    CHECK (giver_id <> recipient_id),
    PRIMARY KEY (group_id, draw_version_id, giver_id),
    UNIQUE (group_id, draw_version_id, recipient_id),
    UNIQUE (group_id, draw_version_id, giver_id, recipient_id),
    FOREIGN KEY (group_id, draw_version_id)
        REFERENCES draw_versions (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, giver_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, recipient_id)
        REFERENCES participants (group_id, id) ON DELETE CASCADE
) WITHOUT ROWID;

CREATE INDEX draw_version_assignments_by_recipient
    ON draw_version_assignments (group_id, draw_version_id, recipient_id);

CREATE TABLE gift_progress (
    group_id INTEGER NOT NULL,
    draw_version_id INTEGER NOT NULL,
    giver_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('planning', 'purchased', 'wrapped', 'ready_to_give')),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (group_id, draw_version_id, giver_id),
    FOREIGN KEY (group_id, draw_version_id, giver_id, recipient_id)
        REFERENCES draw_version_assignments (group_id, draw_version_id, giver_id, recipient_id)
        ON DELETE CASCADE
) WITHOUT ROWID;

UPDATE "groups"
SET draw_completed = 0
WHERE draw_completed = 1 AND needs_repair = 1;

UPDATE "groups" AS g
SET draw_completed = 0, needs_repair = 1
WHERE g.draw_completed = 1 AND (
    (SELECT COUNT(*) FROM participants AS p WHERE p.group_id = g.id AND p.active = 1) < 2
    OR (SELECT COUNT(*) FROM assignments AS a WHERE a.group_id = g.id) <>
       (SELECT COUNT(*) FROM participants AS p WHERE p.group_id = g.id AND p.active = 1)
    OR EXISTS (
        SELECT 1 FROM participants AS p
        LEFT JOIN assignments AS a ON a.group_id = p.group_id AND a.giver_id = p.id
        WHERE p.group_id = g.id AND p.active = 1 AND a.giver_id IS NULL
    )
    OR EXISTS (
        SELECT 1 FROM assignments AS a
        LEFT JOIN participants AS giver
            ON giver.group_id = a.group_id AND giver.id = a.giver_id AND giver.active = 1
        LEFT JOIN participants AS recipient
            ON recipient.group_id = a.group_id AND recipient.id = a.recipient_id AND recipient.active = 1
        WHERE a.group_id = g.id AND (giver.id IS NULL OR recipient.id IS NULL OR a.giver_id = a.recipient_id)
    )
    OR EXISTS (
        SELECT 1 FROM assignments AS a
        JOIN restrictions AS r ON r.group_id = a.group_id
            AND r.first_participant_id = MIN(a.giver_id, a.recipient_id)
            AND r.second_participant_id = MAX(a.giver_id, a.recipient_id)
        WHERE a.group_id = g.id
    )
    OR EXISTS (
        SELECT 1 FROM assignments AS a
        JOIN personal_restrictions AS r ON r.group_id = a.group_id
            AND r.giver_id = a.giver_id AND r.recipient_id = a.recipient_id
        JOIN participants AS giver ON giver.group_id = r.group_id AND giver.id = r.giver_id AND giver.active = 1
        JOIN participants AS recipient ON recipient.group_id = r.group_id
            AND recipient.id = r.recipient_id AND recipient.active = 1
        WHERE a.group_id = g.id
    )
);

INSERT INTO draw_versions (
    group_id, version_number, status, created_at, created_by, approved_at, participant_count, roster_revision
)
SELECT g.id, 1, 'active', CAST(strftime('%s', 'now') AS INTEGER), g.owner_id,
       CAST(strftime('%s', 'now') AS INTEGER),
       (SELECT COUNT(*) FROM participants AS p WHERE p.group_id = g.id AND p.active = 1), 1
FROM "groups" AS g
WHERE g.draw_completed = 1 AND g.needs_repair = 0;

INSERT INTO draw_version_assignments (group_id, draw_version_id, giver_id, recipient_id)
SELECT a.group_id, v.id, a.giver_id, a.recipient_id
FROM assignments AS a
JOIN draw_versions AS v ON v.group_id = a.group_id AND v.version_number = 1
WHERE v.status = 'active';

INSERT INTO gift_progress (group_id, draw_version_id, giver_id, recipient_id, status, updated_at)
SELECT a.group_id, a.draw_version_id, a.giver_id, a.recipient_id, 'planning', v.created_at
FROM draw_version_assignments AS a
JOIN draw_versions AS v ON v.id = a.draw_version_id;

UPDATE "groups"
SET current_draw_version_id = (
        SELECT id FROM draw_versions WHERE draw_versions.group_id = "groups".id AND status = 'active'
    ),
    draw_revision = CASE WHEN draw_completed = 1 THEN 1 ELSE 0 END
WHERE draw_completed = 1;

ALTER TABLE exchange_activity RENAME TO exchange_activity_v8;
CREATE TABLE exchange_activity (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'exchange_created', 'member_joined', 'member_departed', 'ownership_transferred',
        'invitation_regenerated', 'invitation_revoked', 'exchange_disbanded',
        'wishlist_completed', 'restrictions_submitted', 'draw_completed', 'draw_invalidated',
        'draw_repair_attempted', 'draw_pending_approval', 'draw_approved', 'draw_rejected',
        'replacement_recovered'
    )),
    actor_id TEXT NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    participant_id INTEGER,
    participant_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id, participant_id) REFERENCES participants (group_id, id)
);
INSERT INTO exchange_activity SELECT * FROM exchange_activity_v8;
DROP TABLE exchange_activity_v8;
CREATE INDEX exchange_activity_by_group ON exchange_activity (group_id, id);
