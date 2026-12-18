ALTER TABLE "groups" ADD COLUMN restrictions_finalised_at INTEGER;
ALTER TABLE "groups" ADD COLUMN restrictions_finalised_revision INTEGER;

UPDATE "groups"
SET restrictions_finalised_at = (
        SELECT COALESCE(v.approved_at, v.created_at)
        FROM draw_versions AS v
        WHERE v.group_id = "groups".id
          AND v.id = "groups".current_draw_version_id
          AND v.status = 'active'
    ),
    restrictions_finalised_revision = draw_revision
WHERE draw_completed = 1
  AND needs_repair = 0
  AND pending_draw_version_id IS NULL
  AND current_draw_version_id IS NOT NULL
  AND EXISTS (
      SELECT 1 FROM draw_versions AS v
      WHERE v.group_id = "groups".id
        AND v.id = "groups".current_draw_version_id
        AND v.status = 'active'
  );

CREATE TRIGGER invalidate_finalisation_after_restrictions_insert
AFTER INSERT ON restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = NEW.group_id;
END;
CREATE TRIGGER invalidate_finalisation_after_restrictions_update
AFTER UPDATE ON restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id IN (OLD.group_id, NEW.group_id);
END;

CREATE TRIGGER invalidate_finalisation_after_restrictions_delete
AFTER DELETE ON restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = OLD.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_personal_restrictions_insert
AFTER INSERT ON personal_restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = NEW.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_personal_restrictions_update
AFTER UPDATE ON personal_restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id IN (OLD.group_id, NEW.group_id);
END;

CREATE TRIGGER invalidate_finalisation_after_personal_restrictions_delete
AFTER DELETE ON personal_restrictions
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = OLD.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_restriction_request_insert
AFTER INSERT ON restriction_requests
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = NEW.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_restriction_request_update
AFTER UPDATE OF group_id, requester_id, target_id, status, behavior ON restriction_requests
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id IN (OLD.group_id, NEW.group_id);
END;

CREATE TRIGGER invalidate_finalisation_after_restriction_request_delete
AFTER DELETE ON restriction_requests
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = OLD.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_participant_insert
AFTER INSERT ON participants
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = NEW.group_id;
END;

CREATE TRIGGER invalidate_finalisation_after_participant_status_change
AFTER UPDATE OF active ON participants
WHEN OLD.active <> NEW.active
BEGIN
    UPDATE "groups"
    SET restrictions_finalised_at = NULL, restrictions_finalised_revision = NULL
    WHERE id = NEW.group_id;
END;
