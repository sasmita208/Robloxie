"""Private participant restriction requests and organiser decisions."""

from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, StringConstraints, field_validator, model_validator

from backend.database import connect_database
from backend.exchange_activity import record_activity, record_notification, notify_organiser
from backend.exchange_settings import utc_now
from backend.groups import (
    CurrentUser,
    GroupID,
    GroupInput,
    ParticipantID,
    exchange_status,
    member_group,
    organiser_group,
)
from backend.preferences import preference_membership


router = APIRouter(prefix="/groups", tags=["Restriction requests"])
Reason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
RequestStatus = Literal["pending", "approved", "rejected", "cancelled"]
RestrictionBehavior = Literal["directional", "bidirectional"]


class RestrictionRequestInput(GroupInput):
    target_participant_id: ParticipantID
    reason: Reason | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def blank_reason_is_empty(cls, value):
        if isinstance(value, str) and not value.strip():
            return None
        return value


class RestrictionRequestDecision(GroupInput):
    decision: Literal["approve", "reject"]
    behavior: RestrictionBehavior | None = None

    @model_validator(mode="after")
    def validate_decision(self):
        if self.decision == "approve" and self.behavior is None:
            raise ValueError("Choose directional or bidirectional behavior when approving.")
        if self.decision == "reject" and self.behavior is not None:
            raise ValueError("A rejected request cannot have restriction behavior.")
        return self


class OwnRestrictionRequest(BaseModel):
    id: int
    target_participant_id: int
    target_name: str
    reason: str | None
    status: Literal["pending"]
    created_at: datetime


class OwnRestrictionRequestList(BaseModel):
    requests: list[OwnRestrictionRequest]


class OrganiserRestrictionRequest(BaseModel):
    id: int
    requester_participant_id: int
    requester_name: str
    target_participant_id: int
    target_name: str
    reason: str | None
    status: RequestStatus
    behavior: RestrictionBehavior | None
    created_at: datetime
    decided_at: datetime | None


class OrganiserRestrictionRequestList(BaseModel):
    requests: list[OrganiserRestrictionRequest]


class RestrictionRequestDecisionResult(BaseModel):
    id: int
    status: Literal["approved", "rejected"]
    behavior: RestrictionBehavior | None


def as_utc(value):
    return datetime.fromtimestamp(value, timezone.utc) if value is not None else None


def own_request_response(row):
    return OwnRestrictionRequest(
        id=row["id"],
        target_participant_id=row["target_id"],
        target_name=row["target_name"],
        reason=row["reason"],
        status="pending",
        created_at=as_utc(row["created_at"]),
    )


@router.post(
    "/{group_id}/restriction-requests",
    response_model=OwnRestrictionRequest,
    status_code=201,
)
def create_restriction_request(
    group_id: GroupID,
    data: RestrictionRequestInput,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        requester_id = preference_membership(connection, user.id, group_id, "restrictions")
        if data.target_participant_id == requester_id:
            raise HTTPException(status_code=422, detail="A participant cannot request a restriction against themselves.")
        target = connection.execute(
            """
            SELECT id FROM participants
            WHERE group_id = ? AND id = ? AND active = 1
            """,
            (group_id, data.target_participant_id),
        ).fetchone()
        if target is None:
            raise HTTPException(
                status_code=422,
                detail="Choose another active participant in this exchange.",
            )
        duplicate = connection.execute(
            """
            SELECT 1 FROM restriction_requests
            WHERE group_id = ? AND requester_id = ? AND target_id = ? AND status = 'pending'
            """,
            (group_id, requester_id, data.target_participant_id),
        ).fetchone()
        if duplicate is not None:
            raise HTTPException(status_code=409, detail="A pending request for this participant already exists.")

        now = int(utc_now().timestamp())
        result = connection.execute(
            """
            INSERT INTO restriction_requests
                (group_id, requester_id, target_id, reason, status, created_at)
            VALUES (?, ?, ?, ?, 'pending', ?)
            """,
            (group_id, requester_id, data.target_participant_id, data.reason, now),
        )
        request_id = result.lastrowid
        connection.execute(
            'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?',
            (group_id,),
        )
        event_id = record_activity(connection, group_id, "restriction_request_created", user.id)
        notify_organiser(
            connection,
            group_id,
            event_id,
            "restriction_request_received",
            f"group:{group_id}:restriction-request:{request_id}:received",
        )
        row = connection.execute(
            """
            SELECT r.id, r.target_id, target_user.name AS target_name, r.reason, r.created_at
            FROM restriction_requests AS r
            JOIN participants AS target ON target.group_id = r.group_id AND target.id = r.target_id
            JOIN users AS target_user ON target_user.id = target.user_id
            WHERE r.id = ? AND r.group_id = ? AND r.requester_id = ?
            """,
            (request_id, group_id, requester_id),
        ).fetchone()
        return own_request_response(row)


@router.get(
    "/{group_id}/restriction-requests/mine",
    response_model=OwnRestrictionRequestList,
)
def list_my_restriction_requests(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = member_group(connection, user.id, group_id)
        rows = connection.execute(
            """
            SELECT r.id, r.target_id, target_user.name AS target_name, r.reason, r.created_at
            FROM restriction_requests AS r
            JOIN participants AS target ON target.group_id = r.group_id AND target.id = r.target_id
            JOIN users AS target_user ON target_user.id = target.user_id
            WHERE r.group_id = ? AND r.requester_id = ? AND r.status = 'pending'
            ORDER BY r.id
            """,
            (group_id, group["participant_id"]),
        )
        return OwnRestrictionRequestList(requests=[own_request_response(row) for row in rows])


@router.get(
    "/{group_id}/restriction-requests",
    response_model=OrganiserRestrictionRequestList,
)
def list_restriction_requests(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can view all restriction requests.",
        )
        rows = connection.execute(
            """
            SELECT r.id, r.requester_id AS requester_participant_id,
                   requester.name AS requester_name, r.target_id AS target_participant_id,
                   target.name AS target_name, r.reason, r.status, r.behavior,
                   r.created_at, r.decided_at
            FROM restriction_requests AS r
            JOIN participants AS requester_member
                ON requester_member.group_id = r.group_id AND requester_member.id = r.requester_id
            JOIN users AS requester ON requester.id = requester_member.user_id
            JOIN participants AS target_member
                ON target_member.group_id = r.group_id AND target_member.id = r.target_id
            JOIN users AS target ON target.id = target_member.user_id
            WHERE r.group_id = ?
            ORDER BY r.id
            """,
            (group_id,),
        )
        return OrganiserRestrictionRequestList(
            requests=[
                OrganiserRestrictionRequest(
                    **{
                        **dict(row),
                        "created_at": as_utc(row["created_at"]),
                        "decided_at": as_utc(row["decided_at"]),
                    }
                )
                for row in rows
            ]
        )


@router.patch(
    "/{group_id}/restriction-requests/{request_id}",
    response_model=RestrictionRequestDecisionResult,
)
def decide_restriction_request(
    group_id: GroupID,
    request_id: GroupID,
    data: RestrictionRequestDecision,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can decide restriction requests.",
        )
        if exchange_status(group) not in {"open", "needs_repair"}:
            raise HTTPException(
                status_code=409,
                detail="Restriction requests cannot be changed while a draw is active.",
            )
        existing = connection.execute(
            """
            SELECT r.*, requester.active AS requester_active, target.active AS target_active,
                   requester.user_id AS requester_user_id
            FROM restriction_requests AS r
            JOIN participants AS requester
                ON requester.group_id = r.group_id AND requester.id = r.requester_id
            JOIN participants AS target
                ON target.group_id = r.group_id AND target.id = r.target_id
            WHERE r.id = ? AND r.group_id = ?
            """,
            (request_id, group_id),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Restriction request not found.")
        if existing["status"] != "pending":
            raise HTTPException(status_code=409, detail="This restriction request has already been finalised.")
        approved = data.decision == "approve"
        if approved and (not existing["requester_active"] or not existing["target_active"]):
            raise HTTPException(
                status_code=409,
                detail="Only requests between active participants can be approved.",
            )

        now = int(utc_now().timestamp())
        status = "approved" if approved else "rejected"
        behavior = data.behavior if approved else None
        result = connection.execute(
            """
            UPDATE restriction_requests
            SET status = ?, behavior = ?, decided_at = ?
            WHERE id = ? AND group_id = ? AND status = 'pending'
            """,
            (status, behavior, now, request_id, group_id),
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=409, detail="This restriction request has already been finalised.")
        connection.execute(
            'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?',
            (group_id,),
        )
        event_type = "restriction_request_approved" if approved else "restriction_request_rejected"
        activity_id = record_activity(connection, group_id, event_type, user.id)
        notice_type = f"restriction_request_{status}"
        record_notification(
            connection,
            existing["requester_user_id"],
            group_id,
            activity_id,
            notice_type,
            f"group:{group_id}:restriction-request:{request_id}:{status}",
        )
        return RestrictionRequestDecisionResult(
            id=request_id,
            status=status,
            behavior=behavior,
        )


@router.delete(
    "/{group_id}/restriction-requests/{request_id}",
    status_code=204,
)
def cancel_restriction_request(
    group_id: GroupID,
    request_id: GroupID,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        requester_id = preference_membership(connection, user.id, group_id, "restrictions")
        result = connection.execute(
            """
            UPDATE restriction_requests SET status = 'cancelled', decided_at = ?
            WHERE id = ? AND group_id = ? AND requester_id = ? AND status = 'pending'
            """,
            (int(utc_now().timestamp()), request_id, group_id, requester_id),
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=404, detail="Pending restriction request not found.")
        connection.execute(
            'UPDATE "groups" SET draw_revision = draw_revision + 1 WHERE id = ?',
            (group_id,),
        )
        record_activity(connection, group_id, "restriction_request_cancelled", user.id)
    return Response(status_code=204)


def cancel_pending_requests_for_participant(connection, group_id, participant_id, actor_id):
    pending = connection.execute(
        """
        SELECT id FROM restriction_requests
        WHERE group_id = ? AND status = 'pending'
          AND (requester_id = ? OR target_id = ?)
        ORDER BY id
        """,
        (group_id, participant_id, participant_id),
    ).fetchall()
    if not pending:
        return
    now = int(utc_now().timestamp())
    connection.executemany(
        """
        UPDATE restriction_requests SET status = 'cancelled', decided_at = ?
        WHERE id = ? AND status = 'pending'
        """,
        [(now, row["id"]) for row in pending],
    )
    for _ in pending:
        record_activity(connection, group_id, "restriction_request_cancelled", actor_id)
