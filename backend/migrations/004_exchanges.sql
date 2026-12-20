ALTER TABLE participants ADD COLUMN active INTEGER NOT NULL DEFAULT 1
    CHECK (active IN (0, 1));

ALTER TABLE "groups" ADD COLUMN needs_repair INTEGER NOT NULL DEFAULT 0
    CHECK (needs_repair IN (0, 1));

-- Keep incomplete or conflicting legacy draws private until repaired.
UPDATE "groups"
SET needs_repair = 1
WHERE draw_completed = 1 AND (
    (SELECT COUNT(*) FROM assignments WHERE group_id = "groups".id) < 2
    OR (SELECT COUNT(*) FROM assignments WHERE group_id = "groups".id)
        <> (SELECT COUNT(*) FROM participants WHERE group_id = "groups".id)
    OR EXISTS (
        SELECT 1
        FROM assignments AS a
        JOIN restrictions AS r ON r.group_id = a.group_id
            AND r.first_participant_id = min(a.giver_id, a.recipient_id)
            AND r.second_participant_id = max(a.giver_id, a.recipient_id)
        WHERE a.group_id = "groups".id
    )
);
