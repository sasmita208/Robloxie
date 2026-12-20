"""Private participant requests for an organiser-triggered general redraw."""

import sqlite3
from datetime import datetime, timezone
from typing import Literal

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from backend.database import connect_database
from backend.exchange_activity import notify_organiser, record_activity, record_notification
from backend.exchange_settings import utc_now
from backend.groups import CurrentUser, GroupID, exchange_status, member_group, organiser_group


router = APIRouter(prefix="/groups", tags=["Redraw requests"])
RedrawRequestStatus = Literal["pending", "approved", "rejected", "cancelled"]


def as_utc(value):
    return datetime.fromtimestamp(value, timezone.utc) if value is not None else None


class OwnRedrawRequest(BaseModel):
    id: int
    status: Literal["pending"]
    created_at: datetime


class OwnRedrawRequestList(BaseModel):
    requests: list[OwnRedrawRequest]


class OrganiserRedrawRequest(BaseModel):
    id: int
    requester_participant_id: int
    requester_name: str
    status: RedrawRequestStatus
    created_at: datetime
    decided_at: datetime | None


class OrganiserRedrawRequestList(BaseModel):
    requests: list[OrganiserRedrawRequest]


class RedrawRequestDecision(BaseModel):
    decision: Literal["approve", "reject"]


class RedrawRequestDecisionResult(BaseModel):
    id: int
    status: Literal["approved", "rejected"]


@router.post(
    "/{group_id}/redraw-requests",
    response_model=OwnRedrawRequest,
    status_code=201,
)
def create_redraw_request(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = member_group(connection, user.id, group_id)
        if exchange_status(group) != "drawn":
            raise HTTPException(status_code=409, detail="A redraw request requires an active approved draw.")
        now = int(utc_now().timestamp())
        try:
            result = connection.execute(
                """
                INSERT INTO redraw_requests (group_id, requester_id, status, created_at)
                VALUES (?, ?, 'pending', ?)
                """,
                (group_id, group["participant_id"], now),
            )
        except sqlite3.IntegrityError:
            pending = connection.execute(
                """
                SELECT 1 FROM redraw_requests
                WHERE group_id = ? AND requester_id = ? AND status = 'pending'
                """,
                (group_id, group["participant_id"]),
            ).fetchone()
            if pending is not None:
                raise HTTPException(
                    status_code=409,
                    detail="You already have a pending redraw request.",
                ) from None
            raise
        request_id = result.lastrowid
        activity_id = record_activity(connection, group_id, "redraw_request_created", user.id)
        notify_organiser(
            connection,
            group_id,
            activity_id,
            "redraw_request_received",
            f"group:{group_id}:redraw-request:{request_id}:received",
        )
    return OwnRedrawRequest(id=request_id, status="pending", created_at=as_utc(now))


@router.get(
    "/{group_id}/redraw-requests/mine",
    response_model=OwnRedrawRequestList,
)
def list_my_redraw_requests(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = member_group(connection, user.id, group_id)
        rows = connection.execute(
            """
            SELECT id, status, created_at FROM redraw_requests
            WHERE group_id = ? AND requester_id = ? AND status = 'pending'
            ORDER BY id DESC
            """,
            (group_id, group["participant_id"]),
        )
        return OwnRedrawRequestList(
            requests=[
                OwnRedrawRequest(
                    id=row["id"],
                    status=row["status"],
                    created_at=as_utc(row["created_at"]),
                )
                for row in rows
            ]
        )


@router.get(
    "/{group_id}/redraw-requests",
    response_model=OrganiserRedrawRequestList,
)
def list_redraw_requests(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can review redraw requests.",
        )
        rows = connection.execute(
            """
            SELECT r.id, r.requester_id AS requester_participant_id, u.name AS requester_name,
                   r.status, r.created_at, r.decided_at
            FROM redraw_requests AS r
            JOIN participants AS p ON p.group_id = r.group_id AND p.id = r.requester_id
            JOIN users AS u ON u.id = p.user_id
            WHERE r.group_id = ?
            ORDER BY r.id DESC
            """,
            (group_id,),
        )
        return OrganiserRedrawRequestList(
            requests=[
                OrganiserRedrawRequest(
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
    "/{group_id}/redraw-requests/{request_id}",
    response_model=RedrawRequestDecisionResult,
)
def decide_redraw_request(
    group_id: GroupID,
    request_id: GroupID,
    data: RedrawRequestDecision,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can decide redraw requests.",
        )
        existing = connection.execute(
            """
            SELECT r.status, p.user_id AS requester_user_id
            FROM redraw_requests AS r
            JOIN participants AS p ON p.group_id = r.group_id AND p.id = r.requester_id
            WHERE r.id = ? AND r.group_id = ?
            """,
            (request_id, group_id),
        ).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="Redraw request not found.")
        if existing["status"] != "pending":
            raise HTTPException(status_code=409, detail="This redraw request has already been resolved.")

        status = "approved" if data.decision == "approve" else "rejected"
        result = connection.execute(
            """
            UPDATE redraw_requests SET status = ?, decided_at = ?
            WHERE id = ? AND group_id = ? AND status = 'pending'
            """,
            (status, int(utc_now().timestamp()), request_id, group_id),
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=409, detail="This redraw request has already been resolved.")
        activity_id = record_activity(
            connection,
            group_id,
            f"redraw_request_{status}",
            user.id,
        )
        record_notification(
            connection,
            existing["requester_user_id"],
            group_id,
            activity_id,
            f"redraw_request_{status}",
            f"group:{group_id}:redraw-request:{request_id}:{status}",
        )
        return RedrawRequestDecisionResult(id=request_id, status=status)


@router.delete(
    "/{group_id}/redraw-requests/{request_id}",
    status_code=204,
)
def cancel_redraw_request(
    group_id: GroupID,
    request_id: GroupID,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = member_group(connection, user.id, group_id)
        result = connection.execute(
            """
            UPDATE redraw_requests SET status = 'cancelled', decided_at = ?
            WHERE id = ? AND group_id = ? AND requester_id = ? AND status = 'pending'
            """,
            (
                int(utc_now().timestamp()),
                request_id,
                group_id,
                group["participant_id"],
            ),
        )
        if result.rowcount != 1:
            raise HTTPException(status_code=404, detail="Pending redraw request not found.")
        record_activity(connection, group_id, "redraw_request_cancelled", user.id)
    return Response(status_code=204)


def cancel_redraw_requests_for_participant(connection, group_id, participant_id, actor_id):
    pending = connection.execute(
        """
        SELECT id FROM redraw_requests
        WHERE group_id = ? AND requester_id = ? AND status = 'pending'
        ORDER BY id
        """,
        (group_id, participant_id),
    ).fetchall()
    if not pending:
        return
    connection.execute(
        """
        UPDATE redraw_requests SET status = 'cancelled', decided_at = ?
        WHERE group_id = ? AND requester_id = ? AND status = 'pending'
        """,
        (int(utc_now().timestamp()), group_id, participant_id),
    )
    for _ in pending:
        record_activity(connection, group_id, "redraw_request_cancelled", actor_id)
