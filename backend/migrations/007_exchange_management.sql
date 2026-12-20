ALTER TABLE "groups" ADD COLUMN description TEXT;
ALTER TABLE "groups" ADD COLUMN currency TEXT
    CHECK (currency IN ('INR', 'USD', 'GBP', 'EUR', 'AUD'));
ALTER TABLE "groups" ADD COLUMN time_zone TEXT NOT NULL DEFAULT 'UTC';
ALTER TABLE "groups" ADD COLUMN wishlist_deadline TEXT;
ALTER TABLE "groups" ADD COLUMN restrictions_deadline TEXT;
ALTER TABLE "groups" ADD COLUMN draw_deadline TEXT;
ALTER TABLE "groups" ADD COLUMN archived_at INTEGER;
ALTER TABLE "groups" ADD COLUMN archived_by TEXT REFERENCES users (id);
ALTER TABLE "groups" ADD COLUMN invitation_expires_at INTEGER;
ALTER TABLE "groups" ADD COLUMN invitation_revoked_at INTEGER;

CREATE TABLE retired_invitation_codes (
    code_hash TEXT PRIMARY KEY NOT NULL
);

CREATE TABLE exchange_activity (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'exchange_created', 'member_joined', 'member_departed', 'ownership_transferred',
        'invitation_regenerated', 'invitation_revoked', 'exchange_disbanded'
    )),
    actor_id TEXT NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    participant_id INTEGER,
    participant_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id, participant_id) REFERENCES participants (group_id, id)
);
CREATE INDEX exchange_activity_by_group ON exchange_activity (group_id, id);
