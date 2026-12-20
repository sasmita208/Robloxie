"""Manage the local SQLite database used by the FastAPI application."""

import sqlite3
from contextlib import closing, contextmanager
from hashlib import sha256
from pathlib import Path
from secrets import token_hex


DATABASE_PATH = Path(__file__).resolve().with_name("secret_santa.sqlite3")
SCHEMA_PATH = DATABASE_PATH.with_name("schema.sql")
GROUPS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "003_groups.sql"
EXCHANGES_MIGRATION = SCHEMA_PATH.parent / "migrations" / "004_exchanges.sql"
REPLACEMENTS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "005_replacements.sql"
PROFILES_MIGRATION = SCHEMA_PATH.parent / "migrations" / "006_profiles_sessions.sql"
EXCHANGE_MANAGEMENT_MIGRATION = SCHEMA_PATH.parent / "migrations" / "007_exchange_management.sql"
PARTICIPANT_PREFERENCES_MIGRATION = SCHEMA_PATH.parent / "migrations" / "008_participant_preferences.sql"
DRAW_VERSIONS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "009_draw_versions.sql"
NOTIFICATIONS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "010_notifications.sql"
RESTRICTION_REQUESTS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "011_restriction_requests.sql"
RESTRICTION_FINALISATION_MIGRATION = SCHEMA_PATH.parent / "migrations" / "012_restriction_finalisation.sql"
GENERAL_REDRAW_MIGRATION = SCHEMA_PATH.parent / "migrations" / "013_general_redraw.sql"
SCHEDULED_REMINDERS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "014_scheduled_reminders.sql"
DRAW_VERSION_ACTIVITY_MIGRATION = SCHEMA_PATH.parent / "migrations" / "015_draw_version_activity.sql"
SCHEMA_VERSION = 16
EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION = SCHEMA_PATH.parent / "migrations" / "016_exchange_disbanded_notifications.sql"


@contextmanager
def connect_database(path, *, write=False):
    """Open a connection with foreign keys enabled and close it after use."""
    with closing(sqlite3.connect(path)) as connection:
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        with connection:
            if write:
                # Lock before reading when a write depends on the current state.
                connection.execute("BEGIN IMMEDIATE")
            yield connection


def invitation_hash(code):
    return sha256(code.encode("ascii")).hexdigest()


def new_invitation_code(connection, *, check_retired=False):
    """Generate a code while the caller holds the database write lock."""
    for _ in range(5):
        code = token_hex(8).upper()
        if connection.execute(
            'SELECT 1 FROM "groups" WHERE invitation_code = ?', (code,)
        ).fetchone() is not None:
            continue
        if check_retired and connection.execute(
            "SELECT 1 FROM retired_invitation_codes WHERE code_hash = ?", (invitation_hash(code),)
        ).fetchone() is not None:
            continue
        return code
    raise RuntimeError("Could not generate a unique invitation code.")


def initialize_database(path=DATABASE_PATH):
    """Create or upgrade the SQLite schema in one explicit transaction."""
    with closing(sqlite3.connect(path, autocommit=True)) as connection:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute("BEGIN IMMEDIATE")
        version = connection.execute("PRAGMA user_version").fetchone()[0]
        if version < 2:
            connection.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        if version < 3:
            connection.executescript(GROUPS_MIGRATION.read_text(encoding="utf-8"))
            for (group_id,) in connection.execute('SELECT id FROM "groups"').fetchall():
                connection.execute(
                    'UPDATE "groups" SET invitation_code = ? WHERE id = ?',
                    (new_invitation_code(connection), group_id),
                )
        if version < 4:
            connection.executescript(EXCHANGES_MIGRATION.read_text(encoding="utf-8"))
        if version < 5:
            connection.executescript(REPLACEMENTS_MIGRATION.read_text(encoding="utf-8"))
        if version < 6:
            connection.executescript(PROFILES_MIGRATION.read_text(encoding="utf-8"))
        if version < 7:
            connection.executescript(EXCHANGE_MANAGEMENT_MIGRATION.read_text(encoding="utf-8"))
        if version < 8:
            connection.executescript(PARTICIPANT_PREFERENCES_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 8")
        if version < 9:
            connection.executescript(DRAW_VERSIONS_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 9")
        if version < 10:
            connection.executescript(NOTIFICATIONS_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 10")
        if version < 11:
            connection.executescript(RESTRICTION_REQUESTS_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 11")
        if version < 12:
            connection.executescript(RESTRICTION_FINALISATION_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 12")
        if version < 13:
            connection.executescript(GENERAL_REDRAW_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 13")
        if version < 14:
            connection.executescript(SCHEDULED_REMINDERS_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 14")
        if version < 15:
            connection.executescript(DRAW_VERSION_ACTIVITY_MIGRATION.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 15")
        if version < 16:
            connection.executescript(
                EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION.read_text(encoding="utf-8")
            )
            connection.execute("PRAGMA user_version = 16")

        connection.execute("COMMIT")


def database_is_ready(path=DATABASE_PATH):
    """Read the version from the existing database without creating a new file."""
    database_uri = f"{path.as_uri()}?mode=ro"
    try:
        with closing(sqlite3.connect(database_uri, uri=True)) as connection:
            version = connection.execute("PRAGMA user_version").fetchone()[0]
            return version >= SCHEMA_VERSION
    except sqlite3.Error:
        return False
