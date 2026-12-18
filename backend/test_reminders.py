import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from pathlib import Path
from secrets import token_hex
from threading import Barrier
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.database import connect_database, initialize_database
from backend.main import create_app
from backend.reminder_scheduler import process_due_reminders, scheduled_time


class ReminderTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.headers = {}
        self.user_ids = {}
        for name in ("owner", "member", "departed", "outsider"):
            credentials = {"email": f"{name}@example.com", "password": token_hex(16)}
            signup = self.client.post("/signup", json={"name": name, **credentials})
            self.assertEqual(signup.status_code, 201, signup.text)
            self.user_ids[name] = signup.json()["id"]
            login = self.client.post("/login", json=credentials)
            self.assertEqual(login.status_code, 200, login.text)
            self.headers[name] = {"Authorization": f"Bearer {login.json()['access_token']}"}

    def request(self, method, path, user="owner", body=None, expected=200):
        options = {"json": body} if body is not None else {}
        response = self.client.request(method, path, headers=self.headers[user], **options)
        self.assertEqual(response.status_code, expected, f"{method} {path}: {response.text}")
        return response

    def create_group(self, **fields):
        response = self.request(
            "POST",
            "/groups",
            body={
                "name": "December gifts",
                "budget": "25.00",
                "exchange_date": "2031-12-20",
                "time_zone": "Asia/Kolkata",
                "wishlist_deadline": "2031-12-18",
                "gift_preparation_deadline": "2031-12-19",
                **fields,
            },
            expected=201,
        )
        self.group = response.json()
        self.path = f"/groups/{self.group['id']}"
        self.participants = {"owner": self.group["participant_id"]}
        for name in ("member", "departed"):
            joined = self.request(
                "POST",
                "/groups/join",
                name,
                {"invitation_code": self.group["invitation_code"]},
                expected=201,
            )
            self.participants[name] = joined.json()["participant_id"]
        return self.path

    def test_timezone_schedule_is_9am_local_including_dst(self):
        local_time = scheduled_time(date(2031, 3, 9), "America/Los_Angeles", event_day=True)
        self.assertEqual(local_time.hour, 9)
        self.assertEqual(local_time.astimezone(timezone.utc).hour, 16)
        self.assertEqual(
            scheduled_time(date(2031, 12, 20), "Asia/Kolkata", event_day=False).isoformat(),
            "2031-12-19T09:00:00+05:30",
        )

    def test_preferences_default_private_validation_and_patch(self):
        self.create_group()
        defaults = self.request("GET", "/notifications/preferences").json()
        self.assertEqual(
            defaults,
            {
                "wishlist_reminders_enabled": True,
                "gift_deadline_reminders_enabled": True,
                "event_day_reminders_enabled": True,
            },
        )
        updated = self.request(
            "PATCH",
            "/notifications/preferences",
            body={"wishlist_reminders_enabled": False, "event_day_reminders_enabled": False},
        ).json()
        self.assertEqual(updated, {
            "wishlist_reminders_enabled": False,
            "gift_deadline_reminders_enabled": True,
            "event_day_reminders_enabled": False,
        })
        self.assertEqual(
            self.request("GET", "/notifications/preferences", "member").json(),
            defaults,
        )
        self.assertEqual(
            self.request("GET", "/notifications/preferences", "outsider").json(),
            defaults,
        )
        for body in ({}, {"wishlist_reminders_enabled": None}, {"unknown": True},
                     {"gift_deadline_reminders_enabled": 0}):
            self.request("PATCH", "/notifications/preferences", body=body, expected=422)
        self.assertEqual(
            self.request("GET", "/notifications/preferences").json(),
            updated,
        )

    def test_scheduler_restart_deduplication_and_skip_rules(self):
        path = self.create_group()
        self.request("POST", path + "/wishlist/complete", "member", {})
        self.request("POST", path + "/dropout", "departed", {})
        self.request(
            "PATCH",
            "/notifications/preferences",
            body={"wishlist_reminders_enabled": False},
        )

        due = datetime(2031, 12, 18, 3, 30, tzinfo=timezone.utc)
        barrier = Barrier(2, timeout=5)

        def process():
            barrier.wait()
            return process_due_reminders(self.database, due)

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: process(), range(2)))
        self.assertEqual(sum(result["delivered"] for result in results), 2)
        self.assertEqual(sum(result["skipped"] for result in results), 2)
        initialize_database(self.database)
        second = process_due_reminders(self.database, due)
        self.assertEqual(second, {"delivered": 0, "skipped": 0})

        with connect_database(self.database) as connection:
            rows = connection.execute(
                """
                SELECT user_id, reminder_type, status, scheduled_for
                FROM reminder_deliveries ORDER BY user_id, reminder_type
                """
            ).fetchall()
            notices = connection.execute(
                "SELECT user_id, type, activity_id FROM notifications ORDER BY user_id, type"
            ).fetchall()
            self.assertEqual(len(rows), 4)
            self.assertEqual(len(notices), 2)
            self.assertTrue(all(row["activity_id"] is None for row in notices))
            self.assertEqual(
                {(row["user_id"], row["type"]) for row in notices},
                {
                    (self.user_ids["owner"], "gift_deadline_reminder"),
                    (self.user_ids["member"], "gift_deadline_reminder"),
                },
            )
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_deadline_changes_reschedule_without_sending_obsolete_reminders(self):
        path = self.create_group()
        before_old_schedule = datetime(2031, 12, 16, 3, 30, tzinfo=timezone.utc)
        self.assertEqual(process_due_reminders(self.database, before_old_schedule)["delivered"], 0)
        updated = self.request(
            "PATCH",
            path,
            body={"wishlist_deadline": "2031-12-19"},
        ).json()
        self.assertEqual(updated["wishlist_deadline"], "2031-12-19")
        old_due = datetime(2031, 12, 17, 3, 30, tzinfo=timezone.utc)
        self.assertEqual(process_due_reminders(self.database, old_due)["delivered"], 0)
        new_due = datetime(2031, 12, 18, 3, 30, tzinfo=timezone.utc)
        self.assertEqual(process_due_reminders(self.database, new_due)["delivered"], 6)
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM reminder_deliveries WHERE reminder_type = 'wishlist_reminder'"
                ).fetchone()[0],
                3,
            )
            self.assertEqual(
                {row[0] for row in connection.execute(
                    "SELECT deadline_date FROM reminder_deliveries WHERE reminder_type = 'wishlist_reminder'"
                )},
                {"2031-12-19"},
            )

    def test_missed_reminder_after_deadline_is_not_sent(self):
        self.create_group()
        now = datetime(2031, 12, 19, 18, 30, tzinfo=timezone.utc)
        self.assertEqual(process_due_reminders(self.database, now), {"delivered": 0, "skipped": 0})
        with connect_database(self.database) as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 0)

    def test_gift_deadline_is_validated_against_event_date(self):
        response = self.client.post(
            "/groups",
            headers=self.headers["owner"],
            json={
                "name": "Invalid deadline",
                "budget": "20",
                "exchange_date": "2031-12-20",
                "gift_preparation_deadline": "2031-12-21",
            },
        )
        self.assertEqual(response.status_code, 422, response.text)

    def test_reminder_preferences_do_not_disable_essential_draw_notifications(self):
        path = self.create_group()
        self.request(
            "PATCH",
            "/notifications/preferences",
            body={
                "wishlist_reminders_enabled": False,
                "gift_deadline_reminders_enabled": False,
                "event_day_reminders_enabled": False,
            },
        )
        self.request("POST", path + "/restrictions/finalise")
        self.request("POST", path + "/draw", body={})
        initial = self.request("GET", "/notifications").json()["notifications"]
        self.assertIn("draw_active", [notice["type"] for notice in initial])

        self.request("POST", path + "/dropout", "departed", {})
        notices = self.request("GET", "/notifications").json()["notifications"]
        types = [notice["type"] for notice in notices]
        self.assertIn("draw_invalidated", types)
        self.assertIn("approval_required", types)


class ScheduledReminderMigrationTests(unittest.TestCase):
    def test_v13_migration_preserves_notifications_and_constraints(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = folder / "v13.sqlite3"
        stub = folder / "empty.sql"
        stub.touch()
        with patch("backend.database.SCHEMA_VERSION", 13), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", stub), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", stub):
            initialize_database(path)
        with connect_database(path) as connection:
            connection.executescript(
                """
                INSERT INTO users (id,name,email,password_hash)
                    VALUES ('owner','Owner','owner@example.com','hash');
                INSERT INTO "groups" (id,name,owner_id,invitation_code)
                    VALUES (1,'Exchange','owner','AAAAAAAAAAAAAAAA');
                INSERT INTO participants (id,group_id,user_id) VALUES (1,1,'owner');
                INSERT INTO exchange_activity
                    (id,group_id,type,actor_id,actor_name,created_at)
                    VALUES (12,1,'exchange_created','owner','Owner',123);
                INSERT INTO notifications
                    (id,user_id,group_id,activity_id,type,dedupe_key,created_at)
                    VALUES (18,'owner',1,12,'draw_active','existing',456);
                PRAGMA user_version = 13;
                """
            )
        initialize_database(path)
        with connect_database(path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 15)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(
                tuple(connection.execute(
                    "SELECT id,user_id,group_id,activity_id,type,dedupe_key,created_at FROM notifications"
                ).fetchone()),
                (18, "owner", 1, 12, "draw_active", "existing", 456),
            )
            activity_id = {
                row["name"]: row for row in connection.execute("PRAGMA table_info(notifications)")
            }["activity_id"]
            self.assertEqual(activity_id["notnull"], 0)
            connection.execute(
                """
                INSERT INTO notifications (user_id,group_id,activity_id,type,dedupe_key,created_at)
                VALUES ('owner',1,NULL,'wishlist_reminder','private-reminder',789)
                """
            )
            with self.assertRaises(sqlite3.IntegrityError):
                connection.execute(
                    """
                    INSERT INTO notification_preferences
                        (user_id,wishlist_reminders_enabled) VALUES ('missing-user',0)
                    """
                )
