"""Protected profile editing and avatar delivery."""

from typing import Annotated, Literal
from unicodedata import category

from fastapi import APIRouter, File, Form, HTTPException, Path, Request, Response, UploadFile
from pydantic import AfterValidator, BaseModel, ConfigDict, StringConstraints, model_validator

from backend.auth import CurrentSession, UserProfile
from backend.database import connect_database
from backend.profile_photos import discard_photo, photo_path, sanitized_photo, store_photo


router = APIRouter(tags=["Profile"], responses={401: {"description": "An active session is required"}})
PresetAvatar = Literal[
    "tree", "reindeer", "snowman", "santa", "mrs-claus", "teddy", "penguin", "fox", "gift", "snowflake"
]


def validate_display_name(name: str) -> str:
    if any(category(character) == "Cc" for character in name):
        raise ValueError("Display names cannot contain control characters.")
    return name


DisplayName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=2, max_length=80),
    AfterValidator(validate_display_name),
]


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: DisplayName | None = None
    avatar: PresetAvatar | None = None

    @model_validator(mode="after")
    def require_update(self):
        if not self.model_fields_set or any(getattr(self, field) is None for field in self.model_fields_set):
            raise ValueError("Supply a display name or preset avatar. Omit fields you are not changing.")
        return self


class Profile(UserProfile):
    avatar: PresetAvatar | Literal["photo"]
    avatar_url: str | None
    avatar_fallback: PresetAvatar


def profile_row(connection, user_id):
    return connection.execute(
        "SELECT id, name, email, avatar_fallback, avatar_photo_key FROM users WHERE id = ?",
        (user_id,),
    ).fetchone()


def public_profile(request, row):
    key = row["avatar_photo_key"]
    return Profile(
        id=row["id"],
        name=row["name"],
        email=row["email"],
        avatar="photo" if key else row["avatar_fallback"],
        avatar_url=request.url_for("read_avatar_photo", key=key).path if key else None,
        avatar_fallback=row["avatar_fallback"],
    )


def change_profile(request, user_id, *, name=None, fallback=None, replace_photo=False, new_key=None):
    with connect_database(request.app.state.database_path, write=True) as connection:
        old_key = profile_row(connection, user_id)["avatar_photo_key"]
        connection.execute(
            """
            UPDATE users SET name = COALESCE(?, name),
                avatar_fallback = COALESCE(?, avatar_fallback),
                avatar_photo_key = CASE WHEN ? THEN ? ELSE avatar_photo_key END
            WHERE id = ?
            """,
            (name, fallback, replace_photo, new_key, user_id),
        )
        profile = public_profile(request, profile_row(connection, user_id))
    if replace_photo and old_key is not None:
        discard_photo(request.app.state.photo_directory, old_key)
    return profile


@router.get("/me", response_model=Profile)
def me(request: Request, session: CurrentSession):
    """Return the signed-in account's profile and avatar settings."""
    with connect_database(request.app.state.database_path) as connection:
        return public_profile(request, profile_row(connection, session.user.id))


@router.patch("/me", response_model=Profile)
def update_me(data: ProfileUpdate, request: Request, session: CurrentSession):
    """Rename the account or select a preset avatar."""
    return change_profile(
        request, session.user.id, name=data.name, fallback=data.avatar, replace_photo=data.avatar is not None
    )


@router.put("/me/avatar/photo", response_model=Profile)
def upload_avatar(
    request: Request,
    session: CurrentSession,
    file: Annotated[UploadFile, File()],
    avatar_fallback: Annotated[PresetAvatar | None, Form()] = None,
    name: Annotated[DisplayName | None, Form()] = None,
):
    """Validate, sanitize and save a new profile photo."""
    directory = request.app.state.photo_directory
    key = store_photo(directory, sanitized_photo(file))
    try:
        return change_profile(
            request, session.user.id, name=name, fallback=avatar_fallback, replace_photo=True, new_key=key
        )
    except Exception:
        discard_photo(directory, key)
        raise


@router.delete("/me/avatar/photo", response_model=Profile)
def remove_avatar(request: Request, session: CurrentSession):
    """Remove the current photo and restore the stored preset."""
    return change_profile(request, session.user.id, replace_photo=True)


@router.get("/media/avatars/{key}", response_class=Response, responses={
    200: {"content": {"image/png": {}}},
    404: {"description": "No current photo is available to the caller"},
})
def read_avatar_photo(key: Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")], request: Request, session: CurrentSession):
    """Serve only the authenticated owner's current photo."""
    with connect_database(request.app.state.database_path) as connection:
        photo = connection.execute(
            "SELECT 1 FROM users WHERE id = ? AND avatar_photo_key = ?", (session.user.id, key)
        ).fetchone()
    if photo is None:
        raise HTTPException(status_code=404, detail="Photo not found.")
    return read_photo_response(request, key)


def read_photo_response(request, key):
    try:
        data = photo_path(request.app.state.photo_directory, key).read_bytes()
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Photo not found.") from None
    return Response(data, media_type="image/png", headers={"X-Content-Type-Options": "nosniff"})
