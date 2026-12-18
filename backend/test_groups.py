import sqlite3
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_bytes
from unittest.mock import patch

import jwt
from fastapi.testclient import TestClient

from backend.auth import JWT_ALGORITHM, JWT_ISSUER
from backend.database import SCHEMA_PATH, SCHEMA_VERSION, connect_database, initialize_database
from backend.main import create_app


GROUP = {"name": "December gifts", "budget": "750.25", "exchange_date": "2026-12-20"}
PROFILE_NAMES = {"asha": "Asha Rao", "dev": "Dev Shah", "maya": "Maya Patel"}


class GroupTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database_path = folder / "test.sqlite3"
        key_path = folder / "jwt.key"
        key = token_bytes(32)
        key_path.write_text(key.hex(), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database_path, key_path)))
        with connect_database(self.database_path) as connection:
            connection.executemany(
                "INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)",
                [(user, name, f"{user}@example.com", "unused") for user, name in PROFILE_NAMES.items()],
            )
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(minutes=5)
        self.headers = {}
        with connect_database(self.database_path) as connection:
            for user in PROFILE_NAMES:
                connection.execute(
                    "INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
                    (user, user, int(expires_at.timestamp())),
                )
                token = jwt.encode(
                    {"sub": user, "sid": user, "iss": JWT_ISSUER, "iat": now, "exp": expires_at},
                    key,
                    algorithm=JWT_ALGORITHM,
                )
                self.headers[user] = {"Authorization": f"Bearer {token}"}

    def create_group(self, organiser="asha", **fields):
        response = self.client.post("/groups", json={**GROUP, **fields}, headers=self.headers[organiser])
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def join(self, code, user="dev"):
        return self.client.post(
            "/groups/join", json={"invitation_code": code}, headers=self.headers[user]
        )

    def joined_group(self):
        group = self.create_group()
        response = self.join(group["invitation_code"])
        self.assertEqual(response.status_code, 201)
        return group, response.json()

    def test_all_group_routes_require_a_bearer_token(self):
        requests = (
            ("post", "/groups", GROUP),
            ("post", "/groups/join", {"invitation_code": "ABCDEF0123456789"}),
            ("get", "/groups", None),
            ("get", "/groups/1", None),
            ("put", "/groups/1/wishlist", {"details": "A book"}),
            ("get", "/groups/1/wishlist", None),
            ("put", "/groups/1/restrictions", {"pairs": []}),
            ("get", "/groups/1/restrictions", None),
        )
        for method, path, body in requests:
            with self.subTest(method=method, path=path):
                options = {"json": body} if body is not None else {}
                response = self.client.request(method, path, **options)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["www-authenticate"], "Bearer")

    def test_create_group_sets_organiser_and_adds_first_participant(self):
        group = self.create_group(name=" December gifts ", budget=750.25)
        self.assertEqual(
            group,
            {
                "id": group["id"], "name": GROUP["name"], "budget": "750.25",
                "exchange_date": GROUP["exchange_date"], "is_organiser": True,
                "participant_id": group["participant_id"], "invitation_code": group["invitation_code"],
                "draw_completed": False,
                "active_draw_version_id": None,
                "restrictions_finalised": False,
                "status": "open",
                "description": None, "currency": "INR", "time_zone": "UTC",
                "wishlist_deadline": None, "gift_preparation_deadline": None,
                "restrictions_deadline": None, "draw_deadline": None,
                "organiser_id": "asha", "participant_count": 1,
            },
        )
        self.assertRegex(group["invitation_code"], r"^[0-9A-F]{16}$")
        detail = self.client.get(f"/groups/{group['id']}", headers=self.headers["asha"]).json()
        detail["participants"] = [{"id": p["id"], "name": p["name"]} for p in detail["participants"]]
        self.assertEqual(
            detail, {**group, "participants": [{"id": group["participant_id"], "name": "Asha Rao"}]}
        )
        with connect_database(self.database_path) as connection:
            self.assertEqual(connection.execute('SELECT budget_cents FROM "groups"').fetchone()[0], 75025)

    def test_duplicate_group_name_and_invitation_code_collision(self):
        with patch("backend.database.token_hex", side_effect=["a" * 16, "a" * 16, "b" * 16]):
            first = self.create_group()
            second = self.create_group(organiser="dev")
        self.assertEqual(first["invitation_code"], "A" * 16)
        self.assertEqual(second["invitation_code"], "B" * 16)
        response = self.client.post("/groups", json=GROUP, headers=self.headers["asha"])
        self.assertEqual(response.status_code, 409)

    def test_group_and_invitation_inputs_are_validated(self):
        for bad in (
            {"name": "   "}, {"budget": "0"}, {"budget": "-1"}, {"budget": "1.001"},
            {"budget": "1000000"}, {"budget": "NaN"}, {"exchange_date": "2026-02-30"},
            {"exchange_date": "2026-12-20T00:00:00"}, {"owner_id": "dev"},
        ):
            with self.subTest(bad=bad):
                response = self.client.post("/groups", json={**GROUP, **bad}, headers=self.headers["asha"])
                self.assertEqual(response.status_code, 422)
        self.assertEqual(self.join("too-short").status_code, 422)
        self.assertEqual(self.join("0" * 16).status_code, 404)
        self.assertEqual(self.client.get("/groups/0", headers=self.headers["asha"]).status_code, 422)

    def test_join_lists_only_member_groups_and_hides_code_from_members(self):
        group = self.create_group()
        other = self.create_group(organiser="maya", name="Other group")
        response = self.join(f" {group['invitation_code'].lower()} ")
        self.assertEqual(response.status_code, 201)
        member = response.json()
        self.assertEqual(member["id"], group["id"])
        self.assertNotEqual(member["participant_id"], group["participant_id"])
        self.assertFalse(member["is_organiser"])
        self.assertIsNone(member["invitation_code"])
        self.assertEqual(self.join(group["invitation_code"]).status_code, 409)
        self.assertEqual(self.join(group["invitation_code"], user="asha").status_code, 409)
        self.assertEqual(self.client.get("/groups", headers=self.headers["dev"]).json(), [member])
        self.assertEqual(self.client.get("/groups", headers=self.headers["maya"]).json(), [other])
        detail = self.client.get(f"/groups/{group['id']}", headers=self.headers["dev"]).json()
        detail["participants"] = [{"id": p["id"], "name": p["name"]} for p in detail["participants"]]
        self.assertEqual(
            detail,
            {**member, "participants": [
                {"id": group["participant_id"], "name": "Asha Rao"},
                {"id": member["participant_id"], "name": "Dev Shah"},
            ]},
        )

    def test_outsiders_cannot_access_groups_wishlists_or_restrictions(self):
        group_id = self.create_group()["id"]
        for method, suffix, options in (
            ("get", "", {}), ("get", "/wishlist", {}), ("get", "/restrictions", {}),
            ("put", "/wishlist", {"json": {"details": "A book"}}),
            ("put", "/restrictions", {"json": {"pairs": []}}),
        ):
            with self.subTest(method=method, suffix=suffix):
                response = self.client.request(
                    method, f"/groups/{group_id}{suffix}", headers=self.headers["maya"], **options
                )
                self.assertEqual(response.status_code, 404)
                self.assertEqual(response.json(), {"detail": "Group not found."})

    def test_wishlists_are_private_and_can_be_updated(self):
        group, member = self.joined_group()
        url = f"/groups/{group['id']}/wishlist"
        self.assertEqual(self.client.get(url, headers=self.headers["dev"]).json(), {"details": None})
        for user, text in (("asha", "A book"), ("dev", "A mug"), ("dev", "A blue mug")):
            response = self.client.put(url, json={"details": text}, headers=self.headers[user])
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), {"details": text})
        self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), {"details": "A book"})
        self.assertEqual(self.client.get(url, headers=self.headers["dev"]).json(), {"details": "A blue mug"})
        for bad in ({"details": "   "}, {"details": "a" * 2001}, {"details": "A pen", "participant_id": member["participant_id"]}):
            with self.subTest(bad=bad):
                response = self.client.put(url, json=bad, headers=self.headers["asha"])
                self.assertEqual(response.status_code, 422)

    def test_organiser_can_replace_and_clear_bidirectional_restrictions(self):
        group, member = self.joined_group()
        url = f"/groups/{group['id']}/restrictions"
        first, second = group["participant_id"], member["participant_id"]
        self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), {"pairs": []})
        self.assertEqual(self.client.get(url, headers=self.headers["dev"]).status_code, 403)
        self.assertEqual(
            self.client.put(url, json={"pairs": []}, headers=self.headers["dev"]).status_code, 403
        )
        response = self.client.put(url, json={"pairs": [[second, first]]}, headers=self.headers["asha"])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"pairs": [[first, second]]})
        self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), response.json())
        self.assertEqual(
            self.client.put(url, json={"pairs": []}, headers=self.headers["asha"]).json(), {"pairs": []}
        )
        self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), {"pairs": []})

    def test_invalid_restrictions_leave_previous_pairs_untouched(self):
        group, member = self.joined_group()
        other = self.create_group(organiser="maya")
        url = f"/groups/{group['id']}/restrictions"
        first, second = group["participant_id"], member["participant_id"]
        valid = {"pairs": [[first, second]]}
        self.assertEqual(self.client.put(url, json=valid, headers=self.headers["asha"]).status_code, 200)
        for pairs in (
            [[first, first]], [[first, 999]], [[first, other["participant_id"]]],
            [[first, second], [second, first]], [[first, True]], [[first, str(second)]], [[first]],
        ):
            with self.subTest(pairs=pairs):
                response = self.client.put(url, json={"pairs": pairs}, headers=self.headers["asha"])
                self.assertEqual(response.status_code, 422)
                self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), valid)

    def test_draw_locks_joining_and_restrictions_even_when_assignments_are_removed(self):
        group, member = self.joined_group()
        group_id = group["id"]
        url = f"/groups/{group_id}/restrictions"
        first, second = group["participant_id"], member["participant_id"]
        finalised = self.client.post(
            f"/groups/{group_id}/restrictions/finalise", headers=self.headers["asha"]
        )
        self.assertEqual(finalised.status_code, 200, finalised.text)
        drawn = self.client.post(f"/groups/{group_id}/draw", json={}, headers=self.headers["asha"])
        self.assertEqual(drawn.status_code, 200, drawn.text)
        with connect_database(self.database_path) as connection:
            draw_version_id = connection.execute(
                'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()[0]
        detail = self.client.get(f"/groups/{group_id}", headers=self.headers["dev"]).json()
        self.assertEqual(set(detail), set(member) | {"participants"})
        self.assertTrue(detail["draw_completed"])
        with connect_database(self.database_path) as connection:
            connection.execute("DELETE FROM assignments WHERE group_id = ?", (group_id,))
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM draw_version_assignments WHERE draw_version_id = ?",
                    (draw_version_id,),
                ).fetchone()[0],
                2,
            )
        self.assertEqual(self.join(group["invitation_code"], user="maya").status_code, 409)
        self.assertEqual(
            self.client.put(url, json={"pairs": [[first, second]]}, headers=self.headers["asha"]).status_code,
            409,
        )
        self.assertEqual(self.client.get(url, headers=self.headers["asha"]).json(), {"pairs": []})
        wishlist = self.client.put(
            f"/groups/{group_id}/wishlist", json={"details": "A book"}, headers=self.headers["dev"]
        )
        self.assertEqual(wishlist.status_code, 200)

    def test_create_rolls_back_when_organiser_membership_cannot_be_inserted(self):
        with connect_database(self.database_path) as connection:
            connection.execute(
                """
                CREATE TRIGGER prevent_insert BEFORE INSERT ON participants BEGIN
                    SELECT RAISE(ABORT, 'test insert error');
                END
                """
            )
        with self.assertRaises(sqlite3.IntegrityError):
            self.client.post("/groups", json=GROUP, headers=self.headers["asha"])
        with connect_database(self.database_path) as connection:
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM "groups"').fetchone()[0], 0)

    def test_swagger_declares_bearer_auth_and_cors_accepts_put(self):
        paths = self.client.get("/openapi.json").json()["paths"]
        self.assertEqual(paths["/groups/{group_id}/wishlist"]["put"]["security"], [{"HTTPBearer": []}])
        response = self.client.options(
            "/groups/1/wishlist",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "PUT",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["access-control-allow-origin"], "http://localhost:5173")


class PhaseFourMigrationTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = folder / "phase3.sqlite3"
        with connect_database(self.path) as connection:
            connection.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
            connection.execute("PRAGMA user_version = 2")
            connection.execute("INSERT INTO users VALUES ('A', 'Asha', 'asha@example.com', 'unused')")
            connection.execute("INSERT INTO users VALUES ('B', 'Dev', 'dev@example.com', 'unused')")
            connection.execute("""INSERT INTO "groups" VALUES (1, 'Old open group', 'A')""")
            connection.execute("""INSERT INTO "groups" VALUES (2, 'Old drawn group', 'A')""")
            connection.execute("INSERT INTO participants VALUES (1, 2, 'A')")
            connection.execute("INSERT INTO participants VALUES (2, 2, 'B')")
            connection.execute("INSERT INTO assignments VALUES (1, 2, 1, 2)")

    def test_upgrade_preserves_records_and_is_repeatable(self):
        initialize_database(self.path)
        with connect_database(self.path) as connection:
            first_pass = connection.execute('SELECT * FROM "groups" ORDER BY id').fetchall()
        initialize_database(self.path)
        with connect_database(self.path) as connection:
            rows = connection.execute('SELECT * FROM "groups" ORDER BY id').fetchall()
            self.assertEqual(rows, first_pass)
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], SCHEMA_VERSION)
            self.assertIsNone(rows[0]["budget_cents"])
            self.assertIsNone(rows[0]["exchange_date"])
            self.assertRegex(rows[0]["invitation_code"], r"^[0-9A-F]{16}$")
            self.assertNotEqual(rows[0]["invitation_code"], rows[1]["invitation_code"])
            self.assertEqual([row["draw_completed"] for row in rows], [0, 0])
            self.assertEqual([row["needs_repair"] for row in rows], [0, 1])
            self.assertEqual(
                connection.execute("SELECT user_id FROM participants WHERE group_id = 1").fetchone()[0],
                "A",
            )
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM assignments").fetchone()[0], 1)
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_failed_upgrade_rolls_back_schema_changes(self):
        with patch("backend.database.new_invitation_code", side_effect=RuntimeError("test failure")):
            with self.assertRaisesRegex(RuntimeError, "test failure"):
                initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 2)
            columns = connection.execute('PRAGMA table_info("groups")').fetchall()
            self.assertEqual([row["name"] for row in columns], ["id", "name", "owner_id"])
