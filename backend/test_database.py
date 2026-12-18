import sqlite3
import tempfile
import unittest
from pathlib import Path

from backend.database import connect_database, database_is_ready, initialize_database


class DatabaseTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = folder / "test.sqlite3"
        initialize_database(self.path)

    def seed_groups(self, connection):
        connection.executemany(
            "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)",
            [(name, name, f"{name}@example.com", "unused") for name in ("A", "B", "C", "D")],
        )
        connection.executemany(
            'INSERT INTO "groups" (id, name, owner_id) VALUES (?, ?, ?)',
            [(1, "First", "A"), (2, "Second", "D")],
        )
        connection.executemany(
            "INSERT INTO participants (id, group_id, user_id) VALUES (?, ?, ?)",
            [(1, 1, "A"), (2, 1, "B"), (3, 1, "C"), (4, 2, "D")],
        )

    def test_tables_exist_with_primary_keys_and_foreign_keys_enabled(self):
        expected = {
            "users", "groups", "participants", "wishlists", "restrictions", "assignments", "auth_sessions",
            "exchange_activity", "retired_invitation_codes", "wishlist_items", "personal_restrictions",
            "draw_versions", "draw_version_assignments", "gift_progress",
            "notifications", "restriction_requests", "redraw_requests",
            "notification_preferences", "reminder_deliveries",
        }
        with connect_database(self.path) as connection:
            tables = connection.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name <> 'sqlite_sequence'")
            self.assertEqual({row["name"] for row in tables}, expected)
            self.assertEqual(connection.execute("PRAGMA foreign_keys").fetchone()[0], 1)
            for table in expected:
                columns = connection.execute(f'PRAGMA table_info("{table}")')
                keys = {
                    "retired_invitation_codes": ["code_hash"],
                    "personal_restrictions": ["group_id", "giver_id", "recipient_id"],
                    "draw_version_assignments": ["group_id", "draw_version_id", "giver_id"],
                    "gift_progress": ["group_id", "draw_version_id", "giver_id"],
                    "redraw_requests": ["id"],
                    "notification_preferences": ["user_id"],
                }
                self.assertEqual([row["name"] for row in columns if row["pk"]], keys.get(table, ["id"]))

    def test_phase_two_database_upgrades_in_place_and_initialization_is_repeatable(self):
        old_path = self.path.with_name("phase2.sqlite3")
        with connect_database(old_path) as connection:
            connection.executescript(
                "CREATE TABLE legacy (value TEXT); INSERT INTO legacy VALUES ('keep');"
                "PRAGMA user_version = 1;"
            )
        self.assertFalse(database_is_ready(old_path))
        initialize_database(old_path)
        initialize_database(old_path)
        self.assertTrue(database_is_ready(old_path))
        with connect_database(old_path) as connection:
            self.assertEqual(connection.execute("SELECT value FROM legacy").fetchone()[0], "keep")
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM users").fetchone()[0], 0)

    def test_user_group_and_participant_constraints(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            for sql in (
                "INSERT INTO users (id, name, email, password_hash) VALUES ('E', 'E', 'a@EXAMPLE.COM', 'unused')",
                """INSERT INTO "groups" (id, name, owner_id) VALUES (3, 'Other', 'missing')""",
                """INSERT INTO "groups" (id, name, owner_id) VALUES (3, 'First', 'A')""",
                "INSERT INTO participants (id, group_id, user_id) VALUES (5, 1, 'A')",
                "INSERT INTO participants (id, group_id, user_id) VALUES (5, 3, 'A')",
                "INSERT INTO participants (id, group_id, user_id) VALUES (5, 1, 'missing')",
            ):
                with self.subTest(sql=sql), self.assertRaises(sqlite3.IntegrityError):
                    connection.execute(sql)

    def test_wishlist_is_unique_per_existing_participant(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            connection.execute("INSERT INTO wishlists VALUES (1, 1, 'A book')")
            for participant_id in (1, 99):
                with self.subTest(participant_id=participant_id):
                    with self.assertRaises(sqlite3.IntegrityError):
                        connection.execute(
                            "INSERT INTO wishlists VALUES (2, ?, 'A mug')", (participant_id,)
                        )

    def test_restrictions_must_be_unique_ordered_pairs_in_the_same_group(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            connection.execute("INSERT INTO restrictions VALUES (1, 1, 1, 2)")
            for pair in ((1, 2), (2, 1), (2, 2), (1, 4)):
                with self.subTest(pair=pair), self.assertRaises(sqlite3.IntegrityError):
                    connection.execute("INSERT INTO restrictions VALUES (2, 1, ?, ?)", pair)

    def test_assignments_reject_duplicate_givers_and_recipients_and_invalid_pairs(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            connection.execute("INSERT INTO assignments VALUES (1, 1, 1, 2)")
            for pair in ((1, 3), (3, 2), (3, 3), (3, 4)):
                with self.subTest(pair=pair), self.assertRaises(sqlite3.IntegrityError):
                    connection.execute("INSERT INTO assignments VALUES (2, 1, ?, ?)", pair)
            connection.execute("INSERT INTO assignments VALUES (2, 1, 2, 3)")

    def test_group_deletion_clears_dependent_rows(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            connection.execute("INSERT INTO wishlists VALUES (1, 1, 'A book')")
            connection.execute(
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at) "
                "VALUES (1, 1, 'pending', 1)"
            )
            connection.execute("INSERT INTO restrictions VALUES (1, 1, 1, 2)")
            connection.execute("INSERT INTO assignments VALUES (1, 1, 2, 3)")
            now = 1
            draw_version_id = connection.execute(
                """
                INSERT INTO draw_versions (
                    group_id, version_number, status, created_at, participant_count, roster_revision
                )
                VALUES (1, 1, 'active', ?, 3, 0) RETURNING id
                """,
                (now,),
            ).fetchone()[0]
            connection.execute(
                'UPDATE "groups" SET current_draw_version_id = ? WHERE id = 1',
                (draw_version_id,),
            )
            connection.executemany(
                """
                INSERT INTO draw_version_assignments
                    (group_id, draw_version_id, giver_id, recipient_id)
                VALUES (?, ?, ?, ?)
                """,
                [(1, draw_version_id, 1, 2), (1, draw_version_id, 2, 3), (1, draw_version_id, 3, 1)],
            )
            connection.executemany(
                """
                INSERT INTO gift_progress
                    (group_id, draw_version_id, giver_id, recipient_id, status, updated_at)
                VALUES (?, ?, ?, ?, 'planning', ?)
                """,
                [(1, draw_version_id, 1, 2, now), (1, draw_version_id, 2, 3, now),
                 (1, draw_version_id, 3, 1, now)],
            )
            connection.execute('DELETE FROM "groups" WHERE id = 1')
            self.assertEqual(connection.execute("SELECT id FROM participants").fetchone()[0], 4)
            for table in (
                "wishlists", "restrictions", "assignments", "draw_versions",
                "draw_version_assignments", "gift_progress",
                "redraw_requests",
            ):
                self.assertEqual(connection.execute(f"SELECT COUNT(*) FROM {table}").fetchone()[0], 0)

    def test_redraw_request_database_constraints(self):
        with connect_database(self.path) as connection:
            self.seed_groups(connection)
            connection.execute(
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at) "
                "VALUES (1, 1, 'pending', 1)"
            )
            for statement in (
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at) "
                "VALUES (1, 1, 'pending', 2)",
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at) "
                "VALUES (1, 999, 'pending', 2)",
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at, decided_at) "
                "VALUES (1, 2, 'invalid', 2, 2)",
            ):
                with self.subTest(statement=statement), self.assertRaises(sqlite3.IntegrityError):
                    connection.execute(statement)

    def test_v14_activity_migration_preserves_rows_and_enforces_integrity(self):
        import tempfile
        from pathlib import Path
        from unittest.mock import patch

        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = folder / "version14.sqlite3"
        empty_migration = folder / "empty.sql"
        empty_migration.touch()
        with patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", empty_migration):
            initialize_database(path)
        with connect_database(path, write=True) as connection:
            connection.executescript(
                """
                INSERT INTO users (id,name,email,password_hash)
                    VALUES ('owner','Owner','owner@example.com','hash'),
                           ('member','Member','member@example.com','hash');
                INSERT INTO "groups" (id,name,owner_id,invitation_code)
                    VALUES (1,'Exchange','owner','AAAAAAAAAAAAAAAA'),
                           (2,'Another exchange','member','BBBBBBBBBBBBBBBB');
                INSERT INTO participants (id,group_id,user_id)
                    VALUES (1,1,'owner'),(2,2,'member');
                INSERT INTO exchange_activity
                    (id,group_id,type,actor_id,actor_name,created_at)
                    VALUES (22,1,'exchange_created','owner','Owner',123);
                PRAGMA user_version = 14;
                """
            )

        initialize_database(path)
        with connect_database(path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 15)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            event = connection.execute(
                "SELECT id,group_id,type,actor_id,actor_name,created_at,draw_version_id "
                "FROM exchange_activity"
            ).fetchone()
            self.assertEqual(tuple(event), (22, 1, "exchange_created", "owner", "Owner", 123, None))
            self.assertIn(
                "draw_version_id",
                {row["name"] for row in connection.execute("PRAGMA table_info(exchange_activity)")},
            )
            versions = []
            for group_id in (1, 2):
                versions.append(
                    connection.execute(
                        """
                        INSERT INTO draw_versions
                            (group_id,version_number,status,created_at,participant_count,roster_revision)
                        VALUES (?,1,'active',123,1,0) RETURNING id
                        """,
                        (group_id,),
                    ).fetchone()[0]
                )
            connection.execute(
                "INSERT INTO exchange_activity "
                "(group_id,type,actor_id,actor_name,created_at,draw_version_id) "
                "VALUES (1,'draw_completed','owner','Owner',124,?)",
                (versions[0],),
            )
            with self.assertRaises(sqlite3.IntegrityError):
                connection.execute(
                    "INSERT INTO exchange_activity "
                    "(group_id,type,actor_id,actor_name,created_at,draw_version_id) "
                    "VALUES (1,'draw_completed','owner','Owner',125,?)",
                    (versions[1],),
                )
