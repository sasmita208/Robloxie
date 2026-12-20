import sqlite3
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from io import BytesIO
from pathlib import Path
from secrets import token_hex
from threading import Barrier
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image

from backend.database import connect_database
from backend.main import create_app


class ExchangeManagementTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database = folder / "test.sqlite3"
        key = folder / "jwt.key"
        key.write_text(token_hex(32), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database, key)))
        self.headers, self.users = {}, {}
        for name in ("owner", "member", "guest", "other"):
            credentials = {"email": f"{name}@example.com", "password": token_hex(16)}
            registered = self.client.post("/signup", json={**credentials, "name": name})
            self.assertEqual(registered.status_code, 201)
            self.users[name] = registered.json()["id"]
            login = self.client.post("/login", json=credentials)
            self.assertEqual(login.status_code, 200)
            self.headers[name] = {"Authorization": f"Bearer {login.json()['access_token']}"}

    def request(self, method, path, user="owner", body=None):
        self.finalise_before_draw(method, path, user)
        options = {"json": body} if body is not None else {}
        return self.client.request(method, path, headers=self.headers.get(user), **options)

    def finalise_before_draw(self, method, path, user):
        if method != "POST" or not (path.endswith("/draw") or path.endswith("/approve")):
            return
        group_path = path.split("/draws/")[0] if path.endswith("/approve") else path[:-5]
        headers = self.headers.get(user)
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
    def group(self, **data):
        response = self.request("POST", "/groups", body={
            "name": "December gifts", "budget": "20.00", "exchange_date": "2031-12-20", **data,
        })
        self.assertEqual(response.status_code, 201, response.text)
        result = response.json()
        return f"/groups/{result['id']}", result

    def join(self, code, user="member"):
        return self.request("POST", "/groups/join", user, {"invitation_code": code})

    def test_exchange_create_and_partial_edit_preserve_other_fields(self):
        path, group = self.group(description="  Office party ", currency="USD", time_zone="Asia/Kolkata",
                                 wishlist_deadline="2031-12-15", restrictions_deadline="2031-12-17",
                                 draw_deadline="2031-12-18")
        self.assertEqual(group["description"], "Office party")
        self.assertEqual(group["organiser_id"], self.users["owner"])
        self.assertIsInstance(group["participant_id"], int)
        self.assertEqual(group["participant_count"], 1)
        self.assertEqual(self.join(group["invitation_code"]).status_code, 201)
        self.assertEqual(self.request("PATCH", path, "member", {"budget": "25"}).status_code, 403)
        self.assertEqual(self.request("PATCH", path, "guest", {"budget": "25"}).status_code, 404)
        updated = self.request("PATCH", path, body={
            "name": "Winter gifts", "description": None, "budget": "32.20", "currency": "GBP",
            "exchange_date": "2031-12-19", "wishlist_deadline": None,
        })
        self.assertEqual(updated.status_code, 200)
        self.assertEqual(updated.json(), {
            **group, "name": "Winter gifts", "description": None, "budget": "32.20", "currency": "GBP",
            "exchange_date": "2031-12-19", "wishlist_deadline": None, "participant_count": 2,
        })
        self.assertEqual(self.request("GET", "/groups", "member").json()[0]["name"], "Winter gifts")

    def test_invalid_updates_and_duplicate_names_rollback(self):
        path, original = self.group(wishlist_deadline="2031-12-16", draw_deadline="2031-12-18")
        self.group(name="Taken")
        for invalid in (
            {}, {"name": None}, {"currency": None}, {"currency": "ABC"}, {"budget": True},
            {"budget": "0.001"}, {"exchange_date": "2031-02-29"}, {"time_zone": "Bad/Zone"},
            {"wishlist_deadline": "2031-12-19"}, {"draw_deadline": "2031-12-15"},
            {"exchange_date": "2031-12-17"}, {"restrictions_deadline": "2031-12-19T00:00:00Z"},
            {"description": "x" * 241}, {"owner_id": self.users["member"]},
        ):
            with self.subTest(invalid=invalid):
                self.assertEqual(self.request("PATCH", path, body=invalid).status_code, 422)
        self.assertEqual(self.request("PATCH", path, body={"name": "Taken"}).status_code, 409)
        detail = self.request("GET", path).json()
        del detail["participants"]
        self.assertEqual(detail, original)
        rejected = self.request("POST", "/groups", body={
            "name": "Bad date", "exchange_date": "2031-12-18", "budget": "10",
            "draw_deadline": "2031-12-19",
        })
        self.assertEqual(rejected.status_code, 422)

    def test_deadlines_close_at_next_midnight_in_exchange_time_zone(self):
        path, group = self.group(time_zone="Asia/Kolkata", wishlist_deadline="2031-12-18",
                                 restrictions_deadline="2031-12-18", draw_deadline="2031-12-18")
        self.assertEqual(self.join(group["invitation_code"]).status_code, 201)
        with patch("backend.exchange_settings.utc_now", return_value=datetime(
            2031, 12, 18, 18, 29, 59, tzinfo=timezone.utc
        )):
            self.assertEqual(self.request("PUT", path + "/wishlist", "member", {"details": "A book"}).status_code, 200)
            self.assertEqual(self.request("PUT", path + "/restrictions", body={"pairs": []}).status_code, 200)
        with patch("backend.exchange_settings.utc_now", return_value=datetime(
            2031, 12, 18, 18, 30, tzinfo=timezone.utc
        )):
            self.assertEqual(self.request("PUT", path + "/wishlist", "member", {"details": "A mug"}).status_code, 409)
            self.assertEqual(self.request("PUT", path + "/restrictions", body={"pairs": []}).status_code, 409)
            self.assertEqual(self.request("POST", path + "/draw", body={}).status_code, 409)
            self.assertEqual(self.request("GET", path + "/wishlist", "member").json(), {"details": "A book"})

    def test_ownership_transfer_keeps_draw_and_restrictions_and_previous_owner_can_leave(self):
        path, group = self.group()
        code = group["invitation_code"]
        successor = self.join(code).json()["participant_id"]
        guest = self.join(code, "guest").json()["participant_id"]
        self.join(code, "other")
        pair = {"pairs": [[group["participant_id"], guest]]}
        self.assertEqual(self.request("PUT", path + "/restrictions", body=pair).status_code, 200)
        self.assertEqual(self.request("POST", path + "/draw", body={}).status_code, 200)
        before = {user: self.request("GET", path + "/assignment", user).json() for user in self.users}
        payload = {"organiser_participant_id": successor}
        self.assertEqual(self.request("POST", path + "/ownership", "member", payload).status_code, 403)
        transferred = self.request("POST", path + "/ownership", body=payload)
        self.assertEqual(transferred.status_code, 200)
        self.assertEqual(transferred.json()["organiser_id"], self.users["member"])
        self.assertFalse(transferred.json()["is_organiser"])
        self.assertIsNone(transferred.json()["invitation_code"])
        self.assertEqual(transferred.json()["participant_count"], 4)
        self.assertEqual(self.request("GET", path + "/restrictions").status_code, 403)
        self.assertEqual(self.request("GET", path + "/restrictions", "member").json(), pair)
        self.assertEqual(
            {user: self.request("GET", path + "/assignment", user).json() for user in self.users}, before
        )
        self.assertEqual(self.request("POST", path + "/dropout", body={}).status_code, 200)
        self.assertEqual(self.request("GET", path).status_code, 404)
        self.assertTrue(self.request("GET", path, "member").json()["is_organiser"])

    def test_transfer_rejects_self_departed_nonmember_and_name_conflict(self):
        path, group = self.group()
        member = self.join(group["invitation_code"]).json()["participant_id"]
        guest = self.join(group["invitation_code"], "guest").json()["participant_id"]
        self.request("POST", path + "/dropout", "guest", {})
        for pid, code in ((group["participant_id"], 422), (guest, 404), (999, 404), ("2", 422)):
            self.assertEqual(
                self.request("POST", path + "/ownership", body={"organiser_participant_id": pid}).status_code,
                code,
            )
        duplicate = self.request("POST", "/groups", "member", {
            "name": group["name"], "budget": "12", "exchange_date": "2031-12-20",
        })
        self.assertEqual(duplicate.status_code, 201)
        self.assertEqual(
            self.request("POST", path + "/ownership", body={"organiser_participant_id": member}).status_code,
            409,
        )
        self.assertTrue(self.request("GET", path).json()["is_organiser"])

    def test_concurrent_transfers_have_only_one_winner(self):
        path, group = self.group()
        candidates = [self.join(group["invitation_code"], user).json()["participant_id"]
                      for user in ("member", "guest")]
        start = Barrier(2, timeout=5)

        def transfer(candidate):
            start.wait()
            return self.request(
                "POST", path + "/ownership", body={"organiser_participant_id": candidate}
            ).status_code

        with ThreadPoolExecutor(max_workers=2) as executor:
            outcomes = list(executor.map(transfer, candidates))
        self.assertCountEqual(outcomes, [200, 403])
        with connect_database(self.database) as db:
            rows = db.execute("SELECT type FROM exchange_activity WHERE type = 'ownership_transferred'")
            self.assertEqual(len(rows.fetchall()), 1)

    def test_archive_is_metadata_only_and_blocks_private_reads_and_mutations(self):
        path, group = self.group()
        code = group["invitation_code"]
        self.join(code)
        self.join(code, "guest")
        self.request("POST", path + "/dropout", "guest", {})
        self.request("PUT", path + "/wishlist", body={"details": "Private wishlist sentinel"})
        self.request("POST", path + "/draw", body={})
        self.assertEqual(self.request("GET", path + "/assignment").status_code, 200)
        self.assertEqual(self.request("POST", path + "/disband", "member").status_code, 403)
        archived = self.request("POST", path + "/disband")
        self.assertEqual(archived.status_code, 200)
        self.assertEqual(archived.json()["status"], "disbanded")
        self.assertEqual(archived.json()["archived_by"], self.users["owner"])
        for method, suffix, body in (
            ("GET", "", None), ("GET", "/assignment", None), ("GET", "/wishlist", None),
            ("GET", "/restrictions", None), ("GET", "/invitation", None),
            ("POST", "/draw", {}), ("POST", "/dropout", {}),
            ("PUT", "/replacement", {"email": "guest@example.com"}),
            ("PUT", "/invitation", {}), ("PUT", "/wishlist", {"details": "A mug"}),
            ("PUT", "/restrictions", {"pairs": []}),
            ("POST", "/ownership", {"organiser_participant_id": 2}),
            ("PATCH", "", {"name": "Changed"}), ("POST", "/disband", None),
        ):
            with self.subTest(method=method, suffix=suffix):
                self.assertEqual(self.request(method, path + suffix, body=body).status_code, 409)
        self.assertEqual(self.join(code, "other").status_code, 404)
        self.assertEqual(self.request("GET", "/groups").json(), [])
        self.assertEqual(self.request("GET", "/groups/archived", "guest").json(), [archived.json()])
        self.assertEqual(self.request("GET", path + "/history", "other").status_code, 404)
        for member in ("owner", "member", "guest"):
            history = self.request("GET", path + "/history", member)
            self.assertEqual(history.status_code, 200)
            self.assertEqual(set(history.json()), set(archived.json()) | {"activity"})
            self.assertNotIn(code, history.text)
            self.assertNotIn("Private wishlist sentinel", history.text)
            self.assertEqual(
                [event["type"] for event in history.json()["activity"]],
                [
                    "exchange_created",
                    "member_joined",
                    "member_joined",
                    "member_departed",
                    "draw_completed",
                    "exchange_disbanded",
                ],
            )
        with connect_database(self.database) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM assignments").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM participants").fetchone()[0], 3)

    def test_invalid_expired_rotated_and_revoked_codes_are_rejected(self):
        path, group = self.group()
        original = group["invitation_code"]
        invitation = path + "/invitation"
        self.assertRegex(original, r"^[0-9A-F]{16}$")
        self.assertEqual(self.request("GET", invitation).json()["status"], "active")
        self.assertEqual(self.request("GET", invitation, "member").status_code, 404)
        self.assertEqual(self.join("short").status_code, 422)
        self.assertEqual(self.join("0" * 16).status_code, 404)
        now = datetime.now(timezone.utc)
        self.assertEqual(self.request("PUT", invitation, body={"expires_at": now.isoformat()}).status_code, 422)
        with connect_database(self.database) as db:
            db.execute('UPDATE "groups" SET invitation_expires_at = ? WHERE id = ?', (int(now.timestamp()), group["id"]))
        self.assertEqual(self.request("GET", invitation).json()["status"], "expired")
        self.assertIsNone(self.request("GET", path).json()["invitation_code"])
        self.assertEqual(self.join(original).status_code, 404)
        rotated = self.request("PUT", invitation, body={"expires_at": (now + timedelta(days=1)).isoformat()})
        self.assertEqual(rotated.status_code, 200)
        code = rotated.json()["invitation_code"]
        self.assertNotEqual(code, original)
        joined = self.join(f" {code.lower()} ")
        self.assertEqual(joined.status_code, 201)
        self.assertIsNone(joined.json()["invitation_code"])
        self.assertEqual(self.join(code).status_code, 409)
        for method in ("GET", "PUT", "DELETE"):
            self.assertEqual(self.request(method, invitation, "member").status_code, 403)
        revoked = self.request("DELETE", invitation)
        self.assertEqual(revoked.json()["status"], "revoked")
        self.assertIsNone(revoked.json()["invitation_code"])
        self.assertEqual(self.request("DELETE", invitation).json(), revoked.json())
        self.assertEqual(self.join(code, "guest").status_code, 404)
        with patch("backend.database.token_hex", side_effect=[original.lower(), "f" * 16]):
            self.assertEqual(self.request("PUT", invitation).json()["invitation_code"], "F" * 16)
        self.assertEqual(self.join(original, "guest").status_code, 404)
        self.assertEqual(self.join("F" * 16, "guest").status_code, 201)

    def test_replacement_join_still_requires_approval_and_current_invitation(self):
        path, group = self.group()
        code = group["invitation_code"]
        self.join(code)
        self.assertEqual(self.request("POST", path + "/draw", body={}).status_code, 200)
        self.assertEqual(self.join(code, "guest").status_code, 409)
        self.assertEqual(self.request("POST", path + "/dropout", "member", {}).json()["status"], "needs_repair")
        self.assertEqual(self.request(
            "PUT", path + "/replacement", body={"email": "guest@example.com"}
        ).status_code, 200)
        active_code = self.request("PUT", path + "/invitation").json()["invitation_code"]
        self.assertEqual(self.join(code, "guest").status_code, 404)
        self.assertEqual(self.join(active_code, "other").status_code, 409)
        self.assertEqual(self.join(active_code, "guest").status_code, 201)
        self.assertEqual(self.request("POST", path + "/draw", body={}).status_code, 200)

    def test_group_photo_is_available_only_to_active_group_members(self):
        path, group = self.group()
        self.join(group["invitation_code"])
        self.join(group["invitation_code"], "guest")
        memory = BytesIO()
        with Image.new("RGB", (20, 20), "red") as image:
            image.save(memory, format="PNG")
        photo = self.client.put(
            "/me/avatar/photo", headers=self.headers["member"],
            files={"file": ("avatar.png", memory.getvalue(), "image/png")},
        )
        self.assertEqual(photo.status_code, 200)
        roster = self.request("GET", path).json()["participants"]
        profile = next(p for p in roster if p["user_id"] == self.users["member"])
        self.assertEqual(set(profile), {"id", "user_id", "name", "avatar", "avatar_fallback", "avatar_url"})
        url = profile["avatar_url"]
        self.assertEqual(profile["avatar"], "photo")
        self.assertEqual(self.request("GET", url).headers["content-type"], "image/png")
        self.assertEqual(self.request("GET", url, "member").status_code, 200)
        self.assertEqual(self.request("GET", url, None).status_code, 401)
        self.assertEqual(self.request("GET", url, "other").status_code, 404)
        self.assertEqual(self.request("GET", photo.json()["avatar_url"]).status_code, 404)
        self.request("POST", path + "/dropout", "guest", {})
        self.assertEqual(self.request("GET", url, "guest").status_code, 404)
        self.request("POST", path + "/dropout", "member", {})
        self.assertEqual(self.request("GET", url).status_code, 404)
        self.assertEqual(self.request("GET", photo.json()["avatar_url"], "member").status_code, 200)

    def test_activity_failure_rolls_back_mutations(self):
        path, group = self.group()
        joined = self.join(group["invitation_code"]).json()
        with connect_database(self.database) as db:
            db.execute("""
                CREATE TRIGGER fail_activity BEFORE INSERT ON exchange_activity BEGIN
                    SELECT RAISE(ABORT, 'simulated activity failure');
                END
            """)
        for method, endpoint, data in (
            ("POST", "/groups/join", {"invitation_code": group["invitation_code"]}),
            ("POST", path + "/ownership", {"organiser_participant_id": joined["participant_id"]}),
            ("PUT", path + "/invitation", {}),
            ("DELETE", path + "/invitation", None),
            ("POST", path + "/disband", None),
        ):
            with self.subTest(endpoint=endpoint), self.assertRaises(sqlite3.IntegrityError):
                self.request(method, endpoint, "guest" if endpoint == "/groups/join" else "owner", data)
        current = self.request("GET", path).json()
        self.assertEqual(current["invitation_code"], group["invitation_code"])
        self.assertEqual(current["organiser_id"], self.users["owner"])
        self.assertEqual(current["participant_count"], 2)
        with connect_database(self.database) as db:
            self.assertEqual(db.execute("SELECT COUNT(*) FROM retired_invitation_codes").fetchone()[0], 0)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM exchange_activity").fetchone()[0], 2)
