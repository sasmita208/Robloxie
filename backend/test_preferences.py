import sqlite3
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path
from secrets import token_hex
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.database import connect_database, initialize_database
from backend.main import create_app
from backend.matching import draw_assignments, repair_dropout


class PreferenceTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.tokens = {}
        for name in ("Alice", "Bob", "Chloe", "Dan"):
            credentials = {"email": f"{name}@example.com", "password": token_hex(16)}
            self.call(201, "POST", "/signup", {"name": name, **credentials})
            self.tokens[name] = self.call(200, "POST", "/login", credentials)["access_token"]

    def call(self, status, method, path, data=None, user="Alice"):
        token = self.tokens.get(user)
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        self.finalise_before_draw(method, path, headers)
        response = self.client.request(method, path, headers=headers, json=data)
        self.assertEqual(response.status_code, status, response.text)
        return response.json() if response.content else None

    def finalise_before_draw(self, method, path, headers):
        if method != "POST" or not (path.endswith("/draw") or path.endswith("/approve")):
            return
        group_path = path.split("/draws/")[0] if path.endswith("/approve") else path[:-5]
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

    def group(self, members=("Bob", "Chloe"), **settings):
        group = self.call(201, "POST", "/groups", {
            "name": "Gift exchange", "budget": "50", "exchange_date": "2099-12-20", **settings,
        })
        self.path = f"/groups/{group['id']}"
        self.code = group["invitation_code"]
        self.ids = {"Alice": group["participant_id"]}
        for name in members:
            self.join(name)

    def join(self, name):
        joined = self.call(201, "POST", "/groups/join", {"invitation_code": self.code}, user=name)
        self.ids[name] = joined["participant_id"]

    def rules(self, user, *excluded, status=200):
        body = {"excluded_participant_ids": [self.ids[name] for name in excluded]}
        if status != 200:
            return self.call(status, "PUT", self.path + "/restrictions/me", body, user)
        group_id = int(self.path.rsplit("/", 1)[1])
        participant_id = self.ids[user]
        with connect_database(self.database, write=True) as connection:
            previous = {
                row[0]
                for row in connection.execute(
                    "SELECT recipient_id FROM personal_restrictions WHERE group_id = ? AND giver_id = ?",
                    (group_id, participant_id),
                )
            }
            selected = set(body["excluded_participant_ids"])
            if previous != selected:
                connection.execute(
                    "DELETE FROM personal_restrictions WHERE group_id = ? AND giver_id = ?",
                    (group_id, participant_id),
                )
                connection.executemany(
                    "INSERT INTO personal_restrictions (group_id, giver_id, recipient_id) VALUES (?, ?, ?)",
                    [(group_id, participant_id, recipient_id) for recipient_id in sorted(selected)],
                )
                connection.execute(
                    "UPDATE participants SET restrictions_submitted_at = NULL WHERE id = ?",
                    (participant_id,),
                )
                connection.execute(
                    'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?',
                    (group_id,),
                )
        return self.call(200, "GET", self.path + "/restrictions/me", user=user)

    def recipient(self, user):
        return self.call(200, "GET", self.path + "/assignment", user=user)["recipient"]["id"]

    def approve_pending(self, user="Alice"):
        pending = self.call(200, "GET", self.path + "/draws/pending", user=user)
        return self.call(
            200, "POST", self.path + f"/draws/{pending['draw_version_id']}/approve", {}, user
        )

    def test_item_crud_priorities_and_legacy_text(self):
        self.group()
        wishlist = self.path + "/wishlist"
        self.call(200, "PUT", wishlist, {"details": "Legacy note only."})
        items = wishlist + "/items"
        self.assertEqual(self.call(200, "GET", items), {
            "participant_id": self.ids["Alice"], "legacy_details": "Legacy note only.",
            "items": [], "completed_at": None,
        })
        for index, priority in enumerate(("must_have", "would_love", "just_an_idea")):
            saved = self.call(201, "POST", items, {
                "name": " Blue mug ", "description": "Stoneware", "notes": "Any shade of blue",
                "priority": priority, "estimated_price": index, "product_url": "https://example.org/mug",
            })
            self.assertEqual(saved, {
                "id": saved["id"], "name": "Blue mug", "description": "Stoneware",
                "notes": "Any shade of blue", "priority": priority, "estimated_price": f"{index}.00",
                "product_url": "https://example.org/mug",
            })
        original = self.call(200, "GET", items)["items"]
        self.assertEqual(len({item["id"] for item in original}), 3)
        first = items + f"/{original[0]['id']}"
        edited = self.call(200, "PATCH", first, {"product_url": None, "estimated_price": None, "name": "New mug"})
        self.assertEqual(edited, {**original[0], "product_url": None, "estimated_price": None, "name": "New mug"})
        self.call(204, "DELETE", first)
        self.assertEqual(self.call(200, "GET", items)["items"], original[1:])
        self.assertEqual(self.call(200, "GET", wishlist), {"details": "Legacy note only."})

    def test_invalid_items_and_empty_or_null_updates(self):
        self.group()
        items = self.path + "/wishlist/items"
        good = {"name": "A mug", "priority": "must_have"}
        saved = self.call(201, "POST", items, good)
        for invalid in (
            {"priority": "Would Love"}, {"name": " "}, {"notes": "x" * 1001}, {"description": "x" * 1001},
            {"estimated_price": "-1"}, {"estimated_price": "10.001"}, {"estimated_price": "1000000"},
            {"product_url": "javascript:alert(1)"}, {"product_url": "/local"},
            {"product_url": "https://user:password@example.org/"}, {"id": 10},
        ):
            with self.subTest(invalid=invalid):
                self.call(422, "POST", items, {**good, **invalid})
        for invalid in ({}, {"name": None}, {"description": None}, {"priority": None}, {"notes": None}):
            self.call(422, "PATCH", items + f"/{saved['id']}", invalid)
        self.assertEqual(self.call(200, "GET", items)["items"], [saved])

    def test_member_visibility_is_read_only_and_ends_on_departure(self):
        self.group()
        items = self.path + "/wishlist/items"
        self.call(200, "PUT", self.path + "/wishlist", {"details": "A hand-written note"}, "Bob")
        item = self.call(201, "POST", items, {"name": "A mug", "priority": "must_have"}, "Bob")
        bob_wishlist = self.path + f"/participants/{self.ids['Bob']}/wishlist"
        self.call(409, "GET", bob_wishlist)
        self.assertEqual(self.call(200, "GET", items, user="Bob")["items"], [item])
        legacy_wishlist = self.call(200, "GET", self.path + "/wishlist", user="Bob")
        self.assertEqual(legacy_wishlist["details"], "A hand-written note")
        self.call(401, "GET", bob_wishlist, user=None)
        self.call(404, "GET", bob_wishlist, user="Dan")
        self.call(404, "PATCH", items + f"/{item['id']}", {"name": "Unauthorised"})
        self.call(404, "DELETE", items + f"/{item['id']}")
        self.call(200, "POST", self.path + "/dropout", {}, "Bob")
        self.call(409, "GET", bob_wishlist)
        self.call(404, "GET", items, user="Bob")
        self.call(404, "GET", self.path + "/restrictions/me", user="Bob")
        self.call(404, "POST", items, {"name": "A mug", "priority": "must_have"}, "Bob")
        self.rules("Alice", "Bob", status=422)

    def test_assigned_recipient_wishlist_is_available_to_giver(self):
        self.group()
        items = self.path + "/wishlist/items"
        for user in ("Bob", "Chloe"):
            self.call(201, "POST", items, {
                "name": f"{user}'s gift idea", "priority": "would_love",
            }, user)

        self.call(200, "POST", self.path + "/draw", {})
        recipient_id = self.recipient("Alice")
        wishlist = self.call(
            200, "GET", self.path + f"/participants/{recipient_id}/wishlist", user="Alice"
        )

        self.assertEqual(wishlist["participant_id"], recipient_id)
        self.assertEqual(len(wishlist["items"]), 1)
        expected_names = {
            self.ids["Bob"]: "Bob's gift idea",
            self.ids["Chloe"]: "Chloe's gift idea",
        }
        self.assertEqual(wishlist["items"][0]["name"], expected_names[recipient_id])

    def test_giver_cannot_read_a_different_participants_wishlist(self):
        self.group()
        self.call(200, "POST", self.path + "/draw", {})
        recipient_id = self.recipient("Alice")
        other_participant_id = next(
            participant_id for participant_id in self.ids.values()
            if participant_id != recipient_id
        )

        self.call(
            404, "GET", self.path + f"/participants/{other_participant_id}/wishlist", user="Alice"
        )

    def test_non_member_cannot_read_recipient_wishlist(self):
        self.group()
        self.call(200, "POST", self.path + "/draw", {})
        recipient_id = self.recipient("Alice")

        self.call(
            404, "GET", self.path + f"/participants/{recipient_id}/wishlist", user="Dan"
        )

    def test_wishlist_access_requires_an_active_assignment(self):
        self.group()

        self.call(
            409, "GET", self.path + f"/participants/{self.ids['Bob']}/wishlist", user="Alice"
        )

    def test_pending_draw_does_not_expose_recipient_wishlist(self):
        self.group(members=("Bob", "Chloe", "Dan"))
        self.call(200, "POST", self.path + "/draw", {})
        result = self.call(200, "POST", self.path + "/dropout", {}, "Dan")
        self.assertEqual(result["status"], "pending_approval")

        self.call(
            409, "GET", self.path + f"/participants/{self.ids['Bob']}/wishlist", user="Alice"
        )

    def test_empty_completion_is_idempotent_and_edits_reset_status(self):
        self.group()
        path = self.path
        empty = self.call(200, "POST", path + "/wishlist/complete", user="Bob")
        self.assertEqual(empty["items"], [])
        self.assertIsNotNone(empty["completed_at"])
        self.assertEqual(self.call(200, "POST", path + "/wishlist/complete", user="Bob"), empty)
        self.call(201, "POST", path + "/wishlist/items", {"name": "Mug", "priority": "must_have"}, "Bob")
        self.assertIsNone(self.call(200, "GET", path + "/wishlist/items", user="Bob")["completed_at"])
        submitted = self.call(200, "POST", path + "/restrictions/me/submit", user="Bob")
        self.assertEqual(submitted["excluded_participant_ids"], [])
        self.assertIsNotNone(submitted["submitted_at"])
        self.assertEqual(self.call(200, "POST", path + "/restrictions/me/submit", user="Bob"), submitted)
        self.assertEqual(self.rules("Bob"), submitted)
        self.call(200, "POST", path + "/disband")
        history = self.call(200, "GET", path + "/history")["activity"]
        events = [event for event in history if event["type"] in {"wishlist_completed", "restrictions_submitted"}]
        self.assertEqual([event["type"] for event in events], ["wishlist_completed", "restrictions_submitted"])
        self.assertEqual([event["participant_id"] for event in events], [self.ids["Bob"]] * 2)
        self.assertNotIn("Mug", str(events))
        self.assertNotIn("excluded_participant_ids", str(events))

    def test_private_selection_validation_and_organiser_status_only(self):
        self.group()
        choices = self.rules("Bob", "Alice")
        self.assertEqual(choices["excluded_participant_ids"], [self.ids["Alice"]])
        self.rules("Bob", "Alice", "Alice", status=422)
        self.rules("Bob", "Bob", status=422)
        other = self.call(201, "POST", "/groups", {
            "name": "Other exchange", "budget": "10", "exchange_date": "2099-12-20",
        }, "Dan")
        self.call(422, "PUT", self.path + "/restrictions/me", {
            "excluded_participant_ids": [other["participant_id"]],
        }, "Bob")
        self.call(200, "POST", self.path + "/restrictions/me/submit", user="Bob")
        self.assertEqual(self.call(200, "GET", self.path + "/restrictions/me"), {
            "excluded_participant_ids": [], "submitted_at": None,
        })
        self.assertEqual(self.call(200, "GET", self.path + "/restrictions"), {"pairs": []})
        expected = [{"participant_id": self.ids[name], "status": "submitted" if name == "Bob" else "not_submitted"}
                    for name in ("Alice", "Bob", "Chloe")]
        self.assertEqual(self.call(200, "GET", self.path + "/restrictions/completion"), {"participants": expected})
        self.call(403, "GET", self.path + "/restrictions/completion", user="Bob")
        self.call(404, "GET", self.path + "/restrictions/completion", user="Dan")
        self.assertIsNone(self.rules("Bob", "Chloe")["submitted_at"])

    def test_draw_uses_directional_asymmetry_and_locks_changes(self):
        self.group()
        self.rules("Alice", "Bob")
        self.call(200, "POST", self.path + "/draw", {})
        self.assertEqual(self.recipient("Alice"), self.ids["Chloe"])
        self.assertEqual(self.recipient("Bob"), self.ids["Alice"])
        self.assertEqual(self.recipient("Chloe"), self.ids["Bob"])
        self.rules("Alice", status=409)
        self.call(409, "POST", self.path + "/restrictions/me/submit")

    def test_bidirectional_and_personal_rules_apply_together(self):
        self.group(members=("Bob", "Chloe", "Dan"))
        self.rules("Alice", "Bob")
        self.call(200, "PUT", self.path + "/restrictions", {"pairs": [[self.ids["Alice"], self.ids["Chloe"]]]})
        self.call(200, "POST", self.path + "/draw", {})
        recipients = {name: self.recipient(name) for name in self.ids}
        self.assertEqual(set(recipients.values()), set(self.ids.values()))
        self.assertEqual(recipients["Alice"], self.ids["Dan"])
        self.assertNotEqual(recipients["Chloe"], self.ids["Alice"])
        for name, recipient in recipients.items():
            self.assertNotEqual(recipient, self.ids[name])

    def test_impossible_initial_draw_and_failed_recovery_leave_rules_intact(self):
        self.group()
        self.rules("Bob", "Alice", "Chloe")
        error = self.call(409, "POST", self.path + "/draw", {})
        self.assertNotIn("Bob", error["detail"])
        self.assertEqual(self.call(200, "GET", self.path)["status"], "open")
        self.rules("Bob", "Alice")
        self.call(200, "POST", self.path + "/draw", {})
        # Drop Chloe to leave Bob and Alice, whose directional rule makes the two-person draw impossible.
        self.assertEqual(self.call(200, "POST", self.path + "/dropout", {}, "Chloe")["status"], "needs_repair")
        self.call(409, "POST", self.path + "/draw", {"recovery_pairs": [[self.ids["Alice"], self.ids["Bob"]]]})
        self.assertEqual(self.call(200, "GET", self.path + "/restrictions"), {"pairs": []})
        self.call(409, "POST", self.path + "/draw", {"recovery_pairs": []})
        self.assertEqual(self.call(200, "GET", self.path + "/restrictions/me", user="Bob")["excluded_participant_ids"],
                         [self.ids["Alice"]])
        self.call(409, "GET", self.path + "/assignment")

    def test_dropout_fresh_matching_respects_directional_rules(self):
        self.group(members=("Bob", "Chloe", "Dan"))
        self.rules("Alice", "Chloe")
        self.rules("Bob", "Dan")
        self.rules("Chloe", "Dan")
        self.rules("Dan", "Alice", "Bob")
        self.call(200, "POST", self.path + "/draw", {})
        self.assertEqual(self.recipient("Alice"), self.ids["Dan"])
        self.assertEqual(self.recipient("Dan"), self.ids["Chloe"])
        result = self.call(200, "POST", self.path + "/dropout", {}, "Dan")
        self.assertEqual(result["repair_method"], "fresh")
        self.assertEqual(result["status"], "pending_approval")
        self.approve_pending()
        self.assertEqual(self.recipient("Alice"), self.ids["Bob"])
        self.assertEqual(self.recipient("Bob"), self.ids["Chloe"])
        self.assertEqual(self.recipient("Chloe"), self.ids["Alice"])

    def test_dropout_fresh_matching_allows_the_reverse_of_a_personal_rule(self):
        self.group(members=("Bob", "Chloe", "Dan"))
        self.rules("Bob", "Dan")
        self.rules("Chloe", "Alice", "Dan")
        self.rules("Dan", "Alice", "Bob")
        self.call(200, "POST", self.path + "/draw", {})
        self.assertEqual(self.recipient("Alice"), self.ids["Dan"])
        self.assertEqual(self.recipient("Dan"), self.ids["Chloe"])
        result = self.call(200, "POST", self.path + "/dropout", {}, "Dan")
        self.assertEqual(result["repair_method"], "fresh")
        self.assertEqual(result["status"], "pending_approval")
        self.approve_pending()
        self.assertEqual(self.recipient("Alice"), self.ids["Chloe"])
        self.assertEqual(self.recipient("Bob"), self.ids["Alice"])
        self.assertEqual(self.recipient("Chloe"), self.ids["Bob"])

    def test_deadline_closes_all_preference_writes_but_not_reads(self):
        self.group(wishlist_deadline="2099-12-18", restrictions_deadline="2099-12-18")
        items = self.path + "/wishlist/items"
        saved = self.call(201, "POST", items, {"name": "Mug", "priority": "must_have"})
        with patch("backend.exchange_settings.utc_now", return_value=datetime(2099, 12, 19, tzinfo=timezone.utc)):
            for method, suffix, body in (
                ("POST", "/wishlist/items", {"name": "Book", "priority": "just_an_idea"}),
                ("PATCH", f"/wishlist/items/{saved['id']}", {"notes": "Late"}),
                ("DELETE", f"/wishlist/items/{saved['id']}", None),
                ("POST", "/wishlist/complete", None),
                ("PUT", "/restrictions/me", {"excluded_participant_ids": []}),
                ("POST", "/restrictions/me/submit", None),
            ):
                self.call(409, method, self.path + suffix, body)
            self.assertEqual(self.call(200, "GET", items)["items"], [saved])
            self.call(200, "GET", self.path + "/restrictions/me")

    def test_late_replacement_has_own_preferences_and_recovery_respects_them(self):
        self.group(wishlist_deadline="2099-12-18", restrictions_deadline="2099-12-18")
        path = self.path
        self.rules("Alice", "Bob")
        self.rules("Chloe", "Alice")
        self.call(201, "POST", path + "/wishlist/items", {"name": "Chloe's mug", "priority": "must_have"}, "Chloe")
        self.call(200, "POST", path + "/draw", {})
        self.assertEqual(self.call(200, "POST", path + "/dropout", {}, "Chloe")["status"], "needs_repair")
        self.call(200, "PUT", path + "/replacement", {"email": "Dan@example.com"})
        self.join("Dan")
        self.assertEqual(self.call(200, "GET", path + "/wishlist/items", user="Dan")["items"], [])
        self.assertEqual(self.call(200, "GET", path + "/restrictions/me", user="Dan")["excluded_participant_ids"], [])
        with patch("backend.exchange_settings.utc_now", return_value=datetime(2099, 12, 19, tzinfo=timezone.utc)):
            self.call(409, "POST", path + "/wishlist/complete", user="Bob")
            self.rules("Bob", "Alice", status=409)
            self.call(201, "POST", path + "/wishlist/items", {"name": "Dan's book", "priority": "would_love"}, "Dan")
            self.call(200, "POST", path + "/wishlist/complete", user="Dan")
            self.rules("Dan", "Bob")
            self.call(200, "POST", path + "/restrictions/me/submit", user="Dan")
            self.call(409, "POST", path + "/draw", {"recovery_pairs": []})
            self.rules("Dan", "Alice")
            self.call(200, "POST", path + "/restrictions/me/submit", user="Dan")
            recovered = self.call(200, "POST", path + "/draw", {})
            self.assertEqual(recovered["status"], "pending_approval")
            self.approve_pending()
            self.assertEqual(self.recipient("Dan"), self.ids["Bob"])
            self.rules("Dan", status=409)
            self.call(409, "POST", path + "/wishlist/complete", user="Dan")
        self.assertEqual(self.call(200, "GET", path + "/restrictions/me", user="Dan")["excluded_participant_ids"],
                         [self.ids["Alice"]])

    def test_completion_event_failure_rolls_back(self):
        self.group()
        with connect_database(self.database) as connection:
            connection.execute(
                """
                CREATE TRIGGER reject_submission BEFORE INSERT ON exchange_activity
                WHEN NEW.type = 'restrictions_submitted'
                BEGIN SELECT RAISE(ABORT, 'test rollback'); END
                """
            )
        self.rules("Bob", "Alice")
        with self.assertRaises(sqlite3.IntegrityError):
            self.call(200, "POST", self.path + "/restrictions/me/submit", user="Bob")
        self.assertIsNone(self.call(200, "GET", self.path + "/restrictions/me", user="Bob")["submitted_at"])


class PreferenceDatabaseAndAlgorithmTests(unittest.TestCase):
    def test_v7_migration_preserves_legacy_rows_and_activity_and_is_repeatable(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        path = folder / "legacy.sqlite3"
        stub = folder / "empty.sql"
        stub.touch()
        with patch("backend.database.PARTICIPANT_PREFERENCES_MIGRATION", stub), \
             patch("backend.database.DRAW_VERSIONS_MIGRATION", stub), \
             patch("backend.database.NOTIFICATIONS_MIGRATION", stub), \
             patch("backend.database.RESTRICTION_REQUESTS_MIGRATION", stub), \
             patch("backend.database.RESTRICTION_FINALISATION_MIGRATION", stub), \
             patch("backend.database.GENERAL_REDRAW_MIGRATION", stub), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", stub), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", stub), \
             patch("backend.database.EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION", stub), \
             patch("backend.database.SCHEMA_VERSION", 7):
            initialize_database(path)
        with connect_database(path) as connection:
            connection.executescript("""
                INSERT INTO users (id, name, email, password_hash) VALUES ('a', 'A', 'a@example.com', 'hash');
                INSERT INTO "groups" (id, name, owner_id) VALUES (1, 'Legacy', 'a');
                INSERT INTO participants (id, group_id, user_id) VALUES (1, 1, 'a');
                INSERT INTO wishlists (participant_id, details) VALUES (1, 'A handwritten card');
                INSERT INTO exchange_activity VALUES (31, 1, 'exchange_created', 'a', 'A', NULL, NULL, 9);
                PRAGMA user_version = 7;
            """)
            tables = [row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type = 'table'")]
            original = {}
            for table in tables:
                columns = ", ".join(f'"{row[1]}"' for row in connection.execute(f'PRAGMA table_info("{table}")'))
                original[table] = columns, [tuple(row) for row in connection.execute(f'SELECT {columns} FROM "{table}"')]
        initialize_database(path)
        initialize_database(path)
        with connect_database(path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 16)
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            for table, (columns, rows) in original.items():
                self.assertEqual([tuple(row) for row in connection.execute(f'SELECT {columns} FROM "{table}"')], rows)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM wishlist_items").fetchone()[0], 0)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM personal_restrictions").fetchone()[0], 0)
            with self.assertRaises(sqlite3.IntegrityError):
                connection.execute("INSERT INTO personal_restrictions VALUES (1, 1, 1)")

    def test_repair_direct_still_allowed_when_only_reverse_edge_is_blocked(self):
        saved = {"A": "D", "B": "A", "C": "B", "D": "C"}
        self.assertEqual(repair_dropout(saved, "D", directional_pairs=[("C", "A")]),
                         ({"A": "C", "B": "A", "C": "B"}, "direct"))
        self.assertEqual(draw_assignments(["A", "B", "C"], directional_pairs=[("A", "B")]),
                         {"A": "C", "B": "A", "C": "B"})
