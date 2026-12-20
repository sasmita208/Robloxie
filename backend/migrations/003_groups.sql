ALTER TABLE "groups" ADD COLUMN budget_cents INTEGER CHECK (budget_cents BETWEEN 1 AND 99999999);
ALTER TABLE "groups" ADD COLUMN exchange_date TEXT;
ALTER TABLE "groups" ADD COLUMN invitation_code TEXT COLLATE NOCASE;
ALTER TABLE "groups" ADD COLUMN draw_completed INTEGER NOT NULL DEFAULT 0
    CHECK (draw_completed IN (0, 1));

CREATE UNIQUE INDEX groups_invitation_code ON "groups" (invitation_code);

UPDATE "groups"
SET draw_completed = 1
WHERE EXISTS (SELECT 1 FROM assignments WHERE assignments.group_id = "groups".id);

INSERT INTO participants (group_id, user_id)
SELECT id, owner_id FROM "groups" WHERE draw_completed = 0
ON CONFLICT(group_id, user_id) DO NOTHING;

CREATE TRIGGER mark_group_drawn
AFTER INSERT ON assignments
BEGIN
    UPDATE "groups" SET draw_completed = 1 WHERE id = NEW.group_id;
END;
