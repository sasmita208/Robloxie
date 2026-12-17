ALTER TABLE participants ADD COLUMN wishlist_completed_at INTEGER;
ALTER TABLE participants ADD COLUMN restrictions_submitted_at INTEGER;
ALTER TABLE participants ADD COLUMN replacement_preparing INTEGER NOT NULL DEFAULT 0
    CHECK (replacement_preparing IN (0, 1));

CREATE TABLE wishlist_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    participant_id INTEGER NOT NULL REFERENCES participants (id) ON DELETE CASCADE,
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 100),
    description TEXT NOT NULL CHECK (length(description) <= 1000),
    product_url TEXT CHECK (length(product_url) <= 2083),
    estimated_price_cents INTEGER CHECK (estimated_price_cents BETWEEN 0 AND 99999999),
    priority TEXT NOT NULL CHECK (priority IN ('must_have', 'would_love', 'just_an_idea')),
    notes TEXT NOT NULL CHECK (length(notes) <= 1000)
);
CREATE INDEX wishlist_items_by_participant ON wishlist_items (participant_id, id);

CREATE TABLE personal_restrictions (
    group_id INTEGER NOT NULL,
    giver_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL CHECK (recipient_id <> giver_id),
    PRIMARY KEY (group_id, giver_id, recipient_id),
    FOREIGN KEY (group_id, giver_id) REFERENCES participants (group_id, id) ON DELETE CASCADE,
    FOREIGN KEY (group_id, recipient_id) REFERENCES participants (group_id, id) ON DELETE CASCADE
) WITHOUT ROWID;

ALTER TABLE exchange_activity RENAME TO exchange_activity_v7;
CREATE TABLE exchange_activity (
    id INTEGER PRIMARY KEY,
    group_id INTEGER NOT NULL REFERENCES "groups" (id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN (
        'exchange_created', 'member_joined', 'member_departed', 'ownership_transferred',
        'invitation_regenerated', 'invitation_revoked', 'exchange_disbanded',
        'wishlist_completed', 'restrictions_submitted'
    )),
    actor_id TEXT NOT NULL REFERENCES users (id),
    actor_name TEXT NOT NULL,
    participant_id INTEGER,
    participant_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (group_id, participant_id) REFERENCES participants (group_id, id)
);
INSERT INTO exchange_activity SELECT * FROM exchange_activity_v7;
DROP TABLE exchange_activity_v7;
CREATE INDEX exchange_activity_by_group ON exchange_activity (group_id, id);
