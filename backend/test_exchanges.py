import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_bytes
from threading import Barrier

import jwt
from fastapi.testclient import TestClient

from backend.auth import JWT_ALGORITHM, JWT_ISSUER
from backend.database import connect_database
from backend.main import create_app


PEOPLE = {"a": "Asha", "b": "Dev", "c": "Maya", "d": "Ravi", "e": "Zoya", "outsider": "Tara"}


class ExchangeTests(unittest.TestCase):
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
                [(user, name, f"{user}@example.com", "unused") for user, name in PEOPLE.items()],
            )
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(minutes=5)
        self.headers = {}
        with connect_database(self.database_path) as connection:
            for user in PEOPLE:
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

    def request(self, method, path, user="a", body=None):
        self.finalise_before_draw(method, path, user)
        options = {"json": body} if body is not None else {}
        return self.client.request(method, path, headers=self.headers.get(user, {}), **options)

    def finalise_before_draw(self, method, path, user):
        if method != "POST" or not (path.endswith("/draw") or path.endswith("/approve")):
            return
        group_path = path.split("/draws/")[0] if path.endswith("/approve") else path[:-5]
        headers = self.headers.get(user, {})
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

    def create_group(self, members="abcd", organiser="a", name="December gifts"):
        response = self.request(
            "POST", "/groups", organiser,
            {"name": name, "budget": "750.25", "exchange_date": "2026-12-20"},
        )
        self.assertEqual(response.status_code, 201, response.text)
        group = response.json()
        ids = {organiser: group["participant_id"]}
        for user in members:
            if user != organiser:
                joined = self.request(
                    "POST", "/groups/join", user, {"invitation_code": group["invitation_code"]}
                )
                self.assertEqual(joined.status_code, 201, joined.text)
                ids[user] = joined.json()["participant_id"]
        return group, ids

    def save_cycle(self, group_id, ids, order):
        recipients = order[1:] + order[:1]
        now = int(datetime.now(timezone.utc).timestamp())
        pairs = [(group_id, ids[giver], ids[recipient]) for giver, recipient in zip(order, recipients)]
        with connect_database(self.database_path, write=True) as connection:
            owner_id = connection.execute(
                'SELECT owner_id FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()[0]
            revision = connection.execute(
                'SELECT draw_revision FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()[0]
            draw_version_id = connection.execute(
                """
                INSERT INTO draw_versions (
                    group_id, version_number, status, created_at, created_by, approved_at,
                    participant_count, roster_revision
                )
                VALUES (?, 1, 'active', ?, ?, ?, ?, ?) RETURNING id
                """,
                (group_id, now, owner_id, now, len(pairs), revision),
            ).fetchone()[0]
            connection.executemany(
                """
                INSERT INTO draw_version_assignments (group_id, draw_version_id, giver_id, recipient_id)
                VALUES (?, ?, ?, ?)
                """,
                [(group_id, draw_version_id, giver, recipient) for _, giver, recipient in pairs],
            )
            connection.executemany(
                """
                INSERT INTO gift_progress (group_id, draw_version_id, giver_id, recipient_id, status, updated_at)
                VALUES (?, ?, ?, ?, 'planning', ?)
                """,
                [(group_id, draw_version_id, giver, recipient, now) for _, giver, recipient in pairs],
            )
            connection.executemany(
                "INSERT INTO assignments (group_id, giver_id, recipient_id) VALUES (?, ?, ?)",
                pairs,
            )
            connection.execute(
                """
                UPDATE "groups" SET current_draw_version_id = ?, draw_completed = 1, needs_repair = 0
                    , restrictions_finalised_at = ?, restrictions_finalised_revision = draw_revision
                WHERE id = ?
                """,
                (draw_version_id, now, group_id),
            )

    def approve_pending(self, group_id, user="a"):
        path = f"/groups/{group_id}"
        pending = self.request("GET", path + "/draws/pending", user).json()
        return self.request(
            "POST", path + f"/draws/{pending['draw_version_id']}/approve", user, {}
        )

    def assignments(self, group_id):
        with connect_database(self.database_path) as connection:
            return dict(connection.execute(
                "SELECT giver_id, recipient_id FROM assignments WHERE group_id = ?", (group_id,)
            ).fetchall())

    def assert_valid_matches(self, group_id, participants, forbidden=()):
        assignments = self.assignments(group_id)
        self.assertCountEqual(assignments, participants)
        self.assertCountEqual(assignments.values(), participants)
        for giver, recipient in assignments.items():
            self.assertNotEqual(giver, recipient)
            self.assertNotIn(frozenset((giver, recipient)), {frozenset(pair) for pair in forbidden})
        return assignments

    def test_draw_and_assignment_privacy_with_forbidden_pairs(self):
        group, ids = self.create_group()
        group_id = group["id"]
        path = f"/groups/{group_id}"
        self.assertEqual(
            self.request("GET", path + "/assignment").json(),
            {"detail": "This group has not drawn names yet."},
        )
        pair = (ids["a"], ids["b"])
        self.assertEqual(
            self.request("PUT", path + "/restrictions", body={"pairs": [pair]}).status_code, 200
        )
        wishlists = {"b": "Blue mug", "c": "Mystery novel", "d": "Sketchbook"}
        for user, details in wishlists.items():
            self.assertEqual(
                self.request("PUT", path + "/wishlist", user, {"details": details}).status_code, 200
            )

        drawn = self.request("POST", path + "/draw")
        self.assertEqual(drawn.status_code, 200)
        self.assertEqual(drawn.json(), {"group_id": group_id, "status": "drawn"})
        matches = self.assert_valid_matches(group_id, ids.values(), [pair])
        self.assertEqual(self.request("POST", path + "/draw").status_code, 409)
        self.assertEqual(self.assignments(group_id), matches)
        for giver, giver_id in ids.items():
            with self.subTest(giver=giver):
                recipient = next(user for user, pid in ids.items() if pid == matches[giver_id])
                response = self.request("GET", path + "/assignment", giver)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["cache-control"], "no-store")
                self.assertEqual(response.json(), {
                    "recipient": {
                        "id": ids[recipient], "name": PEOPLE[recipient], "wishlist": wishlists.get(recipient),
                    },
                    "budget": "750.25", "exchange_date": "2026-12-20",
                })
        detail = self.request("GET", path).json()
        detail["participants"] = [{"id": p["id"], "name": p["name"]} for p in detail["participants"]]
        self.assertEqual(detail, {
            **group, "status": "drawn", "draw_completed": True,
            "active_draw_version_id": 1, "restrictions_finalised": True,
            "participant_count": len(ids),
            "participants": [{"id": pid, "name": PEOPLE[user]} for user, pid in ids.items()],
        })

    def test_impossible_draw_remains_open_and_can_be_retried(self):
        group, ids = self.create_group("abc")
        path = f"/groups/{group['id']}"
        self.request("PUT", path + "/restrictions", body={"pairs": [[ids["a"], ids["b"]]]})
        failure = self.request("POST", path + "/draw")
        self.assertEqual(failure.status_code, 409)
        self.assertIn("No valid draw", failure.json()["detail"])
        self.assertEqual(self.assignments(group["id"]), {})
        self.assertEqual(self.request("GET", path).json()["status"], "open")
        self.assertEqual(self.request("POST", path + "/draw", body={"recovery_pairs": []}).status_code, 409)
        self.assertEqual(self.request("PUT", path + "/restrictions", body={"pairs": []}).status_code, 200)
        self.assertEqual(self.request("POST", path + "/draw").status_code, 200)

    def test_authentication_membership_and_organiser_permissions(self):
        group, ids = self.create_group()
        path = f"/groups/{group['id']}"
        for method, route in (("POST", "/draw"), ("GET", "/assignment"), ("POST", "/dropout")):
            with self.subTest(route=route):
                self.assertEqual(self.request(method, path + route, None).status_code, 401)
                self.assertEqual(self.request(method, path + route, "outsider").status_code, 404)
        self.assertEqual(self.request("POST", path + "/draw", "b").status_code, 403)
        self.assertEqual(
            self.request("POST", path + "/dropout", "b", {"participant_id": ids["c"]}).status_code, 403
        )
        self.assertEqual(
            self.request("POST", path + "/dropout", body={"participant_id": 999}).status_code, 404
        )
        self.assertEqual(
            self.request("POST", path + "/dropout", body={"participant_id": True}).status_code, 422
        )
        retired = self.request("POST", path + "/dropout", "b", {})
        self.assertEqual(retired.json(), {
            "participant_id": ids["b"], "status": "open", "draw_version_id": None,
            "outcome": "withdrawn", "repair_method": None
        })
        self.assertEqual(self.request("GET", path + "/assignment", "b").status_code, 404)
        self.assertEqual(self.request("GET", "/groups", "b").json(), [])
        self.assertEqual(self.request("POST", path + "/draw").status_code, 200)
        self.assert_valid_matches(group["id"], [ids[user] for user in "acd"])

    def test_self_dropout_fresh_matching_preserves_valid_pairs_and_is_idempotent(self):
        group, ids = self.create_group()
        group_id = group["id"]
        path = f"/groups/{group_id}"
        self.save_cycle(group_id, ids, "abcd")
        dropped = self.request("POST", path + "/dropout", "b")
        self.assertEqual(dropped.status_code, 200)
        self.assertEqual(dropped.json()["status"], "pending_approval")
        self.assertEqual(dropped.json()["repair_method"], "fresh")
        preserved = {ids["a"]: ids["c"], ids["c"]: ids["d"], ids["d"]: ids["a"]}
        self.assertEqual(self.assignments(group_id), {})
        self.assertEqual(self.request("GET", path + "/assignment", "a").status_code, 409)
        self.approve_pending(group_id)
        self.assertEqual(self.assignments(group_id), preserved)
        retry = self.request("POST", path + "/dropout", "b", {"participant_id": ids["b"]})
        self.assertEqual(retry.json()["outcome"], "already_withdrawn")
        self.assertIsNone(retry.json()["status"])
        self.assertIsNone(retry.json()["repair_method"])
        self.assertEqual(self.assignments(group_id), preserved)
        self.assertEqual(self.request("GET", path + "/assignment", "b").status_code, 404)
        self.assertEqual(self.request("GET", path + "/wishlist", "b").status_code, 404)
        self.assertEqual(self.request("GET", path + "/assignment").json()["recipient"]["id"], ids["c"])

    def test_organiser_removal_uses_fresh_matching_when_prior_pairs_are_forbidden(self):
        group, ids = self.create_group("abcde")
        group_id = group["id"]
        path = f"/groups/{group_id}"
        pair = [ids["a"], ids["c"]]
        self.request("PUT", path + "/restrictions", body={"pairs": [pair, [ids["b"], ids["e"]]]})
        self.save_cycle(group_id, ids, "abcde")
        response = self.request("POST", path + "/dropout", body={"participant_id": ids["b"]})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["repair_method"], "fresh")
        self.assertEqual(response.json()["status"], "pending_approval")
        self.approve_pending(group_id)
        self.assert_valid_matches(group_id, [ids[user] for user in "acde"], [pair])
        self.assertEqual(self.request("GET", path + "/restrictions").json(), {"pairs": [pair]})
        repeat = self.request("POST", path + "/dropout", body={"participant_id": ids["b"]})
        self.assertEqual(repeat.json()["outcome"], "already_withdrawn")

    def test_failed_repair_clears_assignments_until_successful_recovery(self):
        group, ids = self.create_group()
        group_id = group["id"]
        path = f"/groups/{group_id}"
        pair = [ids["a"], ids["c"]]
        self.request("PUT", path + "/restrictions", body={"pairs": [pair]})
        self.save_cycle(group_id, ids, "abcd")
        dropped = self.request("POST", path + "/dropout", "b")
        self.assertEqual(dropped.json(), {
            "participant_id": ids["b"], "status": "needs_repair", "outcome": "withdrawn",
            "draw_version_id": None, "repair_method": None,
        })
        self.assertEqual(self.assignments(group_id), {})
        self.assertEqual(self.request("GET", path).json()["status"], "needs_repair")
        for user in "acd":
            response = self.request("GET", path + "/assignment", user)
            self.assertEqual(response.status_code, 409)
            self.assertEqual(response.json(), {"detail": "Assignments are unavailable until the draw is repaired."})
        self.assertEqual(
            self.request("POST", "/groups/join", "e", {"invitation_code": group["invitation_code"]}).status_code,
            409,
        )
        self.assertEqual(self.request("POST", path + "/draw").status_code, 409)
        failed_recovery = self.request(
            "POST", path + "/draw", body={"recovery_pairs": [[ids["a"], ids["d"]]]}
        )
        self.assertEqual(failed_recovery.status_code, 409)
        self.assertEqual(self.request("GET", path + "/restrictions").json(), {"pairs": [pair]})
        self.assertEqual(self.request("PUT", path + "/restrictions", body={"pairs": []}).status_code, 200)
        self.assertFalse(self.request("GET", path).json()["restrictions_finalised"])
        self.assertEqual(
            self.client.post(path + "/draw", headers=self.headers["a"], json={}).status_code,
            409,
        )
        self.request("POST", path + "/restrictions/finalise")
        recovered = self.request("POST", path + "/draw", body={})
        self.assertEqual(recovered.status_code, 200)
        self.assertEqual(recovered.json()["status"], "pending_approval")
        self.approve_pending(group_id)
        self.assertEqual(self.request("GET", path + "/restrictions").json(), {"pairs": []})
        self.assert_valid_matches(group_id, [ids[user] for user in "acd"])
        self.assertEqual(self.request("GET", path + "/assignment").status_code, 200)

    def test_approved_replacement_restores_draw_and_preserves_old_matches_and_rules(self):
        group, ids = self.create_group()
        group_id = group["id"]
        path = f"/groups/{group_id}"
        pair = [ids["a"], ids["b"]]
        invite = {"invitation_code": group["invitation_code"]}
        self.request("PUT", path + "/restrictions", body={"pairs": [pair]})
        self.save_cycle(group_id, ids, "acbd")
        self.assertEqual(
            self.request("POST", path + "/dropout", "d").json()["status"], "needs_repair"
        )
        self.assertEqual(self.assignments(group_id), {})
        self.assertEqual(self.request("POST", "/groups/join", "e", invite).status_code, 409)
        approval = {"email": "E@example.com"}
        self.assertEqual(self.request("PUT", path + "/replacement", "b", approval).status_code, 403)
        self.assertEqual(
            self.request("PUT", path + "/replacement", body=approval).json(), {"approved": True}
        )
        self.assertEqual(self.request("POST", "/groups/join", "outsider", invite).status_code, 409)
        joined = self.request("POST", "/groups/join", "e", invite)
        self.assertEqual(joined.status_code, 201)
        self.assertEqual(joined.json()["status"], "needs_repair")
        ids["e"] = joined.json()["participant_id"]
        self.assertEqual(self.request("POST", "/groups/join", "e", invite).status_code, 409)
        for user in "abce":
            self.assertEqual(self.request("GET", path + "/assignment", user).status_code, 409)

        recovered = self.request("POST", path + "/draw", body={})
        self.assertEqual(recovered.json(), {"group_id": group_id, "status": "pending_approval"})
        self.approve_pending(group_id)
        matches = self.assert_valid_matches(group_id, [ids[user] for user in "abce"], [pair])
        self.assertEqual(matches[ids["a"]], ids["c"])
        self.assertEqual(matches[ids["c"]], ids["b"])
        self.assertEqual(self.request("GET", path + "/restrictions").json(), {"pairs": [pair]})
        for user in "abce":
            recipient = self.request("GET", path + "/assignment", user).json()["recipient"]
            self.assertEqual(recipient["id"], matches[ids[user]])
        self.assertEqual(self.request("POST", "/groups/join", "outsider", invite).status_code, 409)
        self.assertEqual(
            self.request("PUT", path + "/replacement", body={"email": "outsider@example.com"}).status_code,
            409,
        )
        with connect_database(self.database_path) as connection:
            self.assertIsNone(connection.execute(
                'SELECT replacement_user_id FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()[0])
            self.assertEqual(connection.execute(
                "SELECT COUNT(preferred_recipient_id) FROM participants WHERE group_id = ?", (group_id,)
            ).fetchone()[0], 0)

    def test_approval_can_be_revoked_and_never_allows_former_members_to_rejoin(self):
        group, ids = self.create_group()
        path = f"/groups/{group['id']}"
        invite = {"invitation_code": group["invitation_code"]}
        self.assertEqual(
            self.request("PUT", path + "/replacement", body={"email": "e@example.com"}).status_code, 409
        )
        self.request("PUT", path + "/restrictions", body={"pairs": [[ids["a"], ids["b"]]]})
        self.save_cycle(group["id"], ids, "acbd")
        self.request("POST", path + "/dropout", "d")
        for email, status in (("d@example.com", 409), ("unregistered@example.com", 404)):
            self.assertEqual(
                self.request("PUT", path + "/replacement", body={"email": email}).status_code, status
            )
        self.assertEqual(
            self.request("PUT", path + "/replacement", body={"email": "e@example.com"}).status_code, 200
        )
        self.assertEqual(
            self.request("PUT", path + "/replacement", body={"email": None}).json(), {"approved": False}
        )
        self.assertEqual(self.request("POST", "/groups/join", "e", invite).status_code, 409)

    def test_recovery_still_impossible_after_join_leaves_rules_and_assignments_unchanged(self):
        group, ids = self.create_group()
        path = f"/groups/{group['id']}"
        pair = [ids["a"], ids["b"]]
        self.request("PUT", path + "/restrictions", body={"pairs": [pair]})
        self.save_cycle(group["id"], ids, "acbd")
        self.request("POST", path + "/dropout", "d")
        self.request("POST", path + "/dropout", "c")
        self.request("PUT", path + "/replacement", body={"email": "e@example.com"})
        self.assertEqual(self.request(
            "POST", "/groups/join", "e", {"invitation_code": group["invitation_code"]}
        ).status_code, 201)
        failed = self.request("POST", path + "/draw", body={})
        self.assertEqual(failed.status_code, 409)
        self.assertIn("No valid draw", failed.json()["detail"])
        self.assertEqual(self.request("GET", path).json()["status"], "needs_repair")
        self.assertEqual(self.request("GET", path + "/restrictions").json(), {"pairs": [pair]})
        self.assertEqual(self.assignments(group["id"]), {})
        self.assertEqual(self.request("GET", path + "/assignment", "e").status_code, 409)

    def test_organiser_can_withdraw_and_transfer_control(self):
        group, ids = self.create_group()
        path = f"/groups/{group['id']}"
        self.create_group(organiser="b", members="b")  # Same name, so B cannot take ownership.
        self.save_cycle(group["id"], ids, "abcd")
        self.assertEqual(self.request("POST", path + "/dropout").json()["repair_method"], "fresh")
        self.assertFalse(self.request("GET", path, "b").json()["is_organiser"])
        self.assertTrue(self.request("GET", path, "c").json()["is_organiser"])
        self.assertEqual(self.request("GET", path + "/restrictions", "c").status_code, 200)
        self.assertEqual(self.request("GET", path + "/assignment").status_code, 404)
        pending = self.request("GET", path + "/draws/pending", "c").json()
        self.assertEqual(
            self.request("POST", path + f"/draws/{pending['draw_version_id']}/approve", "c", {}).status_code,
            200,
        )
        self.assertEqual(
            self.request("POST", path + "/dropout", body={"participant_id": ids["a"]}).json()["outcome"],
            "already_withdrawn",
        )
        self.assertEqual(
            self.request("POST", path + "/dropout", body={"participant_id": ids["b"]}).status_code, 403
        )

    def test_last_organiser_cannot_withdraw_without_a_successor(self):
        group, _ = self.create_group("a")
        path = f"/groups/{group['id']}"
        self.assertEqual(self.request("POST", path + "/dropout").status_code, 409)
        self.assertTrue(self.request("GET", path).json()["is_organiser"])

    def test_failed_repair_write_rolls_back_withdrawal_and_original_assignments(self):
        group, ids = self.create_group()
        self.save_cycle(group["id"], ids, "abcd")
        original = self.assignments(group["id"])
        with connect_database(self.database_path) as connection:
            connection.execute(
                """
                CREATE TRIGGER fail_assignment BEFORE INSERT ON draw_version_assignments BEGIN
                    SELECT RAISE(ABORT, 'test assignment failure');
                END
                """
            )
        path = f"/groups/{group['id']}"
        with self.assertRaises(sqlite3.IntegrityError):
            self.request("POST", path + "/dropout", "b")
        self.assertEqual(self.assignments(group["id"]), original)
        self.assertEqual(self.request("GET", path + "/assignment", "b").status_code, 200)

    def test_simultaneous_draws_only_save_one_mapping(self):
        group, ids = self.create_group()
        path = f"/groups/{group['id']}/draw"
        self.request("POST", f"/groups/{group['id']}/restrictions/finalise")
        barrier = Barrier(2, timeout=5)

        def draw():
            barrier.wait()
            return self.request("POST", path).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = list(executor.map(lambda _: draw(), range(2)))
        self.assertCountEqual(results, [200, 409])
        self.assert_valid_matches(group["id"], ids.values())

    def test_simultaneous_draw_and_dropout_leave_only_active_assignments(self):
        group, ids = self.create_group("abc")
        path = f"/groups/{group['id']}"
        self.request("POST", path + "/restrictions/finalise")
        barrier = Barrier(2, timeout=5)

        def submit(user, endpoint):
            barrier.wait()
            return self.request("POST", path + endpoint, user).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            draw = executor.submit(submit, "a", "/draw")
            dropout = executor.submit(submit, "b", "/dropout")
            self.assertIn(draw.result(), {200, 409})
            self.assertEqual(dropout.result(), 200)
        status = self.request("GET", path).json()["status"]
        if status == "open":
            self.request("POST", path + "/restrictions/finalise")
            status = self.request("POST", path + "/draw").json()["status"]
        if status == "needs_repair":
            self.assertEqual(self.request("POST", path + "/draw").json()["status"], "pending_approval")
            status = "pending_approval"
        if status == "pending_approval":
            self.approve_pending(group["id"])
        self.assert_valid_matches(group["id"], [ids["a"], ids["c"]])

    def test_simultaneous_dropouts_repair_the_latest_committed_draw(self):
        group, ids = self.create_group("abcde")
        self.save_cycle(group["id"], ids, "abcde")
        path = f"/groups/{group['id']}/dropout"
        barrier = Barrier(2, timeout=5)

        def withdraw(user):
            barrier.wait()
            return self.request("POST", path, user).json()

        with ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(executor.map(withdraw, ("b", "c")))
        self.assertTrue(all(response["outcome"] == "withdrawn" for response in responses))
        self.assertTrue(all(response["repair_method"] == "fresh" for response in responses))
        self.approve_pending(group["id"])
        self.assert_valid_matches(group["id"], [ids[user] for user in "ade"])
