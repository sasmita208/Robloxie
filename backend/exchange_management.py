"""Exchange editing, ownership, invitations, and archived history."""

from datetime import date, datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Path, Request, Response
from pydantic import AwareDatetime, BaseModel, model_validator

from backend.database import connect_database, invitation_hash, new_invitation_code
from backend.exchange_activity import record_activity, notify_active_members
from backend.exchange_settings import (
    Currency, GroupSettings, default_invitation_expiry, invitation_status, utc_now, validate_deadlines,
)
from backend.groups import (
    CurrentUser, GroupID, GroupInput, GroupSummary, ParticipantID,
    budget_amount, group_summary, member_group, organiser_group,
)
from backend.profiles import read_photo_response


router = APIRouter(prefix="/groups", tags=["Group management"])


class UpdateGroup(GroupSettings):
    @model_validator(mode="after")
    def require_changes(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one exchange field.")
        if any(
            field in self.model_fields_set and getattr(self, field) is None
            for field in ("name", "budget", "currency", "exchange_date")
        ):
            raise ValueError("Name, budget, currency and exchange date cannot be cleared.")
        return self


class OwnershipInput(GroupInput):
    organiser_participant_id: ParticipantID


class InvitationInput(GroupInput):
    expires_at: AwareDatetime | None = None


class Invitation(BaseModel):
    invitation_code: str | None
    expires_at: datetime | None
    status: Literal["active", "expired", "revoked"]


class ArchivedGroup(BaseModel):
    id: int
    name: str
    description: str | None
    budget: str | None
    currency: Currency | None
    exchange_date: date | None
    organiser_id: str
    archived_at: datetime
    archived_by: str
    status: Literal["disbanded"] = "disbanded"
    active_draw_version_id: int | None = None


class ActivityEvent(BaseModel):
    id: int
    type: str
    actor_id: str | None
    actor_name: str | None
    participant_id: int | None
    participant_name: str | None
    created_at: datetime
    draw_version_id: int | None


class ArchiveHistory(ArchivedGroup):
    activity: list[ActivityEvent]


def archive_summary(group):
    return ArchivedGroup(
        id=group["id"], name=group["name"], description=group["description"],
        budget=budget_amount(group["budget_cents"]), currency=group["currency"],
        exchange_date=group["exchange_date"], organiser_id=group["owner_id"],
        archived_at=datetime.fromtimestamp(group["archived_at"], timezone.utc),
        archived_by=group["archived_by"],
        active_draw_version_id=None,
    )


def owner_name_in_use(connection, owner_id, name, group_id):
    return connection.execute(
        'SELECT 1 FROM "groups" WHERE owner_id = ? AND name = ? AND id <> ?',
        (owner_id, name, group_id),
    ).fetchone() is not None


def set_group_owner(connection, group_id, actor_id, owner_id, participant_id):
    connection.execute(
        'UPDATE "groups" SET owner_id = ?, replacement_user_id = NULL WHERE id = ?',
        (owner_id, group_id),
    )
    record_activity(connection, group_id, "ownership_transferred", actor_id, participant_id)


@router.patch("/{group_id}", response_model=GroupSummary)
def update_group(group_id: GroupID, data: UpdateGroup, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id, message="Only the organiser can edit the exchange.")
        changes = data.model_dump(mode="json", exclude_unset=True)
        settings = dict(group)
        settings.update(changes)
        validate_deadlines(settings)
        if owner_name_in_use(connection, user.id, settings["name"], group_id):
            raise HTTPException(status_code=409, detail="You already organise a group with that name.")
        if "budget" in changes:
            settings["budget_cents"] = int(data.budget * 100)
        connection.execute(
            """
            UPDATE "groups" SET name = :name, description = :description, budget_cents = :budget_cents,
                currency = :currency, exchange_date = :exchange_date, time_zone = :time_zone,
                wishlist_deadline = :wishlist_deadline, restrictions_deadline = :restrictions_deadline,
                draw_deadline = :draw_deadline, gift_preparation_deadline = :gift_preparation_deadline
            WHERE id = :id
            """,
            settings,
        )
        return group_summary(member_group(connection, user.id, group_id), user.id)


@router.post("/{group_id}/ownership", response_model=GroupSummary)
def transfer_ownership(group_id: GroupID, data: OwnershipInput, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id, message="Only the organiser can transfer ownership.")
        successor = connection.execute(
            "SELECT user_id FROM participants WHERE group_id = ? AND id = ? AND active = 1",
            (group_id, data.organiser_participant_id),
        ).fetchone()
        if successor is None:
            raise HTTPException(status_code=404, detail="Active participant not found in this exchange.")
        next_owner = successor["user_id"]
        if next_owner == user.id:
            raise HTTPException(status_code=422, detail="Choose another active participant.")
        if owner_name_in_use(connection, next_owner, group["name"], group_id):
            raise HTTPException(status_code=409, detail="That participant already organises a group with this name.")
        set_group_owner(connection, group_id, user.id, next_owner, data.organiser_participant_id)
        return group_summary(member_group(connection, user.id, group_id), user.id)


@router.post("/{group_id}/disband", response_model=ArchivedGroup)
def disband_group(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        organiser_group(connection, user.id, group_id, message="Only the organiser can disband the exchange.")
        now = int(utc_now().timestamp())
        archived = connection.execute(
            """
            UPDATE "groups" SET archived_at = ?, archived_by = ?, replacement_user_id = NULL,
                invitation_revoked_at = COALESCE(invitation_revoked_at, ?)
            WHERE id = ? RETURNING *
            """,
            (now, user.id, now, group_id),
        ).fetchone()
        event_id = record_activity(
            connection, group_id, "exchange_disbanded", user.id
        )
        notify_active_members(
            connection,
            group_id,
            event_id,
            "exchange_disbanded",
            f"group:{group_id}:exchange-disbanded",
        )
        return archive_summary(archived)


ARCHIVED_MEMBERSHIPS = """
    SELECT g.* FROM "groups" AS g JOIN participants AS p ON p.group_id = g.id
    WHERE p.user_id = ? AND g.archived_at IS NOT NULL
"""


@router.get("/archived", response_model=list[ArchivedGroup])
def archived_groups(request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        rows = connection.execute(
            ARCHIVED_MEMBERSHIPS + " ORDER BY g.archived_at DESC, g.id DESC", (user.id,)
        ).fetchall()
    return [archive_summary(row) for row in rows]


@router.get("/{group_id}/history", response_model=ArchiveHistory)
def archived_history(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = connection.execute(ARCHIVED_MEMBERSHIPS + " AND g.id = ?", (user.id, group_id)).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="Archived exchange not found.")
        events = connection.execute(
            """
            SELECT id, type,
                   CASE WHEN type IN (
                       'restriction_request_created', 'restriction_request_cancelled',
                       'redraw_request_created', 'redraw_request_cancelled'
                   ) THEN NULL ELSE actor_id END AS actor_id,
                   CASE WHEN type IN (
                       'restriction_request_created', 'restriction_request_cancelled',
                       'redraw_request_created', 'redraw_request_cancelled'
                   ) THEN 'A participant' ELSE actor_name END AS actor_name,
                   participant_id, participant_name, created_at, draw_version_id
            FROM exchange_activity WHERE group_id = ? ORDER BY id
            """,
            (group_id,),
        ).fetchall()
    return ArchiveHistory(
        **archive_summary(group).model_dump(), activity=[ActivityEvent(**dict(row)) for row in events]
    )


def invitation_response(group):
    status = invitation_status(group)
    expiry = group["invitation_expires_at"]
    return Invitation(
        status=status,
        invitation_code=group["invitation_code"] if status == "active" else None,
        expires_at=datetime.fromtimestamp(expiry, timezone.utc) if expiry is not None else None,
    )


@router.get("/{group_id}/invitation", response_model=Invitation)
def get_invitation(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = organiser_group(connection, user.id, group_id, message="Only the organiser can manage invitations.")
        return invitation_response(group)


@router.put("/{group_id}/invitation", response_model=Invitation)
def regenerate_invitation(
    group_id: GroupID, request: Request, user: CurrentUser, data: InvitationInput | None = None
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id, message="Only the organiser can manage invitations.")
        expires_at = int(data.expires_at.timestamp()) if data and data.expires_at else default_invitation_expiry()
        if expires_at <= utc_now().timestamp():
            raise HTTPException(status_code=422, detail="Invitation expiry must be in the future.")
        if group["invitation_code"] is not None:
            connection.execute(
                "INSERT INTO retired_invitation_codes (code_hash) VALUES (?)",
                (invitation_hash(group["invitation_code"]),),
            )
        updated = connection.execute(
            """
            UPDATE "groups" SET invitation_code = ?, invitation_expires_at = ?, invitation_revoked_at = NULL
            WHERE id = ? RETURNING *
            """,
            (new_invitation_code(connection, check_retired=True), expires_at, group_id),
        ).fetchone()
        record_activity(connection, group_id, "invitation_regenerated", user.id)
        return invitation_response(updated)


@router.delete("/{group_id}/invitation", response_model=Invitation)
def revoke_invitation(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id, message="Only the organiser can manage invitations.")
        if group["invitation_revoked_at"] is None:
            group = connection.execute(
                'UPDATE "groups" SET invitation_revoked_at = ? WHERE id = ? RETURNING *',
                (int(utc_now().timestamp()), group_id),
            ).fetchone()
            record_activity(connection, group_id, "invitation_revoked", user.id)
        return invitation_response(group)


@router.get("/{group_id}/participants/{participant_id}/avatar/{key}", response_class=Response)
def read_participant_avatar(
    group_id: GroupID, participant_id: GroupID, key: Annotated[str, Path(pattern=r"^[0-9a-f]{32}$")],
    request: Request, user: CurrentUser,
):
    with connect_database(request.app.state.database_path) as connection:
        photo = connection.execute(
            """
            SELECT 1 FROM "groups" AS g
            JOIN participants AS viewer ON viewer.group_id = g.id AND viewer.active = 1
            JOIN participants AS owner ON owner.group_id = g.id AND owner.active = 1
            JOIN users AS u ON u.id = owner.user_id
            WHERE g.id = ? AND g.archived_at IS NULL AND viewer.user_id = ?
              AND owner.id = ? AND u.avatar_photo_key = ?
            """,
            (group_id, user.id, participant_id, key),
        ).fetchone()
    if photo is None:
        raise HTTPException(status_code=404, detail="Photo not found.")
    return read_photo_response(request, key)
