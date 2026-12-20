"""Member wishlists and private directional restrictions."""

from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, HttpUrl, StringConstraints, field_validator, model_validator

from backend.database import connect_database
from backend.exchange_activity import record_activity
from backend.exchange_settings import utc_now
from backend.groups import (
    CurrentUser, GroupID, GroupInput, ParticipantID, budget_amount,
    enforce_preference_deadline, exchange_status, member_group, organiser_group,
    require_active_assignment,
)


router = APIRouter(prefix="/groups", tags=["Participant preferences"])
Priority = Literal["must_have", "would_love", "just_an_idea"]
ItemName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
ItemText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=1000)]
EstimatedPrice = Annotated[Decimal, Field(ge=0, max_digits=8, decimal_places=2)]


class WishlistItemFields(GroupInput):
    description: ItemText = ""
    product_url: HttpUrl | None = None
    estimated_price: EstimatedPrice | None = None
    notes: ItemText = ""

    @field_validator("product_url")
    @classmethod
    def public_product_link(cls, value):
        if value is not None and (value.username is not None or value.password is not None):
            raise ValueError("Product links cannot contain login credentials.")
        return value


class NewWishlistItem(WishlistItemFields):
    name: ItemName
    priority: Priority


class WishlistItemPatch(WishlistItemFields):
    name: ItemName | None = None
    priority: Priority | None = None

    @model_validator(mode="after")
    def validate_patch(self):
        if not self.model_fields_set:
            raise ValueError("Supply at least one item field.")
        if any(
            key in self.model_fields_set and getattr(self, key) is None for key in ("name", "priority")
        ):
            raise ValueError("Name and priority cannot be cleared.")
        return self


class WishlistItem(BaseModel):
    id: int
    name: str
    description: str
    product_url: str | None
    estimated_price: str | None
    priority: Priority
    notes: str


class StructuredWishlist(BaseModel):
    participant_id: int
    legacy_details: str | None
    items: list[WishlistItem]
    completed_at: datetime | None


def item_response(row):
    values = dict(row)
    values["estimated_price"] = budget_amount(values.pop("estimated_price_cents"))
    return WishlistItem(**values)


def read_wishlist(connection, group_id, participant_id):
    member = connection.execute(
        """
        SELECT p.wishlist_completed_at, w.details FROM participants AS p
        LEFT JOIN wishlists AS w ON w.participant_id = p.id
        WHERE p.id = ? AND p.group_id = ? AND p.active = 1
        """,
        (participant_id, group_id),
    ).fetchone()
    if member is None:
        raise HTTPException(status_code=404, detail="Active participant not found in this exchange.")
    rows = connection.execute(
        "SELECT * FROM wishlist_items WHERE participant_id = ? ORDER BY id", (participant_id,)
    )
    return StructuredWishlist(
        participant_id=participant_id, legacy_details=member["details"],
        completed_at=member["wishlist_completed_at"], items=[item_response(row) for row in rows],
    )


def preference_membership(connection, user_id, group_id, kind):
    group = member_group(connection, user_id, group_id)
    if kind == "restrictions" and exchange_status(group) in {"drawn", "pending_approval"}:
        raise HTTPException(status_code=409, detail="Personal restrictions are locked while assignments are active.")
    enforce_preference_deadline(group, f"{kind}_deadline", "restriction" if kind == "restrictions" else kind)
    return group["participant_id"]


def item_values(data, *, partial=False):
    values = data.model_dump(mode="json", exclude_unset=partial)
    if "estimated_price" in values:
        price = data.estimated_price
        values["estimated_price_cents"] = int(price * 100) if price is not None else None
        del values["estimated_price"]
    return values


def reset_wishlist_completion(connection, participant_id):
    connection.execute("UPDATE participants SET wishlist_completed_at = NULL WHERE id = ?", (participant_id,))


@router.get("/{group_id}/wishlist/items", response_model=StructuredWishlist)
def get_wishlist_items(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        group = member_group(connection, user.id, group_id)
        return read_wishlist(connection, group_id, group["participant_id"])


@router.get("/{group_id}/participants/{participant_id}/wishlist", response_model=StructuredWishlist)
def get_member_wishlist(group_id: GroupID, participant_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        _, recipient = require_active_assignment(connection, user.id, group_id)
        if recipient["id"] != participant_id:
            raise HTTPException(status_code=404, detail="Active participant not found in this exchange.")
        return read_wishlist(connection, group_id, participant_id)


@router.post("/{group_id}/wishlist/items", response_model=WishlistItem, status_code=201)
def add_wishlist_item(group_id: GroupID, data: NewWishlistItem, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "wishlist")
        item = connection.execute(
            """
            INSERT INTO wishlist_items (participant_id, name, description, product_url, estimated_price_cents,
                                        priority, notes)
            VALUES (:participant_id, :name, :description, :product_url, :estimated_price_cents, :priority, :notes)
            RETURNING *
            """,
            {"participant_id": participant_id, **item_values(data)},
        ).fetchone()
        reset_wishlist_completion(connection, participant_id)
        return item_response(item)


@router.patch("/{group_id}/wishlist/items/{item_id}", response_model=WishlistItem)
def edit_wishlist_item(group_id: GroupID, item_id: GroupID, data: WishlistItemPatch, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "wishlist")
        existing = connection.execute(
            "SELECT * FROM wishlist_items WHERE id = ? AND participant_id = ?", (item_id, participant_id)
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Wishlist item not found.")
        item = connection.execute(
            """
            UPDATE wishlist_items SET name = :name, description = :description, product_url = :product_url,
                estimated_price_cents = :estimated_price_cents, priority = :priority, notes = :notes
            WHERE id = :id AND participant_id = :participant_id RETURNING *
            """,
            {**dict(existing), **item_values(data, partial=True)},
        ).fetchone()
        reset_wishlist_completion(connection, participant_id)
        return item_response(item)


@router.delete("/{group_id}/wishlist/items/{item_id}", status_code=204)
def remove_wishlist_item(group_id: GroupID, item_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "wishlist")
        result = connection.execute(
            "DELETE FROM wishlist_items WHERE id = ? AND participant_id = ?", (item_id, participant_id)
        )
        if not result.rowcount:
            raise HTTPException(status_code=404, detail="Wishlist item not found.")
        reset_wishlist_completion(connection, participant_id)
    return Response(status_code=204)


@router.post("/{group_id}/wishlist/complete", response_model=StructuredWishlist)
def complete_wishlist(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "wishlist")
        result = connection.execute(
            "UPDATE participants SET wishlist_completed_at = ? WHERE id = ? AND wishlist_completed_at IS NULL",
            (int(utc_now().timestamp()), participant_id),
        )
        if result.rowcount:
            record_activity(connection, group_id, "wishlist_completed", user.id, participant_id)
        return read_wishlist(connection, group_id, participant_id)


class PersonalRestrictionInput(GroupInput):
    excluded_participant_ids: list[ParticipantID]


class PersonalRestrictions(BaseModel):
    excluded_participant_ids: list[int]
    submitted_at: datetime | None


class RestrictionCompletion(BaseModel):
    participant_id: int
    status: Literal["not_submitted", "submitted"]


class CompletionRoster(BaseModel):
    participants: list[RestrictionCompletion]


def active_directional_pairs(connection, group_id):
    rows = connection.execute(
        """
        SELECT giver_id, recipient_id
        FROM (
            SELECT r.giver_id, r.recipient_id FROM personal_restrictions AS r
            JOIN participants AS giver ON giver.group_id = r.group_id AND giver.id = r.giver_id
            JOIN participants AS recipient ON recipient.group_id = r.group_id AND recipient.id = r.recipient_id
            WHERE r.group_id = ? AND giver.active = 1 AND recipient.active = 1
            UNION
            SELECT r.requester_id, r.target_id FROM restriction_requests AS r
            JOIN participants AS requester
                ON requester.group_id = r.group_id AND requester.id = r.requester_id
            JOIN participants AS target
                ON target.group_id = r.group_id AND target.id = r.target_id
            WHERE r.group_id = ? AND r.status = 'approved' AND r.behavior = 'directional'
              AND requester.active = 1 AND target.active = 1
        )
        ORDER BY giver_id, recipient_id
        """,
        (group_id, group_id),
    )
    return [(str(row["giver_id"]), str(row["recipient_id"])) for row in rows]


def own_restrictions(connection, group_id, participant_id):
    rows = connection.execute(
        """
        SELECT r.recipient_id FROM personal_restrictions AS r
        JOIN participants AS p ON p.group_id = r.group_id AND p.id = r.recipient_id
        WHERE r.group_id = ? AND r.giver_id = ? AND p.active = 1 ORDER BY r.recipient_id
        """,
        (group_id, participant_id),
    )
    submitted_at = connection.execute(
        "SELECT restrictions_submitted_at FROM participants WHERE id = ?", (participant_id,)
    ).fetchone()[0]
    return PersonalRestrictions(excluded_participant_ids=[row[0] for row in rows], submitted_at=submitted_at)


@router.get("/{group_id}/restrictions/me", response_model=PersonalRestrictions)
def get_personal_restrictions(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        group = member_group(connection, user.id, group_id)
        return own_restrictions(connection, group_id, group["participant_id"])


@router.put("/{group_id}/restrictions/me", response_model=PersonalRestrictions)
def save_personal_restrictions(group_id: GroupID, data: PersonalRestrictionInput, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "restrictions")
        selected = set(data.excluded_participant_ids)
        if len(selected) != len(data.excluded_participant_ids):
            raise HTTPException(status_code=422, detail="Participant IDs must be unique.")
        eligible = {
            row[0] for row in connection.execute(
                "SELECT id FROM participants WHERE group_id = ? AND active = 1 AND id <> ?",
                (group_id, participant_id),
            )
        }
        if not selected <= eligible:
            raise HTTPException(status_code=422, detail="Select only other active participants in this exchange.")
        current = own_restrictions(connection, group_id, participant_id)
        if selected == set(current.excluded_participant_ids):
            return current
        raise HTTPException(
            status_code=409,
            detail="Direct restriction updates are deprecated. Submit a restriction request for organiser approval.",
        )


@router.post("/{group_id}/restrictions/me/submit", response_model=PersonalRestrictions)
def submit_personal_restrictions(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        participant_id = preference_membership(connection, user.id, group_id, "restrictions")
        result = connection.execute(
            "UPDATE participants SET restrictions_submitted_at = ? WHERE id = ? AND restrictions_submitted_at IS NULL",
            (int(utc_now().timestamp()), participant_id),
        )
        if result.rowcount:
            record_activity(connection, group_id, "restrictions_submitted", user.id, participant_id)
        return own_restrictions(connection, group_id, participant_id)


@router.get("/{group_id}/restrictions/completion", response_model=CompletionRoster)
def restriction_completion(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        organiser_group(connection, user.id, group_id, message="Only the organiser can view restriction completion.")
        rows = connection.execute(
            "SELECT id, restrictions_submitted_at FROM participants WHERE group_id = ? AND active = 1 ORDER BY id",
            (group_id,),
        )
        return CompletionRoster(participants=[
            RestrictionCompletion(
                participant_id=row["id"],
                status="submitted" if row["restrictions_submitted_at"] is not None else "not_submitted",
            )
            for row in rows
        ])
