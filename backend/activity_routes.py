"""Read the active exchange activity feed."""

from datetime import datetime, timezone

from fastapi import APIRouter, Request
from pydantic import BaseModel

from backend.database import connect_database
from backend.groups import CurrentUser, GroupID, member_group


router = APIRouter(prefix="/groups", tags=["Activity"])


class ActivityEvent(BaseModel):
    id: int
    type: str
    actor_id: str | None
    actor_name: str | None
    participant_id: int | None
    participant_name: str | None
    created_at: datetime
    draw_version_id: int | None


@router.get("/{group_id}/activity", response_model=list[ActivityEvent])
def get_activity(group_id: GroupID, request: Request, user: CurrentUser):
    with connect_database(request.app.state.database_path) as connection:
        member_group(connection, user.id, group_id)
        rows = connection.execute(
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
        )
        return [
            ActivityEvent(
                **{
                    **dict(row),
                    "created_at": datetime.fromtimestamp(row["created_at"], timezone.utc),
                }
            )
            for row in rows
        ]
