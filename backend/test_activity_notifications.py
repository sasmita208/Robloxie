import sqlite3
import tempfile
import unittest
from pathlib import Path
from secrets import token_hex
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.database import connect_database, initialize_database
from backend.main import create_app


class ActivityNotificationAPITests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.headers = {}
        self.users = {}
        for name in ("Owner", "Member", "Cara", "Dan", "Outsider"):
            credentials = {"email": f"{name.lower()}@example.com", "password": token_hex(16)}
            signup = self.client.post("/signup", json={"name": name, **credentials})
            self.assertEqual(signup.status_code, 201, signup.text)
            login = self.client.post("/login", json=credentials)
            self.assertEqual(login.status_code, 200, login.text)
            self.users[name] = signup.json()["id"]
            self.headers[name] = {"Authorization": f"Bearer {login.json()['access_token']}"}

    def request(self, method, path, user="Owner", body=None, status=200):
        self.finalise_before_draw(method, path, user)
        options = {"json": body} if body is not None else {}
        response = self.client.request(method, path, headers=self.headers[user], **options)
        self.assertEqual(response.status_code, status, f"{method} {path}: {response.text}")
        return response.json() if response.content else None

    def finalise_before_draw(self, method, path, user):
        if method != "POST" or not (path.endswith("/draw") or path.endswith("/approve")):
            return
        group_path = path.split("/draws/")[0] if path.endswith("/approve") else path[:-5]
        headers = self.headers[user]
        summary = self.client.get(group_path, headers=headers)
        if summary.status_code != 200:
            return
        group = summary.json()
        if (
            group["is_organiser"]
            and not group["restrictions_finalised"]
            and group["status"] in {"open", "needs_repair", "pending_approval"}
        ):
            self.client.post(group_path + "/restrictions/finalise", headers=headers)

    def create_group(self, members=("Member",)):
        group = self.request(
            "POST",
            "/groups",
            body={"name": "December gifts", "budget": "25.00", "exchange_date": "2099-12-20"},
            status=201,
        )
        path = f"/groups/{group['id']}"
        ids = {"Owner": group["participant_id"]}
        for name in members:
            joined = self.request(
                "POST",
                "/groups/join",
                name,
                {"invitation_code": group["invitation_code"]},
                status=201,
            )
            ids[name] = joined["participant_id"]
        return path, group, ids

    def test_activity_feed_requires_active_membership_and_hides_private_data(self):
        path, group, ids = self.create_group()
        self.request("POST", path + "/wishlist/complete", "Member")
        self.request("POST", path + "/dropout", "Member", {})

        feed = self.request("GET", path + "/activity")
        event_types = [event["type"] for event in feed]
        self.assertEqual(
            event_types,
            ["exchange_created", "member_joined", "wishlist_completed", "member_departed"],
        )
        self.assertEqual(
            next(event for event in feed if event["type"] == "wishlist_completed")["participant_id"],
            ids["Member"],
        )
        self.assertNotIn("assignments", str(feed))
        self.assertNotIn("recipient_id", str(feed))
        self.assertNotIn("gift_progress", str(feed))
        self.request("GET", path + "/activity", "Outsider", status=404)
        self.request("GET", path + "/activity", "Member", status=404)

    def test_draw_notifications_are_private_readable_and_deduplicated(self):
        path, group, ids = self.create_group(("Member", "Cara", "Dan"))
        mapping = {
            str(ids["Owner"]): str(ids["Member"]),
            str(ids["Member"]): str(ids["Cara"]),
            str(ids["Cara"]): str(ids["Dan"]),
            str(ids["Dan"]): str(ids["Owner"]),
        }
        with patch("backend.exchanges.draw_assignments", return_value=mapping):
            self.request("POST", path + "/draw", body={})

        for member in ("Owner", "Member", "Cara", "Dan"):
            notifications = self.request("GET", "/notifications", member)
            self.assertEqual(len(notifications["notifications"]), 1)
            notice = notifications["notifications"][0]
            self.assertEqual(notice["type"], "draw_active")
            self.assertEqual(notice["group_id"], group["id"])
            self.assertEqual(
                set(notice),
                {"id", "type", "group_id", "created_at", "read_at"},
            )

        initial_notice = self.request("GET", "/notifications")["notifications"][0]
        self.request(
            "PATCH",
            f"/notifications/{initial_notice['id']}",
            "Member",
            {"read": True},
            status=404,
        )
        read_notice = self.request(
            "PATCH", f"/notifications/{initial_notice['id']}", body={"read": True}
        )
        self.assertIsNotNone(read_notice["read_at"])
        self.assertEqual(self.request("GET", "/notifications/unread-count")["unread_count"], 0)

        departure = self.request("POST", path + "/dropout", "Dan", {})
        self.assertEqual(departure["status"], "pending_approval")
        owner_notices = self.request("GET", "/notifications")["notifications"]
        self.assertIn("approval_required", [notice["type"] for notice in owner_notices])
        self.assertIn("draw_invalidated", [notice["type"] for notice in owner_notices])
        member_notices = self.request("GET", "/notifications", "Member")["notifications"]
        self.assertNotIn("approval_required", [notice["type"] for notice in member_notices])
        self.assertIn("draw_invalidated", [notice["type"] for notice in member_notices])
        departed_notices = self.request("GET", "/notifications", "Dan")["notifications"]
        self.assertEqual([notice["type"] for notice in departed_notices], ["draw_active"])

        pending = self.request("GET", path + "/draws/pending")
        self.request("POST", path + f"/draws/{pending['draw_version_id']}/approve", body={})
        self.assertEqual(self.request("GET", "/notifications/unread-count")["unread_count"], 3)
        for member in ("Owner", "Member", "Cara"):
            notices = self.request("GET", "/notifications", member)["notifications"]
            self.assertEqual([notice["type"] for notice in notices].count("draw_active"), 2)
        self.assertEqual(
            [notice["type"] for notice in self.request("GET", "/notifications", "Dan")["notifications"]],
            ["draw_active"],
        )

        first_page = self.request("GET", "/notifications?limit=1")
        self.assertEqual(len(first_page["notifications"]), 1)
        self.assertIsNotNone(first_page["next_before_id"])
        next_page = self.request(
            "GET", f"/notifications?limit=1&before_id={first_page['next_before_id']}"
        )
        self.assertEqual(len(next_page["notifications"]), 1)
        self.assertEqual(
            self.request("PATCH", "/notifications/read-all")["updated_count"], 3
        )
        self.assertEqual(self.request("PATCH", "/notifications/read-all")["updated_count"], 0)
        self.assertEqual(self.request("GET", "/notifications/unread-count")["unread_count"], 0)
        event_types = {
            event["type"] for event in self.request("GET", path + "/activity")
        }
        self.assertTrue(
            {
                "draw_completed",
                "member_departed",
                "draw_invalidated",
                "draw_repair_attempted",
                "draw_pending_approval",
                "draw_approved",
            } <= event_types
        )

    def test_impossible_repair_notifies_organiser_once_per_roster_revision(self):
        path, group, ids = self.create_group(("Member", "Cara", "Dan"))
        self.request(
            "PUT",
            path + "/restrictions",
            body={"pairs": [[ids["Owner"], ids["Member"]]]},
        )
        mapping = {
            str(ids["Owner"]): str(ids["Cara"]),
            str(ids["Cara"]): str(ids["Member"]),
            str(ids["Member"]): str(ids["Dan"]),
            str(ids["Dan"]): str(ids["Owner"]),
        }
        with patch("backend.exchanges.draw_assignments", return_value=mapping):
            self.request("POST", path + "/draw", body={})
        result = self.request("POST", path + "/dropout", "Dan", {})
        self.assertEqual(result["status"], "needs_repair")
        self.request("POST", path + "/draw", body={}, status=409)
        notices = self.request("GET", "/notifications")["notifications"]
        self.assertEqual([notice["type"] for notice in notices].count("repair_required"), 1)

    def test_notification_write_failure_rolls_back_draw_and_activity(self):
        path, group, ids = self.create_group(("Member",))
        with connect_database(self.database, write=True) as connection:
            connection.execute(
                """
                CREATE TRIGGER fail_notification_insert BEFORE INSERT ON notifications
                BEGIN
                    SELECT RAISE(ABORT, 'notification write failed');
                END
                """
            )
        self.request("POST", path + "/restrictions/finalise")
        with self.assertRaises(sqlite3.IntegrityError):
            self.client.post(path + "/draw", headers=self.headers["Owner"], json={})
        with connect_database(self.database) as connection:
            state = connection.execute(
                'SELECT draw_completed, current_draw_version_id FROM "groups" WHERE id = ?',
                (group["id"],),
            ).fetchone()
            self.assertEqual(tuple(state), (0, None))
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM exchange_activity WHERE group_id = ? AND type = 'draw_completed'",
                    (group["id"],),
                ).fetchone()[0],
                0,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM draw_versions WHERE group_id = ?", (group["id"],)
                ).fetchone()[0],
                0,
            )

    def test_disband_event_is_visible_to_members_but_feed_closes(self):
        path, group, ids = self.create_group(("Member",))
        self.request(
            "POST", path + "/ownership", body={"organiser_participant_id": ids["Member"]}
        )
        self.assertEqual(
            self.request("GET", path + "/activity", "Member")[-1]["type"],
            "ownership_transferred",
        )
        self.request("POST", path + "/disband", "Member")
        self.request("GET", path + "/activity", "Member", status=409)
        history = self.request("GET", path + "/history", "Owner")
        self.assertEqual(history["activity"][-1]["type"], "exchange_disbanded")


class ActivityNotificationMigrationTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "version9.sqlite3"
        self.empty_migration = folder / "empty.sql"
        self.empty_migration.touch()
        with patch("backend.database.NOTIFICATIONS_MIGRATION", self.empty_migration), \
             patch("backend.database.RESTRICTION_REQUESTS_MIGRATION", self.empty_migration), \
             patch("backend.database.RESTRICTION_FINALISATION_MIGRATION", self.empty_migration), \
             patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", self.empty_migration), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", self.empty_migration), \
             patch("backend.database.EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEMA_VERSION", 9):
            initialize_database(self.database)
            initialize_database(self.database)
        with connect_database(self.database) as connection:
            connection.executescript("""
                INSERT INTO users (id,name,email,password_hash)
                    VALUES ('owner','Owner','owner@example.com','hash');
                INSERT INTO "groups" (id,name,owner_id,invitation_code)
                    VALUES (1,'Exchange','owner','AAAAAAAAAAAAAAAA');
                INSERT INTO participants (id,group_id,user_id) VALUES (1,1,'owner');
                INSERT INTO exchange_activity
                    (id,group_id,type,actor_id,actor_name,created_at)
                    VALUES (17,1,'exchange_created','owner','Owner',123456);
                PRAGMA user_version = 9;
            """)

    def test_v9_migration_preserves_activity_and_database_integrity(self):
        initialize_database(self.database)
        with connect_database(self.database) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 16)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            event = connection.execute(
                "SELECT id,type,actor_id,created_at FROM exchange_activity"
            ).fetchone()
            self.assertEqual(tuple(event), (17, "exchange_created", "owner", 123456))
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 0
            )

    def test_failed_migration_rolls_back_schema_and_version(self):
        self.empty_migration.write_text(
            "ALTER TABLE participants ADD COLUMN migration_probe TEXT;\n"
            "SELECT * FROM table_that_does_not_exist;\n",
            encoding="utf-8",
        )
        with patch("backend.database.NOTIFICATIONS_MIGRATION", self.empty_migration):
            with self.assertRaises(sqlite3.OperationalError):
                initialize_database(self.database)
        with connect_database(self.database) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 9)
            self.assertNotIn(
                "migration_probe",
                {row["name"] for row in connection.execute("PRAGMA table_info(participants)")},
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='notifications'"
                ).fetchone()[0],
                0,
            )
