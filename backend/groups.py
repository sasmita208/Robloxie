"""Authenticated group, wishlist, and forbidden-pair routes."""

from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Request
from pydantic import BaseModel, Field, StringConstraints

from backend.auth import UserProfile, get_current_user
from backend.database import connect_database, new_invitation_code
from backend.exchange_activity import record_activity
from backend.exchange_settings import (
    Budget, CalendarDate, Currency, GroupInput, GroupName, GroupSettings,
    default_invitation_expiry, enforce_deadline, invitation_status, utc_now, validate_deadlines,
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
    active_draw_version_id: int | None
    restrictions_finalised: bool
    status: ExchangeStatus
    description: str | None
    currency: Currency | None
    time_zone: str
    wishlist_deadline: date | None
    gift_preparation_deadline: date | None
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


class RestrictionFinalisation(BaseModel):
    finalised: bool
    finalised_at: datetime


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


def require_active_assignment(connection, user_id, group_id):
    group = member_group(connection, user_id, group_id)
    status = exchange_status(group)
    if status == "pending_approval":
        raise HTTPException(status_code=409, detail="Assignments are unavailable until the draw is approved.")
    if status == "needs_repair":
        raise HTTPException(status_code=409, detail="Assignments are unavailable until the draw is repaired.")
    if status != "drawn":
        raise HTTPException(status_code=409, detail="This group has not drawn names yet.")

    recipient = connection.execute(
        """
        SELECT p.id, u.name, w.details AS wishlist
        FROM draw_version_assignments AS a
        JOIN participants AS p ON p.group_id = a.group_id AND p.id = a.recipient_id AND p.active = 1
        JOIN users AS u ON u.id = p.user_id
        LEFT JOIN wishlists AS w ON w.participant_id = p.id
        WHERE a.group_id = ? AND a.draw_version_id = ? AND a.giver_id = ?
        """,
        (group_id, group["current_draw_version_id"], group["participant_id"]),
    ).fetchone()
    if recipient is None:
        raise HTTPException(status_code=409, detail="An assignment is unavailable for this participant.")
    return group, recipient


def restrictions_finalised(group):
    return (
        group["restrictions_finalised_at"] is not None
        and group["restrictions_finalised_revision"] == group["draw_revision"]
    )


def enforce_preference_deadline(group, field, label):
    if group["replacement_preparing"] and group["needs_repair"]:
        return
    enforce_deadline(group, field, label)


def budget_amount(cents):
    return f"{Decimal(cents) / 100:.2f}" if cents is not None else None


def group_summary(group, user_id):
    is_organiser = group["owner_id"] == user_id
    status = exchange_status(group)
    return GroupSummary(
        id=group["id"],
        name=group["name"],
        budget=budget_amount(group["budget_cents"]),
        exchange_date=group["exchange_date"],
        is_organiser=is_organiser,
        participant_id=group["participant_id"],
        invitation_code=group["invitation_code"] if is_organiser and invitation_status(group) == "active" else None,
        draw_completed=status == "drawn",
        active_draw_version_id=group["current_draw_version_id"] if status == "drawn" else None,
        restrictions_finalised=restrictions_finalised(group),
        status=status,
        description=group["description"],
        currency=group["currency"],
        time_zone=group["time_zone"],
        wishlist_deadline=group["wishlist_deadline"],
        gift_preparation_deadline=group["gift_preparation_deadline"],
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
                invitation_expires_at, gift_preparation_deadline
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(owner_id, name) DO NOTHING
            """,
            (
                data.name, user.id, int(data.budget * 100), data.exchange_date.isoformat(),
                new_invitation_code(connection, check_retired=True),
                data.description, data.currency, data.time_zone,
                settings["wishlist_deadline"], settings["restrictions_deadline"], settings["draw_deadline"],
                default_invitation_expiry(), settings["gift_preparation_deadline"],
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
    """Replace organiser-defined forbidden pairs before a draw or during repair."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(connection, user.id, group_id)
        status = exchange_status(group)
        if status not in {"open", "needs_repair"}:
            raise HTTPException(status_code=409, detail="Restrictions are locked while assignments are active.")
        if status == "open":
            enforce_deadline(group, "restrictions_deadline", "restriction")

        previous = {
            tuple(row)
            for row in connection.execute(
                "SELECT first_participant_id, second_participant_id FROM restrictions WHERE group_id = ?",
                (group_id,),
            )
        }
        pairs = replace_restrictions(connection, group_id, data.pairs)
        if previous != set(pairs):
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
    existing = {
        tuple(row)
        for row in connection.execute(
            "SELECT first_participant_id, second_participant_id FROM restrictions WHERE group_id = ?",
            (group_id,),
        )
    }
    if existing == pairs:
        return ordered_pairs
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


def active_matching_pairs(connection, group_id):
    rows = connection.execute(
        """
        SELECT first_participant_id, second_participant_id
        FROM (
            SELECT r.first_participant_id, r.second_participant_id
            FROM restrictions AS r
            JOIN participants AS first
                ON first.group_id = r.group_id AND first.id = r.first_participant_id
            JOIN participants AS second
                ON second.group_id = r.group_id AND second.id = r.second_participant_id
            WHERE r.group_id = ? AND first.active = 1 AND second.active = 1
            UNION
            SELECT MIN(r.requester_id, r.target_id), MAX(r.requester_id, r.target_id)
            FROM restriction_requests AS r
            JOIN participants AS requester
                ON requester.group_id = r.group_id AND requester.id = r.requester_id
            JOIN participants AS target
                ON target.group_id = r.group_id AND target.id = r.target_id
            WHERE r.group_id = ? AND r.status = 'approved' AND r.behavior = 'bidirectional'
              AND requester.active = 1 AND target.active = 1
        )
        ORDER BY first_participant_id, second_participant_id
        """,
        (group_id, group_id),
    )
    return [tuple(row) for row in rows]


@router.post("/{group_id}/restrictions/finalise", response_model=RestrictionFinalisation)
def finalise_restrictions(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can finalise restrictions.",
        )
        if exchange_status(group) not in {"open", "needs_repair", "pending_approval"}:
            raise HTTPException(
                status_code=409,
                detail="Restrictions cannot be finalised while an approved draw is active.",
            )
        pending = connection.execute(
            "SELECT 1 FROM restriction_requests WHERE group_id = ? AND status = 'pending' LIMIT 1",
            (group_id,),
        ).fetchone()
        if pending is not None:
            raise HTTPException(status_code=409, detail="Resolve all pending restriction requests first.")
        if restrictions_finalised(group):
            finalised_at = group["restrictions_finalised_at"]
        else:
            finalised_at = int(utc_now().timestamp())
            connection.execute(
                """
                UPDATE "groups"
                SET restrictions_finalised_at = ?, restrictions_finalised_revision = draw_revision
                WHERE id = ?
                """,
                (finalised_at, group_id),
            )
    return RestrictionFinalisation(
        finalised=True,
        finalised_at=datetime.fromtimestamp(finalised_at, timezone.utc),
    )


@router.get("/{group_id}/restrictions", response_model=Restrictions)
def get_restrictions(group_id: GroupID, request: Request, user: CurrentUser):
    """Read the group's forbidden pairs as its organiser."""
    with connect_database(request.app.state.database_path) as connection:
        organiser_group(connection, user.id, group_id)
        return Restrictions(pairs=active_forbidden_pairs(connection, group_id))
