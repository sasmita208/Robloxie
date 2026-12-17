ALTER TABLE "groups" ADD COLUMN replacement_user_id TEXT
    REFERENCES users (id) ON DELETE SET NULL;

ALTER TABLE participants ADD COLUMN preferred_recipient_id INTEGER
    REFERENCES participants (id) ON DELETE SET NULL;

-- Keep any surviving legacy matches as private preferences for recovery.
UPDATE participants
SET preferred_recipient_id = (
    SELECT recipient_id FROM assignments
    WHERE group_id = participants.group_id AND giver_id = participants.id
)
WHERE group_id IN (SELECT id FROM "groups" WHERE needs_repair = 1);
