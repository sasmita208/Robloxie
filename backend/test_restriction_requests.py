import sqlite3
import tempfile
import unittest
from pathlib import Path
from secrets import token_hex
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.database import connect_database, initialize_database
from backend.main import create_app


class RestrictionRequestAPITests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.tokens = {}
        for name in ("Owner", "Requester", "Target", "Member", "Outsider"):
            credentials = {"email": f"{name.lower()}@example.com", "password": token_hex(16)}
            self.call(201, "POST", "/signup", {"name": name, **credentials})
            self.tokens[name] = self.call(200, "POST", "/login", credentials)["access_token"]

    def call(self, status, method, path, data=None, user="Owner"):
        token = self.tokens.get(user)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        response = self.client.request(method, path, headers=headers, json=data)
        self.assertEqual(response.status_code, status, f"{method} {path}: {response.text}")
        return response.json() if response.content else None

    def create_group(self, members=("Requester", "Target", "Member"), **settings):
        group = self.call(
            201,
            "POST",
            "/groups",
            {
                "name": "December gifts",
                "budget": "25.00",
                "exchange_date": "2099-12-20",
                **settings,
            },
        )
        self.group_id = group["id"]
        self.path = f"/groups/{self.group_id}"
        self.ids = {"Owner": group["participant_id"]}
        for member in members:
            joined = self.call(
                201,
                "POST",
                "/groups/join",
                {"invitation_code": group["invitation_code"]},
                member,
            )
            self.ids[member] = joined["participant_id"]
        return group

    def submit(self, target="Target", reason=None, user="Requester", status=201):
        body = {"target_participant_id": self.ids[target]}
        if reason is not None:
            body["reason"] = reason
        return self.call(status, "POST", self.path + "/restriction-requests", body, user)

    def decide(self, request_id, decision, behavior=None, user="Owner", status=200):
        body = {"decision": decision}
        if behavior is not None:
            body["behavior"] = behavior
        return self.call(
            status,
            "PATCH",
            self.path + f"/restriction-requests/{request_id}",
            body,
            user,
        )

    def test_request_privacy_and_private_notifications(self):
        self.create_group()
        created = self.submit(reason="Please keep us apart.")
        self.assertEqual(created["target_participant_id"], self.ids["Target"])
        self.assertEqual(created["reason"], "Please keep us apart.")
        self.assertEqual(created["status"], "pending")
        self.assertEqual(
            self.call(200, "GET", self.path + "/restriction-requests/mine", user="Requester")["requests"],
            [created],
        )
        self.assertEqual(
            self.call(200, "GET", self.path + "/restriction-requests/mine", user="Target")["requests"],
            [],
        )
        organiser_view = self.call(200, "GET", self.path + "/restriction-requests")
        self.assertEqual(organiser_view["requests"][0]["reason"], "Please keep us apart.")
        self.call(403, "GET", self.path + "/restriction-requests", user="Member")
        self.decide(created["id"], "reject", user="Member", status=403)
        self.call(404, "GET", self.path + "/restriction-requests/mine", user="Outsider")

        feed = self.call(200, "GET", self.path + "/activity")
        request_event = next(event for event in feed if event["type"] == "restriction_request_created")
        self.assertIsNone(request_event["actor_id"])
        self.assertEqual(request_event["actor_name"], "A participant")
        self.assertIsNone(request_event["participant_id"])
        self.assertIsNone(request_event["participant_name"])
        self.assertNotIn("Please keep us apart.", str(feed))
        self.assertNotIn("target_participant_id", request_event)
        owner_notices = self.call(200, "GET", "/notifications")["notifications"]
        self.assertEqual([notice["type"] for notice in owner_notices], ["restriction_request_received"])
        self.assertEqual(set(owner_notices[0]), {"id", "type", "group_id", "created_at", "read_at"})
        self.assertEqual(
            self.call(200, "GET", "/notifications", user="Requester")["notifications"],
            [],
        )

    def test_reason_validation_duplicate_and_owner_cancellation(self):
        self.create_group()
        self.assertEqual(self.submit(reason="   ")["reason"], None)
        self.call(
            422,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": self.ids["Requester"]},
            "Requester",
        )
        self.call(
            422,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": 999999},
            "Requester",
        )
        self.call(
            422,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": self.ids["Target"], "reason": "x" * 501},
            "Requester",
        )
        self.call(409, "POST", self.path + "/restriction-requests", {
            "target_participant_id": self.ids["Target"],
        }, "Requester")
        request_id = self.call(
            200, "GET", self.path + "/restriction-requests/mine", user="Requester"
        )["requests"][0]["id"]
        self.call(
            404,
            "DELETE",
            self.path + f"/restriction-requests/{request_id}",
            user="Target",
        )
        self.call(
            204,
            "DELETE",
            self.path + f"/restriction-requests/{request_id}",
            user="Requester",
        )
        self.assertEqual(
            self.call(200, "GET", self.path + "/restriction-requests/mine", user="Requester")["requests"],
            [],
        )
        self.assertEqual(
            self.call(200, "GET", self.path + "/restriction-requests")["requests"][0]["status"],
            "cancelled",
        )
        self.assertEqual(self.submit()["status"], "pending")

    def test_pending_requests_block_draw_and_rejection_allows_it(self):
        self.create_group(members=("Requester", "Target"))
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertTrue(self.call(200, "GET", self.path)["restrictions_finalised"])
        request_row = self.submit()
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(409, "POST", self.path + "/draw", {})
        self.call(409, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(self.decide(request_row["id"], "reject"), {
            "id": request_row["id"], "status": "rejected", "behavior": None,
        })
        self.decide(request_row["id"], "reject", status=409)
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(self.call(200, "POST", self.path + "/draw", {})["status"], "drawn")
        self.call(
            409,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": self.ids["Target"]},
            "Requester",
        )
        requester_notices = self.call(200, "GET", "/notifications", user="Requester")["notifications"]
        self.assertIn("restriction_request_rejected", [notice["type"] for notice in requester_notices])

    def test_roster_change_clears_finalisation(self):
        group = self.create_group(members=("Requester",))
        self.call(200, "POST", self.path + "/restrictions/finalise")
        joined = self.call(
            201,
            "POST",
            "/groups/join",
            {"invitation_code": group["invitation_code"]},
            "Outsider",
        )
        self.assertEqual(joined["status"], "open")
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])

    def test_draw_requires_explicit_finalisation_and_rule_changes_clear_it(self):
        group = self.create_group()
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(409, "POST", self.path + "/draw", {})
        self.call(403, "POST", self.path + "/restrictions/finalise", user="Requester")
        first = self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertTrue(first["finalised"])
        self.assertIsNotNone(first["finalised_at"])
        self.assertTrue(self.call(200, "GET", self.path)["restrictions_finalised"])

        self.call(
            200,
            "PUT",
            self.path + "/restrictions",
            {"pairs": [[self.ids["Owner"], self.ids["Target"]]]},
        )
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(409, "POST", self.path + "/draw", {})
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(self.call(200, "POST", self.path + "/draw", {})["status"], "drawn")

    def test_legacy_restriction_put_cannot_add_constraints_and_preserves_existing_rows(self):
        self.create_group()
        requester_id = self.ids["Requester"]
        target_id = self.ids["Target"]
        with connect_database(self.database, write=True) as connection:
            connection.execute(
                """
                INSERT INTO personal_restrictions (group_id, giver_id, recipient_id)
                VALUES (?, ?, ?)
                """,
                (self.group_id, requester_id, target_id),
            )
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(
            self.call(200, "PUT", self.path + "/restrictions/me", {
                "excluded_participant_ids": [target_id],
            }, "Requester")["excluded_participant_ids"],
            [target_id],
        )
        self.call(409, "PUT", self.path + "/restrictions/me", {
            "excluded_participant_ids": [self.ids["Member"]],
        }, "Requester")
        self.assertEqual(
            self.call(200, "GET", self.path + "/restrictions/me", user="Requester")[
                "excluded_participant_ids"
            ],
            [target_id],
        )
        self.assertTrue(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(200, "POST", self.path + "/draw", {})
        with connect_database(self.database) as connection:
            recipient_id = connection.execute(
                "SELECT recipient_id FROM assignments WHERE group_id = ? AND giver_id = ?",
                (self.group_id, requester_id),
            ).fetchone()[0]
        self.assertNotEqual(recipient_id, target_id)

    def test_approved_directional_request_integrates_with_initial_draw(self):
        self.create_group(members=("Requester", "Target"))
        request_row = self.submit()
        self.call(422, "PATCH", self.path + f"/restriction-requests/{request_row['id']}", {
            "decision": "approve",
        })
        approved = self.decide(request_row["id"], "approve", "directional")
        self.assertEqual(approved["behavior"], "directional")
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(self.call(200, "POST", self.path + "/draw", {})["status"], "drawn")
        with connect_database(self.database) as connection:
            version_id = connection.execute(
                'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (self.group_id,)
            ).fetchone()[0]
            mapping = {
                row["giver_id"]: row["recipient_id"]
                for row in connection.execute(
                    """
                    SELECT giver_id, recipient_id FROM draw_version_assignments
                    WHERE group_id = ? AND draw_version_id = ?
                    """,
                    (self.group_id, version_id),
                )
            }
        requester_id = self.ids["Requester"]
        target_id = self.ids["Target"]
        self.assertNotEqual(mapping[requester_id], target_id)
        self.assertEqual(mapping[target_id], requester_id)
        self.assertEqual(
            self.call(200, "GET", self.path + "/restrictions")["pairs"],
            [],
        )
        requester_notices = self.call(200, "GET", "/notifications", user="Requester")["notifications"]
        self.assertIn("restriction_request_approved", [notice["type"] for notice in requester_notices])

    def test_bidirectional_request_is_combined_with_matching_constraints(self):
        self.create_group(members=("Requester", "Target"))
        request_row = self.submit()
        self.decide(request_row["id"], "approve", "bidirectional")
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.call(409, "POST", self.path + "/draw", {})
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT behavior FROM restriction_requests WHERE id = ?",
                    (request_row["id"],),
                ).fetchone()[0],
                "bidirectional",
            )
            self.assertIsNone(
                connection.execute(
                    'SELECT current_draw_version_id FROM "groups" WHERE id = ?',
                    (self.group_id,),
                ).fetchone()[0]
            )

    def test_approved_request_is_enforced_during_dropout_repair(self):
        self.create_group()
        request_row = self.submit()
        self.decide(request_row["id"], "approve", "directional")
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.call(200, "POST", self.path + "/draw", {})
        result = self.call(
            200,
            "POST",
            self.path + "/dropout",
            {"participant_id": self.ids["Member"]},
        )
        self.assertEqual(result["status"], "pending_approval")
        self.assertFalse(self.call(200, "GET", self.path)["restrictions_finalised"])
        self.call(409, "GET", self.path + "/assignment", user="Requester")
        self.call(
            409,
            "POST",
            self.path + f"/draws/{result['draw_version_id']}/approve",
            {},
        )
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.call(200, "POST", self.path + f"/draws/{result['draw_version_id']}/approve", {})
        with connect_database(self.database) as connection:
            mapping = {
                row["giver_id"]: row["recipient_id"]
                for row in connection.execute(
                    """
                    SELECT giver_id, recipient_id FROM draw_version_assignments
                    WHERE group_id = ? AND draw_version_id = ?
                    """,
                    (self.group_id, result["draw_version_id"]),
                )
            }
        self.assertNotEqual(mapping[self.ids["Requester"]], self.ids["Target"])

    def test_departed_target_cancels_pending_request_and_inactive_target_is_rejected(self):
        self.create_group(members=("Requester", "Target", "Member"))
        self.submit()
        self.call(200, "POST", self.path + "/dropout", {}, "Target")
        requests = self.call(200, "GET", self.path + "/restriction-requests")["requests"]
        self.assertEqual(requests[0]["status"], "cancelled")
        self.call(
            422,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": self.ids["Target"]},
            "Requester",
        )
        self.call(200, "POST", self.path + "/restrictions/finalise")
        self.assertEqual(self.call(200, "POST", self.path + "/draw", {})["status"], "drawn")

    def test_restriction_deadline_blocks_new_requests(self):
        self.create_group(restrictions_deadline="2000-01-01")
        self.call(
            409,
            "POST",
            self.path + "/restriction-requests",
            {"target_participant_id": self.ids["Target"]},
            "Requester",
        )

    def test_notification_failure_rolls_back_request_activity_and_domain_write(self):
        self.create_group()
        with connect_database(self.database, write=True) as connection:
            connection.execute(
                """
                CREATE TRIGGER fail_restriction_request_notification
                BEFORE INSERT ON notifications
                WHEN NEW.type = 'restriction_request_received'
                BEGIN
                    SELECT RAISE(ABORT, 'notification write failed');
                END
                """
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.client.post(
                self.path + "/restriction-requests",
                headers={"Authorization": f"Bearer {self.tokens['Requester']}"},
                json={"target_participant_id": self.ids["Target"]},
            )
        with connect_database(self.database) as connection:
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM restriction_requests").fetchone()[0], 0)
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM exchange_activity WHERE type = 'restriction_request_created'"
                ).fetchone()[0],
                0,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM notifications WHERE type = 'restriction_request_received'"
                ).fetchone()[0],
                0,
            )


class RestrictionRequestMigrationTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = folder / "version10.sqlite3"
        self.empty_migration = folder / "empty.sql"
        self.empty_migration.touch()
        with patch("backend.database.RESTRICTION_REQUESTS_MIGRATION", self.empty_migration), \
             patch("backend.database.RESTRICTION_FINALISATION_MIGRATION", self.empty_migration), \
             patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", self.empty_migration), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEMA_VERSION", 10):
            initialize_database(self.path)

    def seed_v10_data(self):
        with connect_database(self.path) as connection:
            connection.executescript(
                """
                INSERT INTO users (id,name,email,password_hash) VALUES
                    ('owner','Owner','owner@example.com','hash'),
                    ('member','Member','member@example.com','hash');
                INSERT INTO "groups" (id,name,owner_id,invitation_code) VALUES
                    (1,'Exchange','owner','AAAAAAAAAAAAAAAA');
                INSERT INTO participants (id,group_id,user_id) VALUES
                    (1,1,'owner'),(2,1,'member');
                INSERT INTO restrictions (group_id,first_participant_id,second_participant_id)
                    VALUES (1,1,2);
                INSERT INTO personal_restrictions (group_id,giver_id,recipient_id)
                    VALUES (1,1,2);
                INSERT INTO wishlists (participant_id,details) VALUES (1,'Keep this wish');
                INSERT INTO wishlist_items
                    (id,participant_id,name,description,priority,notes)
                    VALUES (20,1,'Book','A story','would_love','Any genre');
                INSERT INTO assignments (group_id,giver_id,recipient_id) VALUES
                    (1,1,2),(1,2,1);
                INSERT INTO draw_versions
                    (id,group_id,version_number,status,created_at,created_by,approved_at,
                     participant_count,roster_revision)
                    VALUES (30,1,1,'active',100,'owner',100,2,1);
                INSERT INTO draw_version_assignments
                    (group_id,draw_version_id,giver_id,recipient_id) VALUES
                    (1,30,1,2),(1,30,2,1);
                INSERT INTO gift_progress
                    (group_id,draw_version_id,giver_id,recipient_id,status,updated_at) VALUES
                    (1,30,1,2,'planning',100);
                UPDATE "groups" SET current_draw_version_id=30,draw_completed=1 WHERE id=1;
                INSERT INTO auth_sessions (id,user_id,expires_at) VALUES ('session','owner',9999999999);
                INSERT INTO exchange_activity
                    (id,group_id,type,actor_id,actor_name,created_at)
                    VALUES (40,1,'exchange_created','owner','Owner',100);
                INSERT INTO notifications
                    (id,user_id,group_id,activity_id,type,dedupe_key,created_at)
                    VALUES (50,'owner',1,40,'draw_active','existing-draw',100);
                PRAGMA user_version = 10;
                """
            )

    def test_v10_upgrade_preserves_existing_data_and_integrity(self):
        self.seed_v10_data()
        initialize_database(self.path)
        initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 16)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM users").fetchone()[0], 2)
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM "groups"').fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM auth_sessions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT details FROM wishlists").fetchone()[0], "Keep this wish")
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM wishlist_items").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM restrictions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM personal_restrictions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM assignments").fetchone()[0], 2)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM draw_versions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM draw_version_assignments").fetchone()[0], 2)
            self.assertEqual(connection.execute("SELECT status FROM gift_progress").fetchone()[0], "planning")
            self.assertEqual(
                tuple(connection.execute("SELECT id,type,created_at FROM exchange_activity").fetchone()),
                (40, "exchange_created", 100),
            )
            self.assertEqual(
                tuple(connection.execute("SELECT id,type,read_at FROM notifications").fetchone()),
                (50, "draw_active", None),
            )
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM restriction_requests").fetchone()[0], 0)
            finalisation = connection.execute(
                'SELECT restrictions_finalised_at, restrictions_finalised_revision, draw_revision '
                'FROM "groups" WHERE id = 1'
            ).fetchone()
            self.assertEqual(
                tuple(finalisation),
                (100, finalisation["draw_revision"], finalisation["draw_revision"]),
            )

    def test_v12_general_redraw_migration_preserves_activity_notifications_and_draws(self):
        self.seed_v10_data()
        with patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", self.empty_migration), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", self.empty_migration):
            initialize_database(self.path)
        with connect_database(self.path, write=True) as connection:
            connection.execute("PRAGMA user_version = 12")
        initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 16)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(
                tuple(connection.execute("SELECT id, type, created_at FROM exchange_activity").fetchone()),
                (40, "exchange_created", 100),
            )
            self.assertEqual(
                tuple(connection.execute("SELECT id, type, read_at FROM notifications").fetchone()),
                (50, "draw_active", None),
            )
            self.assertEqual(
                tuple(connection.execute("SELECT id, status, redraw_reason FROM draw_versions").fetchone()),
                (30, "active", None),
            )
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM redraw_requests").fetchone()[0], 0)
            connection.execute(
                "INSERT INTO redraw_requests (group_id, requester_id, status, created_at) "
                "VALUES (1, 2, 'pending', 200)"
            )

    def test_failed_v13_migration_rolls_back_schema_and_preserves_rows(self):
        self.seed_v10_data()
        with patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", self.empty_migration), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", self.empty_migration):
            initialize_database(self.path)
        with connect_database(self.path, write=True) as connection:
            connection.execute("PRAGMA user_version = 12")
        self.empty_migration.write_text(
            "CREATE TABLE migration_probe (value TEXT);\n"
            "DROP TABLE notifications;\n"
            "SELECT * FROM table_that_does_not_exist;\n",
            encoding="utf-8",
        )
        with patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration):
            with self.assertRaises(sqlite3.OperationalError):
                initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 12)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM exchange_activity").fetchone()[0], 1)
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='migration_probe'"
                ).fetchone()[0],
                0,
            )

    def test_failed_v11_migration_rolls_back_schema_and_data(self):
        self.seed_v10_data()
        self.empty_migration.write_text(
            "CREATE TABLE migration_probe (value TEXT);\n"
            "DROP TABLE notifications;\n"
            "SELECT * FROM table_that_does_not_exist;\n",
            encoding="utf-8",
        )
        with patch("backend.database.RESTRICTION_REQUESTS_MIGRATION", self.empty_migration):
            with self.assertRaises(sqlite3.OperationalError):
                initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 10)
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='migration_probe'"
                ).fetchone()[0],
                0,
            )
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM exchange_activity").fetchone()[0], 1)

    def test_failed_finalisation_migration_rolls_back_schema_and_preserves_rows(self):
        self.seed_v10_data()
        self.empty_migration.write_text(
            "ALTER TABLE participants ADD COLUMN migration_probe TEXT;\n"
            "SELECT * FROM table_that_does_not_exist;\n",
            encoding="utf-8",
        )
        with patch("backend.database.RESTRICTION_FINALISATION_MIGRATION", self.empty_migration):
            with self.assertRaises(sqlite3.OperationalError):
                initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 10)
            self.assertNotIn(
                "migration_probe",
                {row["name"] for row in connection.execute("PRAGMA table_info(participants)")},
            )
            self.assertNotIn(
                "restrictions_finalised_at",
                {row["name"] for row in connection.execute('PRAGMA table_info("groups")')},
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='restriction_requests'"
                ).fetchone()[0],
                0,
            )
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 1)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
