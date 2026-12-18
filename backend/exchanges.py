"""Draw names, reveal one recipient at a time, and repair withdrawals."""

from datetime import date, datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field, StringConstraints

from backend.database import connect_database
from backend.exchange_activity import (
    notify_active_members,
    notify_organiser,
    record_activity,
)
from backend.exchange_management import set_group_owner
from backend.exchange_settings import enforce_deadline, utc_now
from backend.groups import (
    CurrentUser,
    ExchangeStatus,
    ForbiddenPairs,
    GroupID,
    GroupInput,
    ParticipantID,
    active_matching_pairs,
    budget_amount,
    exchange_status,
    ensure_exchange_open,
    member_group,
    organiser_group,
    replace_restrictions,
    restrictions_finalised,
)
from backend.matching import ImpossibleMatchingError, draw_assignments, validate_assignment
from backend.preferences import active_directional_pairs
from backend.redraw_requests import cancel_redraw_requests_for_participant
from backend.restriction_requests import cancel_pending_requests_for_participant


router = APIRouter(
    prefix="/groups",
    tags=["Exchange"],
    responses={401: {"description": "Bearer token is missing, invalid, or expired"}},
)


class DrawInput(GroupInput):
    recovery_pairs: ForbiddenPairs | None = None


class DrawResult(BaseModel):
    group_id: int
    status: Literal["drawn", "pending_approval", "needs_repair"]


class ReplacementInput(GroupInput):
    email: EmailStr | None


class ReplacementResult(BaseModel):
    approved: bool


class Recipient(BaseModel):
    id: int
    name: str
    wishlist: str | None


class Assignment(BaseModel):
    recipient: Recipient
    budget: str | None
    exchange_date: date | None


class DropoutInput(GroupInput):
    participant_id: ParticipantID | None = None


class DropoutResult(BaseModel):
    participant_id: int
    status: ExchangeStatus | None
    draw_version_id: int | None = None
    outcome: Literal["withdrawn", "already_withdrawn"] = "withdrawn"
    repair_method: Literal["fresh"] | None = None


class RedrawInput(BaseModel):
    confirmed: Literal[True]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    expected_draw_version_id: Annotated[int, Field(strict=True, gt=0, le=2**63 - 1)]


GiftProgressStatus = Literal["planning", "purchased", "wrapped", "ready_to_give"]


class GiftProgressInput(GroupInput):
    draw_version_id: GroupID
    status: GiftProgressStatus


class GiftProgress(BaseModel):
    draw_version_id: int
    status: GiftProgressStatus


class GiftProgressSummary(BaseModel):
    draw_version_id: int
    total_assignments: int
    planning: int
    purchased: int
    wrapped: int
    ready_to_give: int


class PendingDraw(BaseModel):
    draw_version_id: int
    status: Literal["pending_approval"]
    participant_count: int
    created_at: datetime


def active_participant_ids(connection, group_id):
    rows = connection.execute(
        "SELECT id FROM participants WHERE group_id = ? AND active = 1 ORDER BY id", (group_id,)
    )
    return [str(row["id"]) for row in rows]


def matching_pairs(connection, group_id):
    # The standalone algorithms use string IDs and apply each pair in both directions.
    return [(str(first), str(second)) for first, second in active_matching_pairs(connection, group_id)]


def save_assignments(connection, group_id, assignments):
    connection.execute("DELETE FROM assignments WHERE group_id = ?", (group_id,))
    connection.executemany(
        "INSERT INTO assignments (group_id, giver_id, recipient_id) VALUES (?, ?, ?)",
        [(group_id, int(giver), int(recipient)) for giver, recipient in assignments.items()],
    )


def version_assignments(connection, group_id, draw_version_id):
    rows = connection.execute(
        """
        SELECT giver_id, recipient_id FROM draw_version_assignments
        WHERE group_id = ? AND draw_version_id = ?
        """,
        (group_id, draw_version_id),
    )
    return {str(row["giver_id"]): str(row["recipient_id"]) for row in rows}


def create_draw_version(
    connection, group_id, assignments, *, actor_id, status, source_version_id=None, redraw_reason=None
):
    group = connection.execute(
        'SELECT draw_revision FROM "groups" WHERE id = ?', (group_id,)
    ).fetchone()
    version_number = connection.execute(
        "SELECT COALESCE(MAX(version_number), 0) + 1 FROM draw_versions WHERE group_id = ?",
        (group_id,),
    ).fetchone()[0]
    now = int(utc_now().timestamp())
    approved_at = now if status == "active" else None
    result = connection.execute(
        """
        INSERT INTO draw_versions (
            group_id, version_number, status, created_at, created_by, approved_at,
            participant_count, roster_revision, source_version_id, redraw_reason
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            group_id, version_number, status, now, actor_id, approved_at,
            len(assignments), group["draw_revision"], source_version_id, redraw_reason,
        ),
    )
    draw_version_id = result.lastrowid
    version_rows = [
        (group_id, draw_version_id, int(giver), int(recipient))
        for giver, recipient in assignments.items()
    ]
    connection.executemany(
        """
        INSERT INTO draw_version_assignments (group_id, draw_version_id, giver_id, recipient_id)
        VALUES (?, ?, ?, ?)
        """,
        version_rows,
    )
    connection.executemany(
        """
        INSERT INTO gift_progress (group_id, draw_version_id, giver_id, recipient_id, status, updated_at)
        VALUES (?, ?, ?, ?, 'planning', ?)
        """,
        [(*row, now) for row in version_rows],
    )
    if source_version_id is not None:
        connection.execute(
            """
            UPDATE gift_progress AS current
            SET status = COALESCE((
                SELECT previous.status FROM gift_progress AS previous
                WHERE previous.group_id = current.group_id
                  AND previous.draw_version_id = ?
                  AND previous.giver_id = current.giver_id
                  AND previous.recipient_id = current.recipient_id
            ), 'planning')
            WHERE current.group_id = ? AND current.draw_version_id = ?
            """,
            (source_version_id, group_id, draw_version_id),
        )
    return draw_version_id


def set_recovery_preferences(connection, group_id, assignments):
    connection.execute(
        "UPDATE participants SET preferred_recipient_id = NULL WHERE group_id = ?", (group_id,)
    )
    connection.executemany(
        "UPDATE participants SET preferred_recipient_id = ? WHERE group_id = ? AND id = ?",
        [(int(recipient), group_id, int(giver)) for giver, recipient in assignments.items()],
    )


def recovery_preferences(connection, group_id):
    rows = connection.execute(
        """
        SELECT giver.id, recipient.id FROM participants AS giver
        JOIN participants AS recipient ON recipient.id = giver.preferred_recipient_id
            AND recipient.group_id = giver.group_id
        WHERE giver.group_id = ? AND giver.active = 1 AND recipient.active = 1
        """,
        (group_id,),
    )
    return {str(giver_id): str(recipient_id) for giver_id, recipient_id in rows}


@router.put("/{group_id}/replacement", response_model=ReplacementResult)
def approve_replacement(group_id: GroupID, data: ReplacementInput, request: Request, user: CurrentUser):
    """Approve one registered account to join a group awaiting repair, or revoke approval."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can approve a replacement."
        )
        if exchange_status(group) != "needs_repair":
            raise HTTPException(status_code=409, detail="Replacements are only allowed while the group needs repair.")

        replacement_id = None
        if data.email is not None:
            replacement = connection.execute(
                """
                SELECT u.id, p.id AS participant_id FROM users AS u
                LEFT JOIN participants AS p ON p.user_id = u.id AND p.group_id = ?
                WHERE u.email = ?
                """,
                (group_id, data.email.casefold()),
            ).fetchone()
            if replacement is None:
                raise HTTPException(status_code=404, detail="No registered account has that email.")
            if replacement["participant_id"] is not None:
                raise HTTPException(
                    status_code=409, detail="This account already has a membership record for this group."
                )
            replacement_id = replacement["id"]

        connection.execute(
            'UPDATE "groups" SET replacement_user_id = ? WHERE id = ?', (replacement_id, group_id)
        )
    return ReplacementResult(approved=replacement_id is not None)


@router.post(
    "/{group_id}/draw",
    response_model=DrawResult,
    responses={409: {"description": "The group already has a draw or no valid matching exists"}},
)
def draw(group_id: GroupID, request: Request, user: CurrentUser, data: DrawInput | None = None):
    """Run the draw or recover a group whose previous draw could not be repaired."""
    failure = None
    result = None
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can draw names."
        )
        status = exchange_status(group)
        if status not in {"open", "needs_repair"}:
            raise HTTPException(status_code=409, detail="This exchange is not ready for a draw.")
        pending_request = connection.execute(
            "SELECT 1 FROM restriction_requests WHERE group_id = ? AND status = 'pending' LIMIT 1",
            (group_id,),
        ).fetchone()
        if pending_request is not None:
            raise HTTPException(
                status_code=409,
                detail="Resolve all pending restriction requests before drawing.",
            )
        if not restrictions_finalised(group):
            raise HTTPException(
                status_code=409,
                detail="The organiser must finalise restrictions before drawing.",
            )
        if status == "open":
            enforce_deadline(group, "draw_deadline", "draw")
        if data is not None and data.recovery_pairs is not None:
            if status != "needs_repair":
                raise HTTPException(
                    status_code=409, detail="Replacement pairs are only allowed during recovery."
                )
        connection.execute("SAVEPOINT draw_attempt")
        if data is not None and data.recovery_pairs is not None:
            previous = {
                tuple(row)
                for row in connection.execute(
                    "SELECT first_participant_id, second_participant_id FROM restrictions WHERE group_id = ?",
                    (group_id,),
                )
            }
            replacement = set(replace_restrictions(connection, group_id, data.recovery_pairs))
            if previous != replacement:
                raise HTTPException(
                    status_code=409,
                    detail="Update recovery restrictions and finalise them before retrying the draw.",
                )
        try:
            assignments = draw_assignments(
                active_participant_ids(connection, group_id),
                matching_pairs(connection, group_id),
                preferred=recovery_preferences(connection, group_id) if status == "needs_repair" else None,
                directional_pairs=active_directional_pairs(connection, group_id),
            )
        except ImpossibleMatchingError as error:
            connection.execute("ROLLBACK TO draw_attempt")
            connection.execute("RELEASE draw_attempt")
            if status == "needs_repair":
                event_id = record_activity(
                    connection, group_id, "draw_repair_attempted", user.id,
                    draw_version_id=group["recovery_source_version_id"],
                )
                revision = connection.execute(
                    'SELECT draw_revision FROM "groups" WHERE id = ?', (group_id,)
                ).fetchone()["draw_revision"]
                notify_organiser(
                    connection,
                    group_id,
                    event_id,
                    "repair_required",
                    f"group:{group_id}:repair:{revision}",
                )
            failure = f"No valid draw. {error}"
        else:
            connection.execute("RELEASE draw_attempt")
            if status == "open":
                draw_version_id = create_draw_version(
                    connection, group_id, assignments, actor_id=user.id, status="active"
                )
                save_assignments(connection, group_id, assignments)
                connection.execute(
                    """
                    UPDATE "groups" SET current_draw_version_id = ?, pending_draw_version_id = NULL,
                        recovery_source_version_id = NULL, draw_completed = 1, needs_repair = 0,
                        replacement_user_id = NULL
                    WHERE id = ?
                    """,
                    (draw_version_id, group_id),
                )
                event_id = record_activity(
                    connection, group_id, "draw_completed", user.id, draw_version_id=draw_version_id
                )
                notify_active_members(
                    connection,
                    group_id,
                    event_id,
                    "draw_active",
                    f"group:{group_id}:draw:{draw_version_id}",
                )
                result = DrawResult(group_id=group_id, status="drawn")
            else:
                record_activity(
                    connection, group_id, "draw_repair_attempted", user.id,
                    draw_version_id=group["recovery_source_version_id"],
                )
                replacement = connection.execute(
                    "SELECT 1 FROM participants WHERE group_id = ? AND active = 1 AND replacement_preparing = 1",
                    (group_id,),
                ).fetchone()
                draw_version_id = create_draw_version(
                    connection,
                    group_id,
                    assignments,
                    actor_id=user.id,
                    status="pending_approval",
                    source_version_id=group["recovery_source_version_id"],
                )
                set_recovery_preferences(connection, group_id, assignments)
                connection.execute(
                    """
                    UPDATE "groups" SET current_draw_version_id = NULL, pending_draw_version_id = ?,
                        draw_completed = 0, needs_repair = 0, replacement_user_id = NULL
                    WHERE id = ?
                    """,
                    (draw_version_id, group_id),
                )
                event_id = record_activity(
                    connection, group_id, "draw_pending_approval", user.id,
                    draw_version_id=draw_version_id,
                )
                notify_organiser(
                    connection,
                    group_id,
                    event_id,
                    "approval_required",
                    f"group:{group_id}:approval:{draw_version_id}",
                )
                if replacement:
                    record_activity(
                        connection, group_id, "replacement_recovered", user.id,
                        draw_version_id=draw_version_id,
                    )
                result = DrawResult(group_id=group_id, status="pending_approval")
    if failure:
        raise HTTPException(status_code=409, detail=failure) from None
    return result


@router.post("/{group_id}/redraw", response_model=DrawResult)
def general_redraw(
    group_id: GroupID,
    data: RedrawInput,
    request: Request,
    user: CurrentUser,
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection,
            user.id,
            group_id,
            message="Only the organiser can redraw names.",
        )
        if exchange_status(group) != "drawn":
            raise HTTPException(status_code=409, detail="A general redraw requires an active approved draw.")
        if group["current_draw_version_id"] != data.expected_draw_version_id:
            raise HTTPException(status_code=409, detail="The active draw version has changed.")
        if not restrictions_finalised(group):
            raise HTTPException(status_code=409, detail="The organiser must finalise restrictions before redrawing.")
        pending_request = connection.execute(
            "SELECT 1 FROM restriction_requests WHERE group_id = ? AND status = 'pending' LIMIT 1",
            (group_id,),
        ).fetchone()
        if pending_request is not None:
            raise HTTPException(
                status_code=409,
                detail="Resolve all pending restriction requests before redrawing.",
            )

        participants = active_participant_ids(connection, group_id)
        previous = version_assignments(connection, group_id, data.expected_draw_version_id)
        pairs = matching_pairs(connection, group_id)
        directional = active_directional_pairs(connection, group_id)
        valid = validate_assignment(
            previous,
            participants,
            pairs,
            directional_pairs=directional,
        )
        if not valid:
            raise HTTPException(status_code=409, detail="The current draw is no longer valid for this roster.")
        try:
            assignments = draw_assignments(
                participants,
                pairs,
                preferred=previous,
                directional_pairs=directional,
                max_preserved=len(participants) - 1,
            )
        except (ImpossibleMatchingError, ValueError):
            raise HTTPException(
                status_code=409,
                detail="No alternative valid matching exists; the current draw remains active.",
            ) from None

        connection.execute(
            "UPDATE draw_versions SET status = 'superseded' WHERE group_id = ? AND id = ? AND status = 'active'",
            (group_id, data.expected_draw_version_id),
        )
        new_version_id = create_draw_version(
            connection,
            group_id,
            assignments,
            actor_id=user.id,
            status="active",
            source_version_id=data.expected_draw_version_id,
            redraw_reason=data.reason,
        )
        save_assignments(connection, group_id, assignments)
        connection.execute(
            """
            UPDATE "groups" SET current_draw_version_id = ?, draw_completed = 1, needs_repair = 0
            WHERE id = ?
            """,
            (new_version_id, group_id),
        )
        event_id = record_activity(
            connection, group_id, "draw_redrawn", user.id, draw_version_id=new_version_id
        )
        notify_active_members(
            connection,
            group_id,
            event_id,
            "draw_active",
            f"group:{group_id}:draw:{new_version_id}",
        )
    return DrawResult(group_id=group_id, status="drawn")


@router.get("/{group_id}/draws/pending", response_model=PendingDraw)
def get_pending_draw(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can review a pending draw."
        )
        if exchange_status(group) != "pending_approval":
            raise HTTPException(status_code=404, detail="No draw is awaiting approval.")
        pending = connection.execute(
            """
            SELECT id, status, participant_count, created_at FROM draw_versions
            WHERE group_id = ? AND id = ? AND status = 'pending_approval'
            """,
            (group_id, group["pending_draw_version_id"]),
        ).fetchone()
        if pending is None:
            raise HTTPException(status_code=409, detail="The pending draw is no longer available.")
        return PendingDraw(
            draw_version_id=pending["id"],
            status=pending["status"],
            participant_count=pending["participant_count"],
            created_at=datetime.fromtimestamp(pending["created_at"], timezone.utc),
        )


def candidate_is_current(connection, group, version):
    participants = active_participant_ids(connection, group["id"])
    assignments = version_assignments(connection, group["id"], version["id"])
    return (
        version["roster_revision"] == group["draw_revision"]
        and version["participant_count"] == len(participants)
        and validate_assignment(
            assignments,
            participants,
            matching_pairs(connection, group["id"]),
            directional_pairs=active_directional_pairs(connection, group["id"]),
        )
    )


@router.post("/{group_id}/draws/{draw_version_id}/approve", response_model=DrawResult)
def approve_draw(group_id: GroupID, draw_version_id: GroupID, request: Request, user: CurrentUser):
    failure = None
    result = None
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can approve a draw."
        )
        if exchange_status(group) != "pending_approval" or group["pending_draw_version_id"] != draw_version_id:
            raise HTTPException(status_code=409, detail="This draw is not awaiting approval.")
        version = connection.execute(
            """
            SELECT * FROM draw_versions
            WHERE group_id = ? AND id = ? AND status = 'pending_approval'
            """,
            (group_id, draw_version_id),
        ).fetchone()
        if version is None:
            raise HTTPException(status_code=409, detail="This draw is no longer pending.")
        if not restrictions_finalised(group):
            raise HTTPException(
                status_code=409,
                detail="The organiser must finalise restrictions before approving this recovery draw.",
            )
        if not candidate_is_current(connection, group, version):
            connection.execute(
                "UPDATE draw_versions SET status = 'superseded' WHERE group_id = ? AND id = ?",
                (group_id, draw_version_id),
            )
            connection.execute(
                """
                UPDATE "groups" SET pending_draw_version_id = NULL, current_draw_version_id = NULL,
                    draw_completed = 0, needs_repair = 1
                WHERE id = ?
                """,
                (group_id,),
            )
            event_id = record_activity(
                connection, group_id, "draw_repair_attempted", user.id,
                draw_version_id=draw_version_id,
            )
            revision = connection.execute(
                'SELECT draw_revision FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()["draw_revision"]
            notify_organiser(
                connection,
                group_id,
                event_id,
                "repair_required",
                f"group:{group_id}:repair:{revision}",
            )
            failure = "The pending draw is stale and must be repaired again."
        else:
            assignments = version_assignments(connection, group_id, draw_version_id)
            now = int(utc_now().timestamp())
            connection.execute(
                """
                UPDATE draw_versions SET status = 'active', approved_at = ?
                WHERE group_id = ? AND id = ? AND status = 'pending_approval'
                """,
                (now, group_id, draw_version_id),
            )
            save_assignments(connection, group_id, assignments)
            connection.execute(
                """
                UPDATE "groups" SET current_draw_version_id = ?, pending_draw_version_id = NULL,
                    recovery_source_version_id = NULL, draw_completed = 1, needs_repair = 0,
                    replacement_user_id = NULL
                WHERE id = ?
                """,
                (draw_version_id, group_id),
            )
            connection.execute(
                """
                UPDATE participants SET preferred_recipient_id = NULL, replacement_preparing = 0
                WHERE group_id = ?
                """,
                (group_id,),
            )
            event_id = record_activity(
                connection, group_id, "draw_approved", user.id, draw_version_id=draw_version_id
            )
            notify_active_members(
                connection,
                group_id,
                event_id,
                "draw_active",
                f"group:{group_id}:draw:{draw_version_id}",
            )
            result = DrawResult(group_id=group_id, status="drawn")
    if failure:
        raise HTTPException(status_code=409, detail=failure)
    return result


@router.post("/{group_id}/draws/{draw_version_id}/reject", response_model=DrawResult)
def reject_draw(group_id: GroupID, draw_version_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can reject a draw."
        )
        if exchange_status(group) != "pending_approval" or group["pending_draw_version_id"] != draw_version_id:
            raise HTTPException(status_code=409, detail="This draw is not awaiting approval.")
        result = connection.execute(
            """
            UPDATE draw_versions SET status = 'rejected', rejected_at = ?
            WHERE group_id = ? AND id = ? AND status = 'pending_approval'
            """,
            (int(utc_now().timestamp()), group_id, draw_version_id),
        )
        if not result.rowcount:
            raise HTTPException(status_code=409, detail="This draw is no longer pending.")
        connection.execute(
            """
            UPDATE "groups" SET pending_draw_version_id = NULL, current_draw_version_id = NULL,
                draw_completed = 0, needs_repair = 1
            WHERE id = ?
            """,
            (group_id,),
        )
        event_id = record_activity(
            connection, group_id, "draw_rejected", user.id, draw_version_id=draw_version_id
        )
        notify_organiser(
            connection,
            group_id,
            event_id,
            "repair_required",
            f"group:{group_id}:repair-after-rejection:{draw_version_id}",
        )
    return DrawResult(group_id=group_id, status="needs_repair")


@router.get("/{group_id}/gift-progress/summary", response_model=GiftProgressSummary)
def gift_progress_summary(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        group = organiser_group(
            connection, user.id, group_id, message="Only the organiser can view gift progress totals."
        )
        draw_version_id = group["current_draw_version_id"]
        if exchange_status(group) != "drawn" or connection.execute(
            """
            SELECT 1 FROM draw_versions
            WHERE group_id = ? AND id = ? AND status = 'active'
            """,
            (group_id, draw_version_id),
        ).fetchone() is None:
            raise HTTPException(status_code=409, detail="Gift progress is unavailable without an approved draw.")

        counts = {status: 0 for status in ("planning", "purchased", "wrapped", "ready_to_give")}
        rows = connection.execute(
            """
            SELECT COALESCE(gp.status, 'planning') AS status, COUNT(*) AS count
            FROM draw_version_assignments AS a
            LEFT JOIN gift_progress AS gp
              ON gp.group_id = a.group_id
             AND gp.draw_version_id = a.draw_version_id
             AND gp.giver_id = a.giver_id
             AND gp.recipient_id = a.recipient_id
            WHERE a.group_id = ? AND a.draw_version_id = ?
            GROUP BY COALESCE(gp.status, 'planning')
            """,
            (group_id, draw_version_id),
        ).fetchall()
        for row in rows:
            counts[row["status"]] = row["count"]
    return GiftProgressSummary(
        draw_version_id=draw_version_id,
        total_assignments=sum(counts.values()),
        **counts,
    )


@router.get("/{group_id}/assignment/progress", response_model=GiftProgress)
def get_gift_progress(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        connection.execute("BEGIN")
        group = member_group(connection, user.id, group_id)
        if exchange_status(group) != "drawn":
            raise HTTPException(status_code=409, detail="Gift progress is unavailable without an approved draw.")
        progress = connection.execute(
            """
            SELECT gp.draw_version_id, gp.status FROM gift_progress AS gp
            JOIN draw_version_assignments AS a
              ON a.group_id = gp.group_id AND a.draw_version_id = gp.draw_version_id
             AND a.giver_id = gp.giver_id AND a.recipient_id = gp.recipient_id
            WHERE gp.group_id = ? AND gp.draw_version_id = ? AND gp.giver_id = ?
            """,
            (group_id, group["current_draw_version_id"], group["participant_id"]),
        ).fetchone()
        if progress is None:
            raise HTTPException(status_code=409, detail="Gift progress is unavailable for this assignment.")
        return GiftProgress(**dict(progress))


@router.put("/{group_id}/assignment/progress", response_model=GiftProgress)
def update_gift_progress(
    group_id: GroupID, data: GiftProgressInput, request: Request, user: CurrentUser
):
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = member_group(connection, user.id, group_id)
        if exchange_status(group) != "drawn" or data.draw_version_id != group["current_draw_version_id"]:
            raise HTTPException(status_code=409, detail="Gift progress belongs to a stale or unavailable draw.")
        result = connection.execute(
            """
            UPDATE gift_progress SET status = ?, updated_at = ?
            WHERE group_id = ? AND draw_version_id = ? AND giver_id = ?
            """,
            (
                data.status, int(utc_now().timestamp()), group_id,
                data.draw_version_id, group["participant_id"],
            ),
        )
        if not result.rowcount:
            raise HTTPException(status_code=409, detail="Gift progress is unavailable for this assignment.")
    return GiftProgress(draw_version_id=data.draw_version_id, status=data.status)


@router.get(
    "/{group_id}/assignment",
    response_model=Assignment,
    responses={409: {"description": "The group is waiting for a draw or repair"}},
)
def get_assignment(group_id: GroupID, request: Request, user: CurrentUser):
    """Show only the recipient of the signed-in, active participant."""
    with connect_database(request.app.state.database_path) as connection:
        # Read membership, draw state and the recipient from the same database snapshot.
        connection.execute("BEGIN")
        group = member_group(connection, user.id, group_id)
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

    return Assignment(
        recipient=Recipient(**dict(recipient)),
        budget=budget_amount(group["budget_cents"]),
        exchange_date=group["exchange_date"],
    )


def transfer_organiser(connection, group_id, group, departing_id):
    successor = connection.execute(
        """
        SELECT p.id, p.user_id FROM participants AS p
        WHERE p.group_id = ? AND p.active = 1 AND p.id <> ?
            AND NOT EXISTS (
                SELECT 1 FROM "groups" AS other
                WHERE other.owner_id = p.user_id AND other.name = ?
            )
        ORDER BY p.id LIMIT 1
        """,
        (group_id, departing_id, group["name"]),
    ).fetchone()
    if successor is None:
        raise HTTPException(
            status_code=409, detail="The organiser cannot withdraw without an eligible successor."
        )
    set_group_owner(connection, group_id, group["owner_id"], successor["user_id"], successor["id"])


@router.post("/{group_id}/dropout", response_model=DropoutResult)
def dropout(group_id: GroupID, request: Request, user: CurrentUser, data: DropoutInput | None = None):
    """Withdraw yourself or, as organiser, remove a participant."""
    with connect_database(request.app.state.database_path, write=True) as connection:
        group = connection.execute(
            """
            SELECT g.*,
                   p.id AS participant_id, p.active
            FROM "groups" AS g JOIN participants AS p ON p.group_id = g.id
            WHERE g.id = ? AND p.user_id = ?
            """,
            (group_id, user.id),
        ).fetchone()
        if group is None:
            raise HTTPException(status_code=404, detail="Group not found.")
        ensure_exchange_open(group)

        status = exchange_status(group)
        caller_id = group["participant_id"]
        departing_id = data.participant_id if data and data.participant_id is not None else caller_id
        if departing_id != caller_id and (not group["active"] or group["owner_id"] != user.id):
            raise HTTPException(status_code=403, detail="Only the organiser can remove another participant.")

        departing = connection.execute(
            "SELECT user_id, active FROM participants WHERE group_id = ? AND id = ?",
            (group_id, departing_id),
        ).fetchone()
        if departing is None:
            raise HTTPException(status_code=404, detail="Participant not found in this group.")
        if not departing["active"]:
            return DropoutResult(
                participant_id=departing_id,
                status=status if group["active"] else None,
                outcome="already_withdrawn",
            )
        if departing["user_id"] == group["owner_id"]:
            transfer_organiser(connection, group_id, group, departing_id)

        cancel_pending_requests_for_participant(connection, group_id, departing_id, user.id)
        cancel_redraw_requests_for_participant(connection, group_id, departing_id, user.id)
        repair_method = None
        pending_version_id = None
        previous_version_id = None
        source_version_id = group["recovery_source_version_id"]
        if status == "drawn":
            previous_version_id = group["current_draw_version_id"]
            source_version_id = previous_version_id
            preferences_version_id = previous_version_id
        elif status == "pending_approval":
            previous_version_id = group["pending_draw_version_id"]
            preferences_version_id = previous_version_id
            if source_version_id is None:
                source_version_id = previous_version_id
        elif status == "needs_repair":
            preferences_version_id = source_version_id
        else:
            preferences_version_id = None
        preferences = (
            version_assignments(connection, group_id, preferences_version_id)
            if preferences_version_id is not None
            else {}
        )

        if previous_version_id is not None:
            connection.execute(
                """
                UPDATE draw_versions SET status = 'superseded'
                WHERE group_id = ? AND id = ? AND status IN ('active', 'pending_approval')
                """,
                (group_id, previous_version_id),
            )
            connection.execute(
                """
                UPDATE "groups" SET current_draw_version_id = NULL, pending_draw_version_id = NULL,
                    recovery_source_version_id = ?, draw_completed = 0, needs_repair = 1,
                    draw_revision = draw_revision + 1
                WHERE id = ?
                """,
                (source_version_id, group_id),
            )
            save_assignments(connection, group_id, {})
        else:
            connection.execute(
                """
                UPDATE "groups" SET current_draw_version_id = NULL, pending_draw_version_id = NULL,
                    recovery_source_version_id = ?, draw_completed = 0, needs_repair = ?,
                    draw_revision = draw_revision + 1
                WHERE id = ?
                """,
                (source_version_id, int(status == "needs_repair"), group_id),
            )
            if source_version_id is not None:
                save_assignments(connection, group_id, {})
        connection.execute("UPDATE participants SET active = 0 WHERE id = ?", (departing_id,))
        connection.execute(
            "UPDATE participants SET preferred_recipient_id = NULL, replacement_preparing = 0 WHERE id = ?",
            (departing_id,),
        )
        remaining_participants = active_participant_ids(connection, group_id)
        remaining_ids = set(remaining_participants)
        preferences = {
            giver: recipient
            for giver, recipient in preferences.items()
            if giver in remaining_ids and recipient in remaining_ids
        }
        had_draw = previous_version_id is not None or source_version_id is not None
        if had_draw:
            set_recovery_preferences(connection, group_id, preferences)
        record_activity(connection, group_id, "member_departed", user.id, departing_id)
        if had_draw:
            revision = connection.execute(
                'SELECT draw_revision FROM "groups" WHERE id = ?', (group_id,)
            ).fetchone()["draw_revision"]
            invalidated_event_id = record_activity(
                connection,
                group_id,
                "draw_invalidated",
                user.id,
                draw_version_id=source_version_id or previous_version_id,
            )
            notify_active_members(
                connection,
                group_id,
                invalidated_event_id,
                "draw_invalidated",
                f"group:{group_id}:draw-invalidated:{revision}",
            )
            event_id = record_activity(
                connection,
                group_id,
                "draw_repair_attempted",
                user.id,
                draw_version_id=source_version_id or previous_version_id,
            )
            try:
                repaired = draw_assignments(
                    remaining_participants,
                    matching_pairs(connection, group_id),
                    preferred=preferences,
                    directional_pairs=active_directional_pairs(connection, group_id),
                )
                repair_method = "fresh"
            except (ImpossibleMatchingError, ValueError):
                repaired = {}
            if repair_method == "fresh":
                pending_version_id = create_draw_version(
                    connection,
                    group_id,
                    repaired,
                    actor_id=user.id,
                    status="pending_approval",
                    source_version_id=source_version_id,
                )
                set_recovery_preferences(connection, group_id, repaired)
                connection.execute(
                    """
                    UPDATE "groups" SET pending_draw_version_id = ?, needs_repair = 0
                    WHERE id = ?
                    """,
                    (pending_version_id, group_id),
                )
                pending_event_id = record_activity(
                    connection, group_id, "draw_pending_approval", user.id,
                    draw_version_id=pending_version_id,
                )
                notify_organiser(
                    connection,
                    group_id,
                    pending_event_id,
                    "approval_required",
                    f"group:{group_id}:approval:{pending_version_id}",
                )
            else:
                notify_organiser(
                    connection,
                    group_id,
                    event_id,
                    "repair_required",
                    f"group:{group_id}:repair:{revision}",
                )
    with connect_database(request.app.state.database_path) as connection:
        state = connection.execute(
            'SELECT * FROM "groups" WHERE id = ?', (group_id,)
        ).fetchone()
    return DropoutResult(
        participant_id=departing_id,
        status=exchange_status(state),
        draw_version_id=pending_version_id,
        repair_method=repair_method,
    )
