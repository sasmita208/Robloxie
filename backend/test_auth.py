import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from secrets import token_bytes

import jwt
from fastapi.testclient import TestClient

from backend.auth import JWT_ALGORITHM, JWT_ISSUER
from backend.database import connect_database
from backend.main import create_app


SIGNUP = {
    "name": "Asha Rao",
    "email": "asha@example.com",
    "password": "DemoSanta!2026",
}
LOGIN = {field: SIGNUP[field] for field in ("email", "password")}


class AuthenticationTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.database_path = folder / "test.sqlite3"
        self.key = token_bytes(32)
        key_path = folder / "jwt.key"
        key_path.write_text(self.key.hex(), encoding="ascii")
        self.client = self.enterContext(TestClient(create_app(self.database_path, key_path)))

    def sign_up(self):
        response = self.client.post("/signup", json=SIGNUP)
        self.assertEqual(response.status_code, 201)
        return response.json()

    def test_signup_stores_an_argon2id_hash_and_returns_only_profile_fields(self):
        profile = self.sign_up()
        self.assertEqual(set(profile), {"id", "name", "email"})
        with connect_database(self.database_path) as connection:
            stored = connection.execute(
                "SELECT password_hash FROM users WHERE id = ?", (profile["id"],)
            ).fetchone()
        self.assertTrue(stored["password_hash"].startswith("$argon2id$"))
        self.assertNotIn(SIGNUP["password"], stored["password_hash"])

    def test_duplicate_email_is_case_insensitive(self):
        self.sign_up()
        response = self.client.post("/signup", json={**SIGNUP, "email": "ASHA@example.com"})
        self.assertEqual(response.status_code, 409)

    def test_bad_signup_input_does_not_echo_password(self):
        response = self.client.post("/signup", json={**SIGNUP, "password": "private!"})
        self.assertEqual(response.status_code, 422)
        self.assertNotIn("private!", response.text)
        response = self.client.post("/signup", json={**SIGNUP, "email": "not-an-email"})
        self.assertEqual(response.status_code, 422)

    def test_login_issues_a_token_for_me(self):
        profile = self.sign_up()
        response = self.client.post("/login", json={**LOGIN, "email": "ASHA@example.com"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["cache-control"], "no-store")
        token = response.json()
        self.assertEqual(token["token_type"], "bearer")
        self.assertEqual(token["expires_in"], 1800)
        claims = jwt.decode(
            token["access_token"], self.key, algorithms=[JWT_ALGORITHM], issuer=JWT_ISSUER
        )
        self.assertEqual(claims["sub"], profile["id"])
        self.assertEqual(claims["exp"] - claims["iat"], 1800)
        response = self.client.get("/me", headers={"Authorization": f"Bearer {token['access_token']}"})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            **profile, "avatar": "tree", "avatar_url": None, "avatar_fallback": "tree"
        })

    def test_wrong_password_and_unknown_email_get_the_same_error(self):
        self.sign_up()
        wrong_password = self.client.post("/login", json={**LOGIN, "password": "wrong"})
        unknown_email = self.client.post("/login", json={**LOGIN, "email": "unknown@example.com"})
        self.assertEqual(wrong_password.status_code, 401)
        self.assertEqual(unknown_email.status_code, 401)
        self.assertEqual(wrong_password.json(), unknown_email.json())

    def test_me_rejects_missing_malformed_and_wrongly_signed_tokens(self):
        self.sign_up()
        token = self.client.post("/login", json=LOGIN).json()["access_token"]
        claims = jwt.decode(token, self.key, algorithms=[JWT_ALGORITHM], issuer=JWT_ISSUER)
        forged = jwt.encode(claims, token_bytes(32), algorithm=JWT_ALGORITHM)
        for headers in ({}, {"Authorization": "Bearer invalid"}, {"Authorization": f"Bearer {forged}"}):
            with self.subTest(headers=headers):
                response = self.client.get("/me", headers=headers)
                self.assertEqual(response.status_code, 401)
                self.assertEqual(response.headers["www-authenticate"], "Bearer")

    def test_me_rejects_expired_and_missing_expiration_claims(self):
        self.sign_up()
        token = self.client.post("/login", json=LOGIN).json()["access_token"]
        claims = jwt.decode(token, self.key, algorithms=[JWT_ALGORITHM], issuer=JWT_ISSUER)
        now = datetime.now(timezone.utc)
        del claims["exp"]
        claims["iat"] = now - timedelta(minutes=5)
        for token_claims in (claims, {**claims, "exp": now - timedelta(minutes=1)}):
            with self.subTest(token_claims=token_claims):
                token = jwt.encode(token_claims, self.key, algorithm=JWT_ALGORITHM)
                response = self.client.get("/me", headers={"Authorization": f"Bearer {token}"})
                self.assertEqual(response.status_code, 401)

    def test_swagger_exposes_bearer_auth_and_cors_allows_login(self):
        docs = self.client.get("/openapi.json").json()
        scheme = docs["components"]["securitySchemes"]["HTTPBearer"]
        self.assertEqual(scheme["scheme"], "bearer")
        self.assertEqual(docs["paths"]["/me"]["get"]["security"], [{"HTTPBearer": []}])
        response = self.client.options(
            "/login",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["access-control-allow-origin"], "http://localhost:5173")

    def test_health_still_works(self):
        response = self.client.get("/health")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"status": "ok", "database": "ok"})
