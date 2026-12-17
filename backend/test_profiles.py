import sqlite3
import tempfile
import unittest
from io import BytesIO
from pathlib import Path
from secrets import token_bytes

import jwt
from fastapi.testclient import TestClient
from PIL import Image
from PIL.PngImagePlugin import PngInfo

from backend.auth import JWT_ALGORITHM, JWT_ISSUER
from backend.database import connect_database
from backend.main import create_app
from backend.profile_photos import MAX_PHOTO_BYTES, MAX_UPLOAD_BYTES


def example_image(image_format="PNG", size=(32, 20), **options):
    with Image.new("RGB", size, "#ff0000") as image:
        output = BytesIO()
        image.save(output, format=image_format, **options)
        return output.getvalue()


class ProfileTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database_path = folder / "test.sqlite3"
        self.photo_directory = folder / "photos"
        self.key_path = folder / "jwt.key"
        self.key = token_bytes(32)
        self.key_path.write_text(self.key.hex(), encoding="ascii")
        self.client = self.enterContext(TestClient(self.app()))
        self.credentials = {"email": "asha@example.com", "password": "DemoPassword!2026"}
        self.owner = self.signup("Asha Rao", self.credentials)
        self.headers = self.login(self.credentials)

    def app(self):
        return create_app(self.database_path, self.key_path, photo_directory=self.photo_directory)

    def signup(self, name, credentials):
        response = self.client.post("/signup", json={"name": name, **credentials})
        self.assertEqual(response.status_code, 201)
        return response.json()

    def login(self, credentials):
        response = self.client.post("/login", json=credentials)
        self.assertEqual(response.status_code, 200)
        return {"Authorization": f"Bearer {response.json()['access_token']}"}

    def upload(self, data, *, image_type="image/png", fields=None):
        return self.client.put(
            "/me/avatar/photo",
            headers=self.headers,
            files={"file": ("my-photo", data, image_type)},
            data=fields,
        )

    def test_profile_defaults_and_all_preset_ids(self):
        self.assertEqual(self.client.get("/me", headers=self.headers).json(), {
            **self.owner, "avatar": "tree", "avatar_url": None, "avatar_fallback": "tree",
        })
        avatars = (
            "tree", "reindeer", "snowman", "santa", "mrs-claus",
            "teddy", "penguin", "fox", "gift", "snowflake",
        )
        for avatar in avatars:
            with self.subTest(avatar=avatar):
                response = self.client.patch(
                    "/me", headers=self.headers, json={"name": "  Asha Rao 🎄 👩‍🎨  ", "avatar": avatar}
                )
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), {
                    **self.owner, "name": "Asha Rao 🎄 👩‍🎨",
                    "avatar": avatar, "avatar_url": None, "avatar_fallback": avatar,
                })
        self.assertEqual(self.client.get("/me", headers=self.headers).json()["name"], "Asha Rao 🎄 👩‍🎨")

    def test_patch_rejects_invalid_profile_and_protected_fields(self):
        for data in ({}, {"name": None}, {"name": "a"}, {"name": "a" * 81}, {"name": "A\u0000B"},
                     {"avatar": "photo"}, {"avatar": "elf"}, {"email": "other@example.com"},
                     {"id": "different"}, {"avatar_url": "https://example.com/photo"}):
            with self.subTest(data=data):
                response = self.client.patch("/me", headers=self.headers, json=data)
                self.assertEqual(response.status_code, 422)
        self.assertEqual(self.client.get("/me", headers=self.headers).json()["name"], self.owner["name"])

    def test_photo_is_resized_sanitized_private_and_only_key_goes_into_sqlite(self):
        metadata = PngInfo()
        metadata.add_text("Comment", "private camera notes")
        photo = self.upload(
            example_image(size=(800, 600), pnginfo=metadata),
            fields={"name": "Asha Rao 🎄", "avatar_fallback": "reindeer"},
        )
        self.assertEqual(photo.status_code, 200)
        profile = photo.json()
        self.assertEqual(profile["name"], "Asha Rao 🎄")
        self.assertEqual(profile["avatar"], "photo")
        self.assertEqual(profile["avatar_fallback"], "reindeer")
        self.assertRegex(profile["avatar_url"], r"^/media/avatars/[a-f0-9]{32}$")
        url = profile["avatar_url"]
        image = self.client.get(url, headers=self.headers)
        self.assertEqual(image.status_code, 200)
        self.assertEqual(image.headers["content-type"], "image/png")
        self.assertEqual(image.headers["cache-control"], "no-store")
        self.assertEqual(image.headers["x-content-type-options"], "nosniff")
        with Image.open(BytesIO(image.content)) as sanitized:
            self.assertEqual(sanitized.size, (512, 384))
            self.assertEqual(sanitized.info, {})
        self.assertEqual(self.client.get(url).status_code, 401)
        other_credentials = {"email": "dev@example.com", "password": "DemoPassword!2026"}
        self.signup("Dev Shah", other_credentials)
        other_headers = self.login(other_credentials)
        self.assertEqual(self.client.get(url, headers=other_headers).status_code, 404)
        self.assertEqual(self.client.get("/me", headers=other_headers).json()["avatar"], "tree")
        with connect_database(self.database_path) as connection:
            key = connection.execute(
                "SELECT avatar_photo_key FROM users WHERE id = ?", (self.owner["id"],)
            ).fetchone()[0]
        self.assertEqual(key, url.rsplit("/", 1)[1])
        self.assertEqual((self.photo_directory / f"{key}.png").read_bytes(), image.content)

    def test_replacement_and_removal_delete_old_files_and_restore_fallback(self):
        first = self.upload(
            example_image("JPEG"), image_type="image/jpeg", fields={"avatar_fallback": "fox"}
        ).json()
        second_response = self.upload(example_image("WEBP"), image_type="image/webp")
        self.assertEqual(second_response.status_code, 200)
        second = second_response.json()
        self.assertNotEqual(first["avatar_url"], second["avatar_url"])
        self.assertEqual(second["avatar_fallback"], "fox")
        self.assertEqual(self.client.get(first["avatar_url"], headers=self.headers).status_code, 404)
        self.assertEqual(len(list(self.photo_directory.iterdir())), 1)
        removed = self.client.delete("/me/avatar/photo", headers=self.headers)
        self.assertEqual(removed.status_code, 200)
        self.assertEqual(removed.json(), {
            **self.owner, "avatar": "fox", "avatar_url": None, "avatar_fallback": "fox",
        })
        self.assertEqual(self.client.get(second["avatar_url"], headers=self.headers).status_code, 404)
        self.assertEqual(list(self.photo_directory.iterdir()), [])
        self.assertEqual(self.client.delete("/me/avatar/photo", headers=self.headers).json(), removed.json())

    def test_jpeg_orientation_is_applied_without_preserving_exif(self):
        exif = Image.Exif()
        exif[274] = 6  # Rotate 90 degrees clockwise when displaying the source.
        exif[270] = "Private description"
        uploaded = self.upload(example_image("JPEG", size=(28, 40), exif=exif), image_type="image/jpeg")
        self.assertEqual(uploaded.status_code, 200)
        response = self.client.get(uploaded.json()["avatar_url"], headers=self.headers)
        with Image.open(BytesIO(response.content)) as image:
            self.assertEqual(image.size, (40, 28))
            self.assertFalse(image.getexif())

    def test_name_only_keeps_photo_and_selecting_a_preset_retires_it(self):
        photo = self.upload(example_image()).json()
        updated = self.client.patch("/me", headers=self.headers, json={"name": "Asha 🎅"}).json()
        self.assertEqual(updated["avatar_url"], photo["avatar_url"])
        response = self.client.patch("/me", headers=self.headers, json={"avatar": "gift"})
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["avatar_url"])
        self.assertEqual(response.json()["avatar_fallback"], "gift")
        self.assertEqual(self.client.get(photo["avatar_url"], headers=self.headers).status_code, 404)
        self.assertEqual(list(self.photo_directory.iterdir()), [])

    def test_invalid_uploads_do_not_change_the_current_profile(self):
        first = Image.new("RGB", (8, 8), "blue")
        try:
            second = Image.new("RGB", (8, 8), "red")
            try:
                buffer = BytesIO()
                first.save(buffer, format="PNG", save_all=True, append_images=[second])
                animated = buffer.getvalue()
            finally:
                second.close()
        finally:
            first.close()
        original = self.upload(example_image(), fields={"avatar_fallback": "snowman"}).json()
        cases = (
            (b"invalid", "image/png", 422),
            (example_image()[:24], "image/png", 422),
            (example_image("JPEG"), "image/png", 422),
            (example_image("GIF"), "image/gif", 415),
            (example_image(size=(4097, 1)), "image/png", 422),
            (animated, "image/png", 422),
            (b"x" * (MAX_PHOTO_BYTES + 1), "image/png", 413),
        )
        for data, kind, status in cases:
            with self.subTest(kind=kind, status=status, size=len(data)):
                response = self.upload(data, image_type=kind, fields={"name": "Should Stay Unchanged"})
                self.assertEqual(response.status_code, status)
                self.assertEqual(self.client.get("/me", headers=self.headers).json(), original)
        self.assertEqual(self.upload(example_image(), fields={"avatar_fallback": "photo"}).status_code, 422)
        self.assertEqual(self.upload(example_image(), fields={"name": " "}).status_code, 422)
        self.assertEqual(len(list(self.photo_directory.iterdir())), 1)

    def test_multipart_body_is_capped_before_parsing_even_without_content_length(self):
        response = self.client.put(
            "/me/avatar/photo",
            headers={**self.headers, "content-type": "multipart/form-data; boundary=irrelevant"},
            content=iter([b"x" * MAX_UPLOAD_BYTES, b"x"]),
        )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.headers["cache-control"], "no-store")
        self.assertFalse(self.photo_directory.exists())

    def test_failed_photo_database_write_keeps_the_current_file(self):
        original = self.upload(example_image()).json()
        with connect_database(self.database_path) as connection:
            connection.execute("""
                CREATE TRIGGER fail_photo BEFORE UPDATE OF avatar_photo_key ON users
                BEGIN SELECT RAISE(ABORT, 'test photo failure'); END
            """)
        with self.assertRaises(sqlite3.IntegrityError):
            self.upload(example_image())
        self.assertEqual(self.client.get("/me", headers=self.headers).json(), original)
        self.assertEqual(self.client.get(original["avatar_url"], headers=self.headers).status_code, 200)
        self.assertEqual(len(list(self.photo_directory.iterdir())), 1)

    def test_logout_revokes_only_this_token_and_remains_revoked_across_app_reload(self):
        other_session = self.login(self.credentials)
        self.assertNotEqual(other_session, self.headers)
        response = self.client.post("/logout", headers=self.headers)
        self.assertEqual(response.status_code, 204)
        self.assertEqual(response.content, b"")
        self.assertEqual(self.client.get("/groups", headers=self.headers).status_code, 401)
        self.assertEqual(self.client.patch("/me", headers=self.headers, json={"name": "Other Name"}).status_code, 401)
        self.assertEqual(self.client.post("/logout", headers=self.headers).status_code, 401)
        with TestClient(self.app()) as restarted:
            self.assertEqual(restarted.get("/me", headers=self.headers).status_code, 401)
            self.assertEqual(restarted.get("/me", headers=other_session).status_code, 200)

    def test_legacy_token_and_expired_database_session_require_login(self):
        token = self.headers["Authorization"].split()[1]
        claims = jwt.decode(token, self.key, algorithms=[JWT_ALGORITHM], issuer=JWT_ISSUER)
        with connect_database(self.database_path) as connection:
            connection.execute("UPDATE auth_sessions SET expires_at = 0 WHERE id = ?", (claims["sid"],))
        self.assertEqual(self.client.get("/me", headers=self.headers).status_code, 401)
        del claims["sid"]
        legacy = jwt.encode(claims, self.key, algorithm=JWT_ALGORITHM)
        self.assertEqual(self.client.get("/me", headers={"Authorization": f"Bearer {legacy}"}).status_code, 401)
        self.assertEqual(self.client.get("/me", headers=self.login(self.credentials)).status_code, 200)

    def test_profile_routes_require_auth_and_allow_browser_preflight(self):
        self.assertEqual(self.client.patch("/me", json={"name": "Guest Name"}).status_code, 401)
        self.assertEqual(self.client.delete("/me/avatar/photo").status_code, 401)
        self.assertEqual(self.client.post("/logout").status_code, 401)
        self.assertEqual(self.client.put(
            "/me/avatar/photo", files={"file": ("photo.png", example_image(), "image/png")}
        ).status_code, 401)
        for method, path in (("PATCH", "/me"), ("PUT", "/me/avatar/photo"), ("DELETE", "/me/avatar/photo")):
            with self.subTest(method=method):
                response = self.client.options(path, headers={
                    "Origin": "http://localhost:5173",
                    "Access-Control-Request-Method": method,
                    "Access-Control-Request-Headers": "authorization,content-type",
                })
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.headers["access-control-allow-origin"], "http://localhost:5173")
