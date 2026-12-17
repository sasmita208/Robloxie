"""Authenticated group, wishlist, and forbidden-pair routes."""

from datetime import date
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, Field, StringConstraints

from backend.auth import UserProfile, get_current_user
from backend.database import connect_database, new_invitation_code
from backend.exchange_activity import record_activity
from backend.exchange_settings import (
    Budget, CalendarDate, Currency, GroupInput, GroupName, GroupSettings,
    default_invitation_expiry, enforce_deadline, invitation_status, validate_deadlines,
)
from backend.profiles import PresetAvatar


router = APIRouter(
    prefix="/groups",
    tags=["Groups"],
    responses={401: {"description": "Bearer token is missing, invalid, or expired"}},
)
CurrentUser = Annotated[UserProfile, Depends(get_current_user)]
SQLITE_MAX_ID = 2**63 - 1
GroupID = Annotated[int, Path(gt=0, le=SQLITE_MAX_ID)]
ParticipantID = Annotated[int, Field(strict=True, gt=0, le=SQLITE_MAX_ID)]
WishlistText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
ExchangeStatus = Literal["open", "drawn", "pending_approval", "needs_repair", "disbanded"]
ForbiddenPairs = list[tuple[ParticipantID, ParticipantID]]

# The membership join also identifies the caller's participant record.
MEMBER_GROUPS = """
    SELECT g.*, p.id AS participant_id, p.replacement_preparing,
           (SELECT COUNT(*) FROM participants WHERE group_id = g.id AND active = 1) AS participant_count
    FROM "groups" AS g
    JOIN participants AS p ON p.group_id = g.id
    WHERE p.user_id = ? AND p.active = 1
"""


class CreateGroup(GroupSettings):
    name: GroupName
    budget: Budget
    exchange_date: CalendarDate
    currency: Currency = "INR"


class JoinGroup(GroupInput):
    invitation_code: Annotated[
        str, StringConstraints(strip_whitespace=True, pattern=r"^[0-9A-Fa-f]{16}$")
    ]


class GroupSummary(BaseModel):
    id: int
    name: str
    budget: str | None
    exchange_date: date | None
    is_organiser: bool
    participant_id: int
    invitation_code: str | None
    draw_completed: bool
    status: ExchangeStatus
    description: str | None
    currency: Currency | None
    time_zone: str
    wishlist_deadline: date | None
    restrictions_deadline: date | None
    draw_deadline: date | None
    organiser_id: str
    participant_count: int


class Participant(BaseModel):
    id: int
    name: str
    user_id: str
    avatar: PresetAvatar | Literal["photo"]
    avatar_fallback: PresetAvatar
    avatar_url: str | None


class GroupDetails(GroupSummary):
    participants: list[Participant]


class WishlistInput(GroupInput):
    details: WishlistText


class Wishlist(BaseModel):
    details: str | None


class Restrictions(GroupInput):
    pairs: ForbiddenPairs


def member_group(connection, user_id, group_id):
    row = connection.execute(MEMBER_GROUPS + " AND g.id = ?", (user_id, group_id)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Group not found.")
    ensure_exchange_open(row)
    return row


def ensure_exchange_open(group):
    if group["archived_at"] is not None:
        raise HTTPException(status_code=409, detail="This exchange has been disbanded.")


def organiser_group(
    connection, user_id, group_id, *, message="Only the organiser can access restrictions."
):
    group = member_group(connection, user_id, group_id)
    if group["owner_id"] != user_id:
        raise HTTPException(status_code=403, detail=message)
    return group


def exchange_status(group) -> ExchangeStatus:
    if group["archived_at"] is not None:
        return "disbanded"
    if group["pending_draw_version_id"] is not None:
        return "pending_approval"
    if group["needs_repair"]:
        return "needs_repair"
    return "drawn" if group["current_draw_version_id"] is not None and group["draw_completed"] else "open"


def enforce_preference_deadline(group, field, label):
    if group["replacement_preparing"] and group["needs_repair"]:
        return
    enforce_deadline(group, field, label)


def budget_amount(cents):
    return f"{Decimal(cents) / 100:.2f}" if cents is not None else None


def group_summary(group, user_id):
    is_organiser = group["owner_id"] == user_id
    return GroupSummary(
        id=group["id"],
        name=group["name"],
        budget=budget_amount(group["budget_cents"]),
        exchange_date=group["exchange_date"],
        is_organiser=is_organiser,
        participant_id=group["participant_id"],
        invitation_code=group["invitation_code"] if is_organiser and invitation_status(group) == "active" else None,
        draw_completed=exchange_status(group) == "drawn",
        status=exchange_status(group),
        description=group["description"],
        currency=group["currency"],
        time_zone=group["time_zone"],
        wishlist_deadline=group["wishlist_deadline"],
        restrictions_deadline=group["restrictions_deadline"],
        draw_deadline=group["draw_deadline"],
        organiser_id=group["owner_id"],
        participant_count=group["participant_count"],
    )


@router.post("", response_model=GroupSummary, status_code=201)
def create_group(data: CreateGroup, request: Request, user: CurrentUser):
    """Create a group and register its organiser as the first participant."""
    settings = data.model_dump(mode="json")
    validate_deadlines(settings)
    with connect_database(request.app.state.database_path, write=True) as connection:
        result = connection.execute(
            """
            INSERT INTO "groups" (
                name, owner_id, budget_cents, exchange_date, invitation_code, description,
                currency, time_zone, wishlist_deadline, restrictions_deadline, draw_deadline,
                invitation_expires_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, name) DO NOTHING
            """,
            (
                data.name, user.id, int(data.budget * 100), data.exchange_date.isoformat(),
                new_invitation_code(connection, check_retired=True),
                data.description, data.currency, data.time_zone,
                settings["wishlist_deadline"], settings["restrictions_deadline"], settings["draw_deadline"],
                default_invitation_expiry(),
            ),
        )
        if result.rowcount == 0:
            raise HTTPException(status_code=409, detail="You already organise a group with that name.")
        group_id = result.lastrowid
        connection.execute(
            "INSERT INTO participants (group_id, user_id) VALUES (?, ?)", (group_id, user.id)
        )
        record_activity(connection, group_id, "exchange_created", user.id)
        return group_summary(member_group(connection, user.id, group_id), user.id)


@router.post("/join", response_model=GroupSummary, status_code=201)
def join_group(data: JoinGroup, request: Request, user: CurrentUser):
    """Join an open group or use an organiser's replacement approval."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = connection.execute(
            'SELECT * FROM "groups" WHERE invitation_code = ?',
            (data.invitation_code.upper(),),
        ).fetchone()
        if group is None or invitation_status(group) != "active":
            raise HTTPException(status_code=404, detail="Invitation code not found.")
        status = exchange_status(group)
        if status == "needs_repair":
            if group["replacement_user_id"] != user.id:
                raise HTTPException(
                    status_code=409, detail="Replacement joining has not been approved for this account."
                )
        elif status != "open":
            raise HTTPException(status_code=409, detail="This group has already drawn names.")

        group_id = group["id"]
        result = connection.execute(
            """
            INSERT INTO participants (group_id, user_id, replacement_preparing) VALUES (?, ?, ?)
            ON CONFLICT(group_id, user_id) DO NOTHING
            """,
            (group_id, user.id, group["needs_repair"]),
        )
        if result.rowcount == 0:
            raise HTTPException(status_code=409, detail="You are already a member of this group.")
        if group["needs_repair"]:
            connection.execute(
                'UPDATE "groups" SET replacement_user_id = NULL, draw_revision = draw_revision + 1 WHERE id = ?',
                (group_id,),
            )
        else:
            connection.execute(
                'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?', (group_id,)
            )
        record_activity(connection, group_id, "member_joined", user.id, result.lastrowid)
        return group_summary(member_group(connection, user.id, group_id), user.id)


@router.get("", response_model=list[GroupSummary])
def list_groups(request: Request, user: CurrentUser):
    """List groups that the current user belongs to."""
    with connect_database(request.app.state.database_path) as connection:
        groups = connection.execute(
            MEMBER_GROUPS + " AND g.archived_at IS NULL ORDER BY g.id", (user.id,)
        ).fetchall()
    return [group_summary(group, user.id) for group in groups]


@router.get("/{group_id}", response_model=GroupDetails)
def get_group(group_id: GroupID, request: Request, user: CurrentUser):
    """Read group details and the public participant roster."""
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        group = member_group(connection, user.id, group_id)
        participants = connection.execute(
            """
            SELECT p.id, p.user_id, u.name, u.avatar_fallback, u.avatar_photo_key FROM participants AS p
            JOIN users AS u ON u.id = p.user_id
            WHERE p.group_id = ? AND p.active = 1 ORDER BY p.id
            """,
            (group_id,),
        ).fetchall()
        return GroupDetails(
            **group_summary(group, user.id).model_dump(),
            participants=[
                Participant(
                    id=row["id"], user_id=row["user_id"], name=row["name"],
                    avatar="photo" if row["avatar_photo_key"] else row["avatar_fallback"],
                    avatar_fallback=row["avatar_fallback"],
                    avatar_url=request.url_for(
                        "read_participant_avatar", group_id=group_id, participant_id=row["id"],
                        key=row["avatar_photo_key"],
                    ).path if row["avatar_photo_key"] else None,
                )
                for row in participants
            ],
        )


@router.put("/{group_id}/wishlist", response_model=Wishlist)
def put_wishlist(group_id: GroupID, data: WishlistInput, request: Request, user: CurrentUser):
    """Save the current member's wishlist."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = member_group(connection, user.id, group_id)
        enforce_preference_deadline(group, "wishlist_deadline", "wishlist")
        connection.execute(
            """
            INSERT INTO wishlists (participant_id, details) VALUES (?, ?)
            ON CONFLICT(participant_id) DO UPDATE SET details = excluded.details
            """,
            (group["participant_id"], data.details),
        )
        connection.execute(
            "UPDATE participants SET wishlist_completed_at = NULL WHERE id = ?", (group["participant_id"],)
        )
    return Wishlist(details=data.details)


@router.get("/{group_id}/wishlist", response_model=Wishlist)
def get_wishlist(group_id: GroupID, request: Request, user: CurrentUser):
    """Read only the current member's wishlist."""
    with connect_database(request.app.state.database_path) as connection:
        group = member_group(connection, user.id, group_id)
        wishlist = connection.execute(
            "SELECT details FROM wishlists WHERE participant_id = ?", (group["participant_id"],)
        ).fetchone()
    return Wishlist(details=wishlist["details"] if wishlist else None)


@router.put("/{group_id}/restrictions", response_model=Restrictions)
def put_restrictions(group_id: GroupID, data: Restrictions, request: Request, user: CurrentUser):
    """Replace a group's forbidden pairs before the draw."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id)
        if exchange_status(group) != "open":
            raise HTTPException(status_code=409, detail="Restrictions are locked after the draw.")
        enforce_deadline(group, "restrictions_deadline", "restriction")

        pairs = replace_restrictions(connection, group_id, data.pairs)
        connection.execute(
            'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?', (group_id,)
        )
    return Restrictions(pairs=pairs)


def replace_restrictions(connection, group_id, requested_pairs):
    participant_ids = {
        row["id"] for row in connection.execute(
            "SELECT id FROM participants WHERE group_id = ? AND active = 1", (group_id,)
        )
    }
    pairs = set()
    for first, second in requested_pairs:
        if first == second or first not in participant_ids or second not in participant_ids:
            raise HTTPException(
                status_code=422, detail="Each pair must contain two different group participant IDs."
            )
        pair = (min(first, second), max(first, second))
        if pair in pairs:
            raise HTTPException(status_code=422, detail="Forbidden pairs must be unique.")
        pairs.add(pair)

    ordered_pairs = sorted(pairs)
    connection.execute("DELETE FROM restrictions WHERE group_id = ?", (group_id,))
    connection.executemany(
        """
        INSERT INTO restrictions (group_id, first_participant_id, second_participant_id)
        VALUES (?, ?, ?)
        """,
        [(group_id, first, second) for first, second in ordered_pairs],
    )
    return ordered_pairs


def active_forbidden_pairs(connection, group_id):
    rows = connection.execute(
        """
        SELECT r.first_participant_id, r.second_participant_id
        FROM restrictions AS r
        JOIN participants AS first ON first.id = r.first_participant_id
        JOIN participants AS second ON second.id = r.second_participant_id
        WHERE r.group_id = ? AND first.active = 1 AND second.active = 1
        ORDER BY r.first_participant_id, r.second_participant_id
        """,
        (group_id,),
    )
    return [tuple(row) for row in rows]


@router.get("/{group_id}/restrictions", response_model=Restrictions)
def get_restrictions(group_id: GroupID, request: Request, user: CurrentUser):
    """Read the group's forbidden pairs as its organiser."""
    with connect_database(request.app.state.database_path) as connection:
        organiser_group(connection, user.id, group_id)
        return Restrictions(pairs=active_forbidden_pairs(connection, group_id))
