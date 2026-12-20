"""Exercise the application through its API using real signup and login."""

import tempfile
import unittest
from pathlib import Path
from secrets import token_hex

from fastapi.testclient import TestClient

from backend.database import connect_database
from backend.main import create_app


ORIGINAL_ROSTER = ("Sasmita", "Aditi", "Rahul", "Priya")
RECOVERY_ROSTER = ("Sasmita", "Aditi", "Rahul", "Maya")


class BackendWorkflowTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database_path = folder / "workflow.sqlite3"
        key_path = folder / "jwt.key"
        key_path.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database_path, key_path)))
        self.emails = {}
        self.headers = {}
        for name in (*ORIGINAL_ROSTER, "Maya"):
            email = f"{name.lower()}@example.com"
            credentials = {"email": email, "password": token_hex(16)}
            profile = self.call("POST", "/signup", 201, body={"name": name, **credentials}).json()
            self.assertEqual(set(profile), {"id", "email", "name"})
            self.assertEqual(profile["name"], name)
            login = self.call("POST", "/login", 200, body=credentials)
            self.assertEqual(login.json()["expires_in"], 1800)
            self.emails[name] = email
            self.headers[name] = {"Authorization": f"Bearer {login.json()['access_token']}"}

    def call(self, method, path, status, user=None, body=None, *, headers=None):
        self.finalise_before_draw(method, path, user, headers)
        options = {"json": body} if body is not None else {}
        response = self.client.request(
            method, path, headers=headers if headers is not None else self.headers.get(user), **options
        )
        self.assertEqual(response.status_code, status, f"{method} {path}")
        self.assertEqual(response.headers.get("cache-control"), "no-store", f"{method} {path}")
        return response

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

    def make_group(self, name):
        created = self.call("POST", "/groups", 201, "Sasmita", {
            "name": name, "budget": "750.25", "exchange_date": "2026-12-20",
        }).json()
        self.assertTrue(created["is_organiser"])
        path = f"/groups/{created['id']}"
        invitation = {"invitation_code": created["invitation_code"]}
        roster = {"Sasmita": created["participant_id"]}
        for user in ORIGINAL_ROSTER[1:]:
            member = self.call("POST", "/groups/join", 201, user, invitation).json()
            self.assertEqual(member["id"], created["id"])
            self.assertIsNone(member["invitation_code"])
            roster[user] = member["participant_id"]
        self.assert_roster(path, roster, "open")
        return path, invitation, roster

    def assert_roster(self, path, roster, status):
        detail = self.call("GET", path, 200, "Sasmita").json()
        self.assertEqual(detail["status"], status)
        self.assertEqual(detail["draw_completed"], status == "drawn")
        self.assertCountEqual([{"id": p["id"], "name": p["name"]} for p in detail["participants"]], [
            {"id": participant_id, "name": name} for name, participant_id in roster.items()
        ])
        return detail

    def assert_draw(self, path, roster, forbidden=(), wishlists=None):
        matches = {}
        for name, giver_id in roster.items():
            payload = self.call("GET", path + "/assignment", 200, name).json()
            self.assertEqual(set(payload), {"recipient", "budget", "exchange_date"})
            self.assertEqual(payload["budget"], "750.25")
            self.assertEqual(payload["exchange_date"], "2026-12-20")
            recipient = payload["recipient"]
            self.assertEqual(set(recipient), {"id", "name", "wishlist"})
            self.assertEqual(roster.get(recipient["name"]), recipient["id"])
            if wishlists is not None:
                self.assertEqual(recipient["wishlist"], wishlists.get(recipient["name"]))
            self.assertNotEqual(giver_id, recipient["id"])
            self.assertNotIn(frozenset((giver_id, recipient["id"])), forbidden)
            matches[giver_id] = recipient["id"]
        self.assertCountEqual(matches.values(), roster.values())
        return matches

    def approve_pending(self, path, user="Sasmita"):
        pending = self.call("GET", path + "/draws/pending", 200, user).json()
        return self.call(
            "POST", path + f"/draws/{pending['draw_version_id']}/approve", 200, user, {}
        ).json()

    def save_forbidden_pair(self, path, roster):
        rules = {"pairs": [[roster["Sasmita"], roster["Aditi"]]]}
        saved = self.call("PUT", path + "/restrictions", 200, "Sasmita", rules).json()
        self.assertEqual(saved, rules)
        self.assertEqual(self.call("GET", path + "/restrictions", 200, "Sasmita").json(), rules)
        return rules

    def test_replacement_recovery_preserves_forbidden_pair_and_private_assignments(self):
        path, invitation, roster = self.make_group("Replacement recovery")
        rules = self.save_forbidden_pair(path, roster)
        forbidden = {frozenset(rules["pairs"][0])}
        wishlists = {name: f"A gift idea for {name}" for name in ORIGINAL_ROSTER}
        for name, details in wishlists.items():
            self.call("PUT", path + "/wishlist", 200, name, {"details": details})
        self.call("GET", path + "/assignment", 409, "Sasmita")
        draw = self.call("POST", path + "/draw", 200, "Sasmita", {}).json()
        self.assertEqual(set(draw), {"group_id", "status"})
        self.assertEqual(draw["status"], "drawn")
        self.assert_draw(path, roster, forbidden, wishlists)
        self.call("POST", path + "/draw", 409, "Sasmita", {})

        removed = self.call(
            "POST", path + "/dropout", 200, "Sasmita", {"participant_id": roster["Priya"]}
        ).json()
        self.assertEqual(removed["status"], "needs_repair")
        roster.pop("Priya")
        self.assert_roster(path, roster, "needs_repair")
        self.call("GET", path + "/assignment", 404, "Priya")
        self.call("POST", "/groups/join", 409, "Maya", invitation)
        approval = {"email": self.emails["Maya"]}
        self.call("PUT", path + "/replacement", 403, "Aditi", approval)
        self.assertEqual(
            self.call("PUT", path + "/replacement", 200, "Sasmita", approval).json(),
            {"approved": True},
        )
        joined = self.call("POST", "/groups/join", 201, "Maya", invitation).json()
        self.assertEqual(joined["status"], "needs_repair")
        roster["Maya"] = joined["participant_id"]
        self.call("POST", "/groups/join", 409, "Maya", invitation)
        for name in roster:
            self.call("GET", path + "/assignment", 409, name)
        recovered = self.call("POST", path + "/draw", 200, "Sasmita", {}).json()
        self.assertEqual(recovered, {"group_id": int(path.rsplit("/", 1)[1]), "status": "pending_approval"})
        candidate_id = self.call("GET", path + "/draws/pending", 200, "Sasmita").json()[
            "draw_version_id"
        ]
        for name in roster:
            self.call("GET", path + "/assignment", 409, name)
        self.approve_pending(path)
        with connect_database(self.database_path) as connection:
            recovered_event = connection.execute(
                "SELECT draw_version_id FROM exchange_activity "
                "WHERE group_id = ? AND type = 'replacement_recovered'",
                (int(path.rsplit("/", 1)[1]),),
            ).fetchone()
        self.assertEqual(recovered_event["draw_version_id"], candidate_id)
        self.assertEqual(self.call("GET", path + "/restrictions", 200, "Sasmita").json(), rules)
        self.assert_roster(path, roster, "drawn")
        self.assertCountEqual(roster, RECOVERY_ROSTER)
        self.assert_draw(path, roster, forbidden, wishlists)

    def test_automatic_dropout_repair_in_a_separate_group(self):
        path, _, roster = self.make_group("Automatic repair")
        self.call("POST", path + "/draw", 200, "Sasmita", {})
        self.assert_draw(path, roster)
        withdrawn = self.call("POST", path + "/dropout", 200, "Priya", {}).json()
        self.assertEqual(withdrawn["status"], "pending_approval")
        self.assertEqual(withdrawn["repair_method"], "fresh")
        roster.pop("Priya")
        self.assert_roster(path, roster, "pending_approval")
        for name in roster:
            self.call("GET", path + "/assignment", 409, name)
        self.approve_pending(path)
        self.assert_roster(path, roster, "drawn")
        self.assert_draw(path, roster)
        self.call("GET", path + "/assignment", 404, "Priya")

    def test_recovery_by_explicitly_clearing_restrictions(self):
        path, _, roster = self.make_group("Clear restrictions")
        rules = self.save_forbidden_pair(path, roster)
        self.call("POST", path + "/draw", 200, "Sasmita", {})
        self.call("POST", path + "/dropout", 200, "Priya", {})
        roster.pop("Priya")
        self.assert_roster(path, roster, "needs_repair")
        failed = self.call("POST", path + "/draw", 409, "Sasmita", {}).json()
        self.assertIn("No valid draw", failed["detail"])
        self.assertEqual(self.call("GET", path + "/restrictions", 200, "Sasmita").json(), rules)
        self.call("GET", path + "/assignment", 409, "Sasmita")
        self.call("PUT", path + "/replacement", 200, "Sasmita", {"email": self.emails["Maya"]})
        self.call("PUT", path + "/restrictions", 200, "Sasmita", {"pairs": []})
        self.call("POST", path + "/restrictions/finalise", 200, "Sasmita")
        recovered = self.call("POST", path + "/draw", 200, "Sasmita", {}).json()
        self.assertEqual(recovered["status"], "pending_approval")
        self.approve_pending(path)
        self.assertEqual(self.call("GET", path + "/restrictions", 200, "Sasmita").json(), {"pairs": []})
        group = self.assert_roster(path, roster, "drawn")
        self.assert_draw(path, roster)
        with connect_database(self.database_path) as connection:
            pending = connection.execute(
                'SELECT replacement_user_id FROM "groups" WHERE id = ?', (group["id"],)
            ).fetchone()
            self.assertIsNone(pending["replacement_user_id"])

    def test_auth_permissions_and_private_responses(self):
        path, invitation, roster = self.make_group("Privacy and permissions")
        self.call("GET", "/me", 401)
        self.call("GET", path, 401, headers={"Authorization": "Bearer invalid"})
        self.call("POST", "/login", 401, body={"email": self.emails["Aditi"], "password": "incorrect"})
        self.call("GET", path + "/assignment", 404, "Maya")
        self.call("GET", path + "/restrictions", 403, "Aditi")
        self.call("PUT", path + "/restrictions", 403, "Aditi", {"pairs": []})
        self.call("PUT", path + "/replacement", 403, "Aditi", {"email": self.emails["Maya"]})
        self.call("POST", path + "/dropout", 403, "Aditi", {"participant_id": roster["Priya"]})
        self.call("POST", path + "/draw", 403, "Aditi", {})
        self.call("PUT", path + "/wishlist", 200, "Aditi", {"details": "Only Aditi's wishlist"})
        own_wishlist = self.call("GET", path + "/wishlist", 200, "Sasmita").json()
        self.assertEqual(own_wishlist, {"details": None})
        self.call("POST", path + "/draw", 200, "Sasmita", {})
        self.call("POST", "/groups/join", 409, "Maya", invitation)
        own = self.call("GET", path + "/assignment", 200, "Sasmita").json()
        requested = self.call(
            "GET", f"{path}/assignment?giver_id={roster['Aditi']}", 200, "Sasmita"
        ).json()
        self.assertEqual(requested, own)
        self.assert_draw(path, roster)
