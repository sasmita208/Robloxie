"""User registration, password verification, and bearer-token authentication."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Annotated
from uuid import uuid4

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, EmailStr, Field, SecretStr, StringConstraints

from backend.database import connect_database


JWT_SECRET_PATH = Path(__file__).resolve().parent / "secrets" / "jwt.key"
JWT_ALGORITHM = "HS256"
JWT_ISSUER = "robloxie-local"
TOKEN_LIFETIME = timedelta(minutes=30)

password_hasher = PasswordHasher()
# Use the same password verification work even when an email is unregistered.
dummy_hash = password_hasher.hash("unused-placeholder")
bearer_auth = HTTPBearer(auto_error=False, bearerFormat="JWT")
router = APIRouter(tags=["Authentication"])


class LoginRequest(BaseModel):
    email: EmailStr
    password: SecretStr = Field(min_length=1, max_length=128)


class SignupRequest(LoginRequest):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
    password: SecretStr = Field(min_length=12, max_length=128)


class UserProfile(BaseModel):
    id: str
    name: str
    email: str


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_in: int


class AuthenticatedSession(BaseModel):
    id: str
    user: UserProfile


def load_jwt_secret(path):
    try:
        secret = bytes.fromhex(path.read_text(encoding="ascii"))
    except (OSError, ValueError) as error:
        raise RuntimeError("Generate backend/secrets/jwt.key using the backend README.") from error
    if len(secret) != 32:
        raise RuntimeError("The JWT key must contain 32 bytes encoded as hexadecimal.")
    return secret


def unauthorized(message):
    return HTTPException(status_code=401, detail=message, headers={"WWW-Authenticate": "Bearer"})


@router.post(
    "/signup",
    response_model=UserProfile,
    status_code=201,
    responses={409: {"description": "Email is already registered"}},
)
def signup(user: SignupRequest, request: Request):
    """Register a user and store only the Argon2id password hash."""
    profile = UserProfile(id=uuid4().hex, name=user.name, email=user.email.casefold())
    password_hash = password_hasher.hash(user.password.get_secret_value())
    with connect_database(request.app.state.database_path) as connection:
        result = connection.execute(
            """
            INSERT INTO users (id, name, email, password_hash) VALUES (?, ?, ?, ?)
            ON CONFLICT(email) DO NOTHING
            """,
            (profile.id, profile.name, profile.email, password_hash),
        )
        if result.rowcount == 0:
            raise HTTPException(status_code=409, detail="Email is already registered.")
    return profile


@router.post(
    "/login",
    response_model=LoginResponse,
    responses={401: {"description": "Incorrect email or password"}},
)
def login(credentials: LoginRequest, request: Request):
    """Verify the password and issue a short-lived JWT."""
    with connect_database(request.app.state.database_path) as connection:
        user = connection.execute(
            "SELECT id, password_hash FROM users WHERE email = ?", (credentials.email.casefold(),)
        ).fetchone()

    stored_hash = user["password_hash"] if user else dummy_hash
    try:
        password_hasher.verify(stored_hash, credentials.password.get_secret_value())
    except (VerificationError, InvalidHashError):
        raise unauthorized("Incorrect email or password.") from None
    if user is None:
        raise unauthorized("Incorrect email or password.")

    now = datetime.now(timezone.utc)
    expires_at = now + TOKEN_LIFETIME
    session_id = uuid4().hex
    token = jwt.encode(
        {"sub": user["id"], "sid": session_id, "iss": JWT_ISSUER, "iat": now, "exp": expires_at},
        request.app.state.jwt_secret,
        algorithm=JWT_ALGORITHM,
    )
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("DELETE FROM auth_sessions WHERE expires_at <= ?", (int(now.timestamp()),))
        connection.execute(
            "INSERT INTO auth_sessions (id, user_id, expires_at) VALUES (?, ?, ?)",
            (session_id, user["id"], int(expires_at.timestamp())),
        )
    return LoginResponse(access_token=token, expires_in=int(TOKEN_LIFETIME.total_seconds()))


def get_current_session(
    request: Request,
    auth: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer_auth)],
) -> AuthenticatedSession:
    """Validate the bearer token and confirm its session is still active."""
    if auth is None:
        raise unauthorized("A bearer token is required.")
    try:
        claims = jwt.decode(
            auth.credentials,
            request.app.state.jwt_secret,
            algorithms=[JWT_ALGORITHM],
            issuer=JWT_ISSUER,
            options={"require": ["sub", "sid", "iss", "iat", "exp"]},
        )
    except jwt.InvalidTokenError:
        raise unauthorized("Invalid or expired token.") from None

    session_id = claims["sid"]
    if not isinstance(session_id, str):
        raise unauthorized("Invalid or expired token.")
    with connect_database(request.app.state.database_path) as connection:
        user = connection.execute(
            """
            SELECT u.id, u.name, u.email FROM auth_sessions AS s
            JOIN users AS u ON u.id = s.user_id
            WHERE s.id = ? AND u.id = ? AND s.expires_at > ?
            """,
            (session_id, claims["sub"], int(datetime.now(timezone.utc).timestamp())),
        ).fetchone()
    if user is None:
        raise unauthorized("Invalid or expired token.")
    return AuthenticatedSession(id=session_id, user=UserProfile(**dict(user)))


CurrentSession = Annotated[AuthenticatedSession, Depends(get_current_session)]


def get_current_user(session: CurrentSession) -> UserProfile:
    return session.user


@router.post("/logout", status_code=204, response_class=Response)
def logout(request: Request, session: CurrentSession):
    """Revoke the session associated with the supplied bearer token."""
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("DELETE FROM auth_sessions WHERE id = ?", (session.id,))
    return Response(status_code=204)
