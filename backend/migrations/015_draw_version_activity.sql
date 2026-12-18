ALTER TABLE exchange_activity
    ADD COLUMN draw_version_id INTEGER REFERENCES draw_versions (id) ON DELETE SET NULL;

CREATE INDEX exchange_activity_by_draw_version
    ON exchange_activity (group_id, draw_version_id)
    WHERE draw_version_id IS NOT NULL;

CREATE TRIGGER exchange_activity_draw_version_group_insert
BEFORE INSERT ON exchange_activity
WHEN NEW.draw_version_id IS NOT NULL
 AND NOT EXISTS (
    SELECT 1 FROM draw_versions
    WHERE id = NEW.draw_version_id AND group_id = NEW.group_id
)
BEGIN
    SELECT RAISE(ABORT, 'activity draw version belongs to another group');
END;

CREATE TRIGGER exchange_activity_draw_version_group_update
BEFORE UPDATE OF group_id, draw_version_id ON exchange_activity
WHEN NEW.draw_version_id IS NOT NULL
 AND NOT EXISTS (
    SELECT 1 FROM draw_versions
    WHERE id = NEW.draw_version_id AND group_id = NEW.group_id
)
BEGIN
    SELECT RAISE(ABORT, 'activity draw version belongs to another group');
END;
