import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from secrets import token_hex
from threading import Barrier
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.database import connect_database, initialize_database
from backend.main import create_app


class DrawVersionAPITests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.headers = {}
        self.users = {}
        for name in ("Alice", "Bob", "Cara", "Dan", "Eve"):
            credentials = {"email": f"{name}@example.com", "password": token_hex(16)}
            response = self.client.post("/signup", json={"name": name, **credentials})
            self.assertEqual(response.status_code, 201, response.text)
            login = self.client.post("/login", json=credentials)
            self.assertEqual(login.status_code, 200, login.text)
            self.headers[name] = {
                "Authorization": f"Bearer {login.json()['access_token']}"
            }
            self.users[name] = response.json()["id"]

    def call(self, method, path, status, user="Alice", body=None, headers=None):
        self.finalise_before_draw(method, path, user, headers)
        options = {"json": body} if body is not None else {}
        response = self.client.request(
            method, path, headers=headers if headers is not None else self.headers.get(user), **options
        )
        self.assertEqual(response.status_code, status, f"{method} {path}: {response.text}")
        return response.json() if response.content else None

    def finalise_before_draw(self, method, path, user, headers):
        if method != "POST" or not (path.endswith("/draw") or path.endswith("/approve")):
            return
        group_path = path.split("/draws/")[0] if path.endswith("/approve") else path[:-5]
        auth_headers = headers if headers is not None else self.headers.get(user)
        summary = self.client.get(group_path, headers=auth_headers)
        if summary.status_code != 200:
            return
        group = summary.json()
        if (
            group["is_organiser"]
            and not group["restrictions_finalised"]
            and group["status"] in {"open", "needs_repair", "pending_approval"}
        ):
            self.client.post(group_path + "/restrictions/finalise", headers=auth_headers)

    def create_group(self, members=("Bob", "Cara", "Dan")):
        group = self.call(
            "POST",
            "/groups",
            201,
            body={"name": "Gift exchange", "budget": "75.00", "exchange_date": "2099-12-20"},
        )
        path = f"/groups/{group['id']}"
        ids = {"Alice": group["participant_id"]}
        for name in members:
            joined = self.call(
                "POST", "/groups/join", 201, name, {"invitation_code": group["invitation_code"]}
            )
            ids[name] = joined["participant_id"]
        return path, group, ids

    def draw(self, path, ids, mapping=None, user="Alice"):
        if mapping is None:
            return self.call("POST", path + "/draw", 200, user, {})
        assignment = {str(ids[giver]): str(ids[recipient]) for giver, recipient in mapping.items()}
        with patch("backend.exchanges.draw_assignments", return_value=assignment):
            return self.call("POST", path + "/draw", 200, user, {})

    def pending(self, path, user="Alice"):
        return self.call("GET", path + "/draws/pending", 200, user)

    def approve(self, path, draw_version_id, user="Alice", status=200):
        return self.call(
            "POST", path + f"/draws/{draw_version_id}/approve", status, user, {}
        )

    def test_initial_draw_is_active_and_history_is_private(self):
        path, group, ids = self.create_group()
        self.call("GET", path + "/assignment", 409)
        result = self.call("POST", path + "/draw", 200, body={})
        self.assertEqual(result, {"group_id": group["id"], "status": "drawn"})
        detail = self.call("GET", path, 200, "Bob")
        self.assertEqual(detail["status"], "drawn")
        self.assertTrue(detail["draw_completed"])
        for name in ids:
            assignment = self.call("GET", path + "/assignment", 200, name)
            self.assertEqual(set(assignment), {"recipient", "budget", "exchange_date"})
            self.assertNotIn("giver_id", assignment)
            self.assertNotIn("assignments", assignment)
        self.call("GET", path + "/draws/pending", 404)
        with connect_database(self.database) as connection:
            version = connection.execute(
                "SELECT id, status, participant_count FROM draw_versions WHERE group_id = ?",
                (group["id"],),
            ).fetchone()
            self.assertEqual(tuple(version[1:]), ("active", len(ids)))
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM draw_version_assignments WHERE draw_version_id = ?",
                    (version["id"],),
                ).fetchone()[0],
                len(ids),
            )
            self.assertEqual(
                connection.execute(
                    "SELECT type FROM exchange_activity WHERE group_id = ? ORDER BY id DESC LIMIT 1",
                    (group["id"],),
                ).fetchone()[0],
                "draw_completed",
            )

    def test_dropout_invalidates_draw_and_requires_organiser_approval(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        departure = self.call("POST", path + "/dropout", 200, "Dan", {})
        self.assertEqual(departure["status"], "pending_approval")
        self.assertEqual(departure["repair_method"], "fresh")
        version_id = departure["draw_version_id"]
        pending = self.pending(path)
        self.assertEqual(
            set(pending), {"draw_version_id", "status", "participant_count", "created_at"}
        )
        self.assertEqual(pending["draw_version_id"], version_id)
        self.assertEqual(pending["status"], "pending_approval")
        self.assertEqual(pending["participant_count"], 3)
        self.call("GET", path, 200, "Bob")
        self.assertEqual(self.call("GET", path + "/assignment", 409, "Alice")["detail"],
                         "Assignments are unavailable until the draw is approved.")
        self.call("GET", path + "/draws/pending", 403, "Bob")
        self.call("GET", path + "/draws/pending", 404, "Eve")
        self.approve(path, version_id, user="Bob", status=403)
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute("SELECT COUNT(*) FROM assignments WHERE group_id = ?", (group["id"],)).fetchone()[0],
                0,
            )
            versions = connection.execute(
                "SELECT status FROM draw_versions WHERE group_id = ? ORDER BY version_number",
                (group["id"],),
            ).fetchall()
            self.assertEqual([row[0] for row in versions], ["superseded", "pending_approval"])
        self.call("POST", path + f"/draws/{version_id}/reject", 200, body={})
        self.assertEqual(self.call("GET", path, 200)["status"], "needs_repair")
        self.approve(path, version_id, status=409)
        recovered = self.call("POST", path + "/draw", 200, body={})
        self.assertEqual(recovered["status"], "pending_approval")
        next_version = self.pending(path)["draw_version_id"]
        self.assertNotEqual(next_version, version_id)
        self.approve(path, next_version)
        self.assertEqual(self.call("GET", path, 200)["status"], "drawn")
        for name in ("Alice", "Bob", "Cara"):
            self.call("GET", path + "/assignment", 200, name)
        with connect_database(self.database) as connection:
            self.assertEqual(
                [row[0] for row in connection.execute(
                    "SELECT status FROM draw_versions WHERE group_id = ? ORDER BY version_number",
                    (group["id"],),
                )],
                ["superseded", "rejected", "active"],
            )

    def test_stale_and_duplicate_approval_are_rejected(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        removed = self.call("POST", path + "/dropout", 200, "Dan", {})
        version_id = removed["draw_version_id"]
        with connect_database(self.database, write=True) as connection:
            connection.execute(
                'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?', (group["id"],)
            )
        self.approve(path, version_id, status=409)
        self.assertEqual(self.call("GET", path, 200)["status"], "needs_repair")
        self.assertEqual(self.call("GET", path + "/assignment", 409)["detail"],
                         "Assignments are unavailable until the draw is repaired.")
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute("SELECT status FROM draw_versions WHERE id = ?", (version_id,)).fetchone()[0],
                "superseded",
            )

    def test_impossible_automatic_repair_keeps_assignments_unavailable(self):
        path, group, ids = self.create_group()
        self.call("PUT", path + "/restrictions", 200, body={"pairs": [[ids["Alice"], ids["Bob"]]]})
        self.draw(path, ids, {"Alice": "Cara", "Cara": "Bob", "Bob": "Dan", "Dan": "Alice"})
        result = self.call("POST", path + "/dropout", 200, "Dan", {})
        self.assertEqual(result["status"], "needs_repair")
        self.assertIsNone(result["draw_version_id"])
        self.assertEqual(result["repair_method"], None)
        self.call("GET", path + "/assignment", 409, "Alice")
        self.call("GET", path + "/draws/pending", 404)
        with connect_database(self.database) as connection:
            self.assertEqual(
                tuple(connection.execute(
                    'SELECT current_draw_version_id, pending_draw_version_id, draw_completed, needs_repair '
                    'FROM "groups" WHERE id = ?',
                    (group["id"],),
                ).fetchone()),
                (None, None, 0, 1),
            )

    def test_gift_progress_is_private_and_tracks_only_current_giver(self):
        path, group, ids = self.create_group()
        mapping = {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"}
        self.draw(path, ids, mapping)
        initial = self.call("GET", path + "/assignment/progress", 200, "Alice")
        self.assertEqual(initial["status"], "planning")
        version_id = initial["draw_version_id"]
        for status in ("purchased", "wrapped", "ready_to_give", "planning"):
            saved = self.call(
                "PUT", path + "/assignment/progress", 200, "Alice",
                {"draw_version_id": version_id, "status": status},
            )
            self.assertEqual(saved, {"draw_version_id": version_id, "status": status})
        self.call(
            "PUT", path + "/assignment/progress", 422, "Alice",
            {"draw_version_id": version_id, "status": "Ready to Give"},
        )
        self.call("GET", path + "/assignment/progress", 404, "Eve")
        self.call(
            "PUT", path + "/assignment/progress", 409, "Bob",
            {"draw_version_id": version_id + 100, "status": "wrapped"},
        )
        bob_progress = self.call("GET", path + "/assignment/progress", 200, "Bob")
        self.assertEqual(set(bob_progress), {"draw_version_id", "status"})
        self.assertEqual(bob_progress["status"], "planning")
        self.call(
            "PUT", path + "/assignment/progress", 200, "Alice",
            {"draw_version_id": version_id, "status": "wrapped"},
        )
        self.call(
            "PUT", path + "/assignment/progress", 200, "Bob",
            {"draw_version_id": version_id, "status": "purchased"},
        )
        departure = self.call("POST", path + "/dropout", 200, "Dan", {})
        self.assertEqual(departure["status"], "pending_approval")
        self.call("GET", path + "/assignment/progress", 409, "Alice")
        new_version = self.pending(path)["draw_version_id"]
        self.approve(path, new_version)
        self.assertEqual(
            self.call("GET", path + "/assignment/progress", 200, "Alice")["status"], "wrapped"
        )
        self.assertEqual(
            self.call("GET", path + "/assignment/progress", 200, "Bob")["status"], "purchased"
        )
        self.assertEqual(
            self.call("GET", path + "/assignment/progress", 200, "Cara")["status"], "planning"
        )
        self.call("GET", path + "/assignment/progress", 404, "Dan")
        with connect_database(self.database) as connection:
            event_types = {
                row[0] for row in connection.execute(
                    "SELECT type FROM exchange_activity WHERE group_id = ?", (group["id"],)
                )
            }
            self.assertTrue({"draw_completed", "draw_invalidated", "draw_repair_attempted",
                             "draw_pending_approval", "draw_approved"} <= event_types)
            progress_rows = connection.execute(
                "SELECT status FROM gift_progress WHERE group_id = ? ORDER BY draw_version_id, giver_id",
                (group["id"],),
            ).fetchall()
            self.assertNotIn("gift_progress", str(event_types))
            self.assertNotIn("wrapped", str(event_types))
            self.assertTrue(progress_rows)
        archived = self.call("POST", path + "/disband", 200)
        self.assertEqual(archived["status"], "disbanded")
        history = self.call("GET", path + "/history", 200, "Alice")
        self.assertNotIn("recipient_id", str(history))
        self.assertNotIn("wrapped", str(history))

    def test_group_summary_version_id_tracks_only_the_current_draw_state(self):
        path, group, ids = self.create_group()
        self.assertIsNone(self.call("GET", path, 200)["active_draw_version_id"])
        self.assertIsNone(self.call("GET", "/groups", 200)[0]["active_draw_version_id"])

        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        drawn = self.call("GET", path, 200)
        version_id = drawn["active_draw_version_id"]
        self.assertIsInstance(version_id, int)
        self.assertEqual(self.call("GET", "/groups", 200)[0]["active_draw_version_id"], version_id)
        self.assertNotIn("assignments", drawn)

        departure = self.call("POST", path + "/dropout", 200, "Dan", {})
        self.assertEqual(departure["status"], "pending_approval")
        self.assertIsNone(self.call("GET", path, 200)["active_draw_version_id"])
        self.call("POST", path + f"/draws/{departure['draw_version_id']}/reject", 200)
        self.assertEqual(self.call("GET", path, 200)["status"], "needs_repair")
        self.assertIsNone(self.call("GET", path, 200)["active_draw_version_id"])

        archived = self.call("POST", path + "/disband", 200)
        self.assertEqual(archived["status"], "disbanded")
        self.assertIsNone(archived["active_draw_version_id"])
        self.assertIsNone(self.call("GET", path + "/history", 200)["active_draw_version_id"])
        self.assertIsNone(self.call("GET", "/groups/archived", 200)[0]["active_draw_version_id"])

    def test_organiser_gift_progress_summary_is_aggregate_only(self):
        path, group, ids = self.create_group()
        response = self.client.get(
            path + "/gift-progress/summary", headers=self.headers["Alice"]
        )
        self.assertEqual(response.status_code, 409, response.text)

        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        version_id = self.call("GET", path, 200)["active_draw_version_id"]
        for giver, status in (
            ("Alice", "purchased"),
            ("Bob", "wrapped"),
            ("Cara", "ready_to_give"),
        ):
            self.call(
                "PUT", path + "/assignment/progress", 200, giver,
                {"draw_version_id": version_id, "status": status},
            )

        summary = self.call("GET", path + "/gift-progress/summary", 200)
        self.assertEqual(
            summary,
            {
                "draw_version_id": version_id,
                "total_assignments": 4,
                "planning": 1,
                "purchased": 1,
                "wrapped": 1,
                "ready_to_give": 1,
            },
        )
        self.assertFalse({"assignments", "givers", "recipients", "records"} & summary.keys())
        self.call("GET", path + "/gift-progress/summary", 403, "Bob")
        self.call("GET", path + "/gift-progress/summary", 404, "Eve")

    def test_draw_activity_events_reference_the_relevant_versions(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        first_version_id = self.call("GET", path, 200)["active_draw_version_id"]
        with connect_database(self.database) as connection:
            completed = connection.execute(
                "SELECT draw_version_id FROM exchange_activity "
                "WHERE group_id = ? AND type = 'draw_completed'",
                (group["id"],),
            ).fetchone()
            non_draw = connection.execute(
                "SELECT draw_version_id FROM exchange_activity "
                "WHERE group_id = ? AND type = 'exchange_created'",
                (group["id"],),
            ).fetchone()
        self.assertEqual(completed["draw_version_id"], first_version_id)
        self.assertIsNone(non_draw["draw_version_id"])

        second = {
            str(ids["Alice"]): str(ids["Cara"]),
            str(ids["Bob"]): str(ids["Dan"]),
            str(ids["Cara"]): str(ids["Alice"]),
            str(ids["Dan"]): str(ids["Bob"]),
        }
        with patch("backend.exchanges.draw_assignments", return_value=second):
            self.call(
                "POST", path + "/redraw", 200, body={
                    "confirmed": True,
                    "reason": "A fresh assignment is needed.",
                    "expected_draw_version_id": first_version_id,
                },
            )
        second_version_id = self.call("GET", path, 200)["active_draw_version_id"]
        departure = self.call("POST", path + "/dropout", 200, "Dan", {})
        candidate_id = departure["draw_version_id"]
        with connect_database(self.database) as connection:
            events = {
                row["type"]: row["draw_version_id"]
                for row in connection.execute(
                    "SELECT type, draw_version_id FROM exchange_activity "
                    "WHERE group_id = ? AND type IN "
                    "('draw_redrawn','draw_invalidated','draw_repair_attempted','draw_pending_approval')",
                    (group["id"],),
                )
            }
        self.assertEqual(events["draw_redrawn"], second_version_id)
        self.assertEqual(events["draw_invalidated"], second_version_id)
        self.assertEqual(events["draw_repair_attempted"], second_version_id)
        self.assertEqual(events["draw_pending_approval"], candidate_id)
        self.call("POST", path + f"/draws/{candidate_id}/reject", 200)
        self.call("POST", path + "/draw", 200, body={})
        approved_candidate_id = self.pending(path)["draw_version_id"]
        self.approve(path, approved_candidate_id)
        with connect_database(self.database) as connection:
            decisions = {
                row["type"]: row["draw_version_id"]
                for row in connection.execute(
                    "SELECT type, draw_version_id FROM exchange_activity "
                    "WHERE group_id = ? AND type IN ('draw_rejected','draw_approved')",
                    (group["id"],),
                )
            }
        self.assertEqual(decisions["draw_rejected"], candidate_id)
        self.assertEqual(decisions["draw_approved"], approved_candidate_id)
        activity = self.call("GET", path + "/activity", 200)
        self.assertTrue(all("draw_version_id" in item for item in activity))
        self.assertTrue(all("assignments" not in item for item in activity))

    def test_ownership_change_during_pending_approval_uses_current_organiser(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        removed = self.call("POST", path + "/dropout", 200, "Dan", {})
        version_id = removed["draw_version_id"]
        transfer = self.call(
            "POST", path + "/ownership", 200, body={"organiser_participant_id": ids["Bob"]}
        )
        self.assertEqual(transfer["organiser_id"], self.users["Bob"])
        self.approve(path, version_id, user="Alice", status=403)
        self.approve(path, version_id, user="Bob")
        self.assertEqual(self.call("GET", path, 200, "Bob")["status"], "drawn")

    def test_concurrent_ownership_transfer_and_approval_respect_current_organiser(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        version_id = self.call("POST", path + "/dropout", 200, "Dan", {})["draw_version_id"]
        self.call("POST", path + "/restrictions/finalise", 200)
        barrier = Barrier(2, timeout=5)

        def approve_as_alice():
            barrier.wait()
            return self.client.post(
                path + f"/draws/{version_id}/approve", headers=self.headers["Alice"], json={}
            ).status_code

        def transfer_to_bob():
            barrier.wait()
            return self.client.post(
                path + "/ownership",
                headers=self.headers["Alice"],
                json={"organiser_participant_id": ids["Bob"]},
            ).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            approval_future = executor.submit(approve_as_alice)
            transfer_future = executor.submit(transfer_to_bob)
            approval_status = approval_future.result()
            transfer_status = transfer_future.result()

        self.assertEqual(transfer_status, 200)
        if approval_status == 200:
            self.assertEqual(self.call("GET", path, 200, "Bob")["status"], "drawn")
        else:
            self.assertEqual(approval_status, 403)
            self.assertEqual(self.call("GET", path, 200, "Bob")["status"], "pending_approval")
            self.approve(path, version_id, user="Bob")
            self.assertEqual(self.call("GET", path, 200, "Bob")["status"], "drawn")

    def test_concurrent_approval_and_dropout_never_publish_stale_mapping(self):
        path, group, ids = self.create_group()
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"})
        version_id = self.call("POST", path + "/dropout", 200, "Dan", {})["draw_version_id"]
        self.call("POST", path + "/restrictions/finalise", 200)
        barrier = Barrier(2, timeout=5)

        def approve():
            barrier.wait()
            return self.client.post(
                path + f"/draws/{version_id}/approve", headers=self.headers["Alice"], json={}
            ).status_code

        def withdraw():
            barrier.wait()
            return self.client.post(path + "/dropout", headers=self.headers["Bob"], json={}).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            results = [executor.submit(approve), executor.submit(withdraw)]
            outcomes = [future.result() for future in results]
        self.assertEqual(outcomes[1], 200)
        self.assertIn(outcomes[0], {200, 409})
        detail = self.call("GET", path, 200)
        self.assertIn(detail["status"], {"pending_approval", "needs_repair"})
        self.call("GET", path + "/assignment", 409, "Alice")
        with connect_database(self.database) as connection:
            active = connection.execute(
                "SELECT COUNT(*) FROM draw_versions WHERE group_id = ? AND status = 'active'",
                (group["id"],),
            ).fetchone()[0]
            self.assertEqual(active, 0)

    def test_general_redraw_activates_alternative_and_preserves_pair_progress(self):
        path, group, ids = self.create_group()
        original = {"Alice": "Bob", "Bob": "Cara", "Cara": "Dan", "Dan": "Alice"}
        self.draw(path, ids, original)
        progress = self.call("GET", path + "/assignment/progress", 200, "Alice")
        self.call(
            "PUT",
            path + "/assignment/progress",
            200,
            "Alice",
            {"draw_version_id": progress["draw_version_id"], "status": "purchased"},
        )
        self.call(
            "PUT",
            path + "/assignment/progress",
            200,
            "Bob",
            {"draw_version_id": progress["draw_version_id"], "status": "wrapped"},
        )
        with connect_database(self.database) as connection:
            old_version_id = connection.execute(
                'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group["id"],)
            ).fetchone()[0]
        redraw_body = {
            "confirmed": True,
            "reason": "A participant requested a fresh draw.",
            "expected_draw_version_id": old_version_id,
        }
        self.call("POST", path + "/redraw", 403, "Bob", redraw_body)
        self.call(
            "POST",
            path + "/redraw",
            422,
            body={**redraw_body, "confirmed": False},
        )
        self.call(
            "POST",
            path + "/redraw",
            422,
            body={**redraw_body, "reason": "  "},
        )
        alternate = {
            str(ids["Alice"]): str(ids["Bob"]),
            str(ids["Bob"]): str(ids["Dan"]),
            str(ids["Dan"]): str(ids["Cara"]),
            str(ids["Cara"]): str(ids["Alice"]),
        }
        with patch("backend.exchanges.draw_assignments", return_value=alternate) as matcher:
            result = self.call(
                "POST",
                path + "/redraw",
                200,
                body=redraw_body,
            )
        self.assertEqual(result, {"group_id": group["id"], "status": "drawn"})
        self.assertEqual(matcher.call_args.kwargs["max_preserved"], len(ids) - 1)
        self.assertNotIn("reason", result)
        with connect_database(self.database) as connection:
            versions = connection.execute(
                "SELECT id, status, redraw_reason FROM draw_versions WHERE group_id = ? ORDER BY version_number",
                (group["id"],),
            ).fetchall()
            self.assertEqual([row["status"] for row in versions], ["superseded", "active"])
            self.assertEqual(versions[1]["redraw_reason"], "A participant requested a fresh draw.")
            new_version_id = versions[1]["id"]
        self.assertNotEqual(new_version_id, old_version_id)
        self.assertEqual(
            self.call("GET", path + "/assignment/progress", 200, "Alice")["status"],
            "purchased",
        )
        self.assertEqual(
            self.call("GET", path + "/assignment/progress", 200, "Bob")["status"],
            "planning",
        )
        self.call(
            "POST",
            path + "/redraw",
            409,
            body={
                "confirmed": True,
                "reason": "A stale request.",
                "expected_draw_version_id": old_version_id,
            },
        )

    def test_general_redraw_with_no_alternative_preserves_approved_draw(self):
        path, group, ids = self.create_group(members=("Bob",))
        self.draw(path, ids, {"Alice": "Bob", "Bob": "Alice"})
        with connect_database(self.database) as connection:
            old_version_id = connection.execute(
                'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group["id"],)
            ).fetchone()[0]
        self.call(
            "POST",
            path + "/redraw",
            409,
            body={
                "confirmed": True,
                "reason": "Try another draw.",
                "expected_draw_version_id": old_version_id,
            },
        )
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT status FROM draw_versions WHERE id = ?", (old_version_id,)
                ).fetchone()[0],
                "active",
            )
            self.assertEqual(
                connection.execute(
                    'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group["id"],)
                ).fetchone()[0],
                old_version_id,
            )
        self.call("GET", path + "/assignment", 200, "Alice")

    def test_redraw_request_visibility_cancellation_and_resolution(self):
        path, group, ids = self.create_group()
        self.draw(path, ids)
        self.call("GET", path + "/draws/pending", 404)
        with connect_database(self.database) as connection:
            active_version_id = connection.execute(
                'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group["id"],)
            ).fetchone()[0]
        created = self.call("POST", path + "/redraw-requests", 201, "Bob", {})
        self.assertEqual(created["status"], "pending")
        self.call("POST", path + "/redraw-requests", 409, "Bob", {})
        own = self.call("GET", path + "/redraw-requests/mine", 200, "Bob")
        self.assertEqual([item["id"] for item in own["requests"]], [created["id"]])
        self.assertEqual(
            self.call("GET", path + "/redraw-requests/mine", 200, "Cara")["requests"],
            [],
        )
        self.call("GET", path + "/redraw-requests", 403, "Bob")
        organiser_view = self.call("GET", path + "/redraw-requests", 200)
        self.assertEqual(organiser_view["requests"][0]["requester_name"], "Bob")
        feed = self.call("GET", path + "/activity", 200, "Cara")
        request_event = next(event for event in feed if event["type"] == "redraw_request_created")
        self.assertIsNone(request_event["actor_id"])
        self.assertEqual(request_event["actor_name"], "A participant")
        self.call("DELETE", path + f"/redraw-requests/{created['id']}", 404, "Cara")
        self.call("DELETE", path + f"/redraw-requests/{created['id']}", 204, "Bob")
        self.assertEqual(
            self.call("GET", path + "/redraw-requests/mine", 200, "Bob")["requests"],
            [],
        )
        second = self.call("POST", path + "/redraw-requests", 201, "Bob", {})
        self.call(
            "PATCH",
            path + f"/redraw-requests/{second['id']}",
            403,
            "Bob",
            {"decision": "approve"},
        )
        self.call(
            "PATCH",
            path + f"/redraw-requests/{second['id']}",
            200,
            body={"decision": "approve"},
        )
        self.call(
            "PATCH",
            path + f"/redraw-requests/{second['id']}",
            409,
            body={"decision": "reject"},
        )
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute(
                    'SELECT current_draw_version_id FROM "groups" WHERE id = ?', (group["id"],)
                ).fetchone()[0],
                active_version_id,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM notifications WHERE group_id = ? AND type = 'redraw_request_received'",
                    (group["id"],),
                ).fetchone()[0],
                2,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = 'redraw_request_approved'",
                    (self.users["Bob"],),
                ).fetchone()[0],
                1,
            )
        rejected = self.call("POST", path + "/redraw-requests", 201, "Cara", {})
        self.call(
            "PATCH",
            path + f"/redraw-requests/{rejected['id']}",
            200,
            body={"decision": "reject"},
        )
        with connect_database(self.database) as connection:
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM notifications WHERE group_id = ? AND type = 'redraw_request_received'",
                    (group["id"],),
                ).fetchone()[0],
                3,
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM notifications WHERE user_id = ? AND type = 'redraw_request_rejected'",
                    (self.users["Cara"],),
                ).fetchone()[0],
                1,
            )
        self.call("POST", path + "/disband", 200)
        history = self.call("GET", path + "/history", 200, "Cara")
        archived_request = next(
            event for event in history["activity"] if event["type"] == "redraw_request_created"
        )
        self.assertIsNone(archived_request["actor_id"])
        self.assertEqual(archived_request["actor_name"], "A participant")

    def test_departure_cancels_requesters_pending_redraw_request(self):
        path, group, ids = self.create_group()
        self.draw(path, ids)
        created = self.call("POST", path + "/redraw-requests", 201, "Bob", {})
        self.call("POST", path + "/dropout", 200, body={"participant_id": ids["Bob"]})
        self.call("GET", path + "/redraw-requests/mine", 404, "Bob")
        with connect_database(self.database) as connection:
            row = connection.execute(
                "SELECT status, decided_at FROM redraw_requests WHERE id = ?", (created["id"],)
            ).fetchone()
            self.assertEqual(row["status"], "cancelled")
            self.assertIsNotNone(row["decided_at"])


class DrawVersionMigrationTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.path = folder / "version8.sqlite3"
        self.empty_migration = folder / "empty.sql"
        self.empty_migration.touch()
        with patch("backend.database.DRAW_VERSIONS_MIGRATION", self.empty_migration), \
             patch("backend.database.NOTIFICATIONS_MIGRATION", self.empty_migration), \
             patch("backend.database.RESTRICTION_REQUESTS_MIGRATION", self.empty_migration), \
             patch("backend.database.RESTRICTION_FINALISATION_MIGRATION", self.empty_migration), \
             patch("backend.database.GENERAL_REDRAW_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEDULED_REMINDERS_MIGRATION", self.empty_migration), \
             patch("backend.database.DRAW_VERSION_ACTIVITY_MIGRATION", self.empty_migration), \
             patch("backend.database.EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION", self.empty_migration), \
             patch("backend.database.SCHEMA_VERSION", 8):
            initialize_database(self.path)

    def seed_v8_rows(self):
        with connect_database(self.path) as connection:
            connection.executescript("""
                INSERT INTO users (id,name,email,password_hash) VALUES
                    ('a','Alice','alice@example.com','hash'),
                    ('b','Bob','bob@example.com','hash'),
                    ('c','Cara','cara@example.com','hash'),
                    ('d','Dan','dan@example.com','hash');
                INSERT INTO "groups" (id,name,owner_id,invitation_code) VALUES
                    (1,'Valid drawn','a','AAAAAAAAAAAAAAAA'),
                    (2,'Partial drawn','c','BBBBBBBBBBBBBBBB');
                INSERT INTO participants (id,group_id,user_id) VALUES
                    (1,1,'a'),(2,1,'b'),(3,1,'c'),(4,2,'c'),(5,2,'d');
                INSERT INTO wishlists (participant_id,details) VALUES (1,'Keep this note');
                INSERT INTO restrictions (id,group_id,first_participant_id,second_participant_id)
                    VALUES (1,2,4,5);
                INSERT INTO personal_restrictions (group_id,giver_id,recipient_id) VALUES (2,4,5);
                INSERT INTO assignments (group_id,giver_id,recipient_id) VALUES
                    (1,1,2),(1,2,3),(1,3,1),(2,4,5);
                INSERT INTO auth_sessions (id,user_id,expires_at) VALUES ('session-a','a',4102444800);
                INSERT INTO exchange_activity
                    (id,group_id,type,actor_id,actor_name,created_at)
                    VALUES (101,1,'exchange_created','a','Alice',123456);
                PRAGMA user_version = 8;
            """)

    def test_v8_migration_backfills_only_valid_assignments_and_preserves_data(self):
        self.seed_v8_rows()
        initialize_database(self.path)
        initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 16)
            self.assertEqual(connection.execute("PRAGMA integrity_check").fetchone()[0], "ok")
            self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
            active = connection.execute(
                """
                SELECT id, status, participant_count FROM draw_versions
                WHERE group_id = 1
                """
            ).fetchone()
            self.assertEqual(tuple(active), (1, "active", 3))
            self.assertEqual(
                tuple(connection.execute(
                    'SELECT current_draw_version_id, draw_completed, needs_repair FROM "groups" WHERE id=1'
                ).fetchone()),
                (1, 1, 0),
            )
            finalised = connection.execute(
                'SELECT restrictions_finalised_at, restrictions_finalised_revision, draw_revision '
                'FROM "groups" WHERE id = 1'
            ).fetchone()
            self.assertIsNotNone(finalised["restrictions_finalised_at"])
            self.assertEqual(finalised["restrictions_finalised_revision"], finalised["draw_revision"])
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM draw_version_assignments WHERE group_id=1 AND draw_version_id=1"
                ).fetchone()[0],
                3,
            )
            self.assertEqual(
                tuple(connection.execute(
                    'SELECT current_draw_version_id, draw_completed, needs_repair FROM "groups" WHERE id=2'
                ).fetchone()),
                (None, 0, 1),
            )
            self.assertIsNone(connection.execute(
                'SELECT restrictions_finalised_at FROM "groups" WHERE id = 2'
            ).fetchone()[0])
            self.assertIsNone(
                connection.execute("SELECT id FROM draw_versions WHERE group_id=2").fetchone()
            )
            self.assertEqual(connection.execute("SELECT details FROM wishlists").fetchone()[0], "Keep this note")
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM assignments").fetchone()[0], 4)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM restrictions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM personal_restrictions").fetchone()[0], 1)
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM auth_sessions").fetchone()[0], 1)
            self.assertEqual(
                tuple(connection.execute("SELECT id,type,created_at FROM exchange_activity").fetchone()),
                (101, "exchange_created", 123456),
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM gift_progress WHERE group_id=1 AND status='planning'"
                ).fetchone()[0],
                3,
            )

    def test_failed_v9_migration_rolls_back_completely(self):
        with connect_database(self.path, write=True) as connection:
            connection.execute("PRAGMA user_version = 8")
        self.empty_migration.write_text(
            "ALTER TABLE participants ADD COLUMN migration_probe TEXT;\n"
            "SELECT * FROM table_that_does_not_exist;\n",
            encoding="utf-8",
        )
        with patch("backend.database.DRAW_VERSIONS_MIGRATION", self.empty_migration), \
            patch("backend.database.EXCHANGE_DISBANDED_NOTIFICATIONS_MIGRATION", self.empty_migration):
            with self.assertRaises(sqlite3.OperationalError):
                initialize_database(self.path)
        with connect_database(self.path) as connection:
            self.assertEqual(connection.execute("PRAGMA user_version").fetchone()[0], 8)
            self.assertNotIn(
                "migration_probe",
                {row["name"] for row in connection.execute('PRAGMA table_info("participants")')},
            )
            self.assertEqual(
                connection.execute(
                    "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name='draw_versions'"
                ).fetchone()[0],
                0,
            )
