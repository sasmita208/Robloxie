"""Validation for dates, budgets and deadlines shared by group create and edit."""

from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import HTTPException
from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field, StringConstraints


def calendar_date(value):
    if isinstance(value, str):
        try:
            parsed = date.fromisoformat(value)
        except ValueError:
            pass
        else:
            if parsed.isoformat() == value:
                return parsed
    raise ValueError("Use a valid calendar date in YYYY-MM-DD format.")


def exchange_time_zone(value):
    try:
        ZoneInfo(value)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError("Use a valid IANA time zone such as UTC or Asia/Kolkata.") from None
    return value


CalendarDate = Annotated[date, BeforeValidator(calendar_date)]
TimeZone = Annotated[str, StringConstraints(max_length=100), AfterValidator(exchange_time_zone)]
GroupName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=240)]
Budget = Annotated[Decimal, Field(gt=0, max_digits=8, decimal_places=2)]
Currency = Literal["INR", "USD", "GBP", "EUR", "AUD"]


class GroupInput(BaseModel):
    model_config = ConfigDict(extra="forbid")


class GroupSettings(GroupInput):
    name: GroupName | None = None
    description: Description | None = None
    budget: Budget | None = None
    currency: Currency | None = None
    exchange_date: CalendarDate | None = None
    time_zone: TimeZone = "UTC"
    wishlist_deadline: CalendarDate | None = None
    gift_preparation_deadline: CalendarDate | None = None
    restrictions_deadline: CalendarDate | None = None
    draw_deadline: CalendarDate | None = None


def utc_now():
    return datetime.now(timezone.utc)


def validate_deadlines(settings):
    event = settings["exchange_date"]
    draw = settings["draw_deadline"]
    dates = [
        settings[key]
        for key in (
            "wishlist_deadline",
            "gift_preparation_deadline",
            "restrictions_deadline",
            "draw_deadline",
        )
    ]
    if any(deadline and (not event or deadline > event) for deadline in dates):
        raise HTTPException(status_code=422, detail="Deadlines must be on or before the exchange date.")
    if draw and any(deadline and deadline > draw for deadline in dates[:-1]):
        raise HTTPException(
            status_code=422,
            detail="Preference deadlines cannot follow the draw deadline.",
        )


def enforce_deadline(group, field, label):
    deadline = group[field]
    if deadline and utc_now().astimezone(ZoneInfo(group["time_zone"])).date().isoformat() > deadline:
        raise HTTPException(status_code=409, detail=f"The {label} deadline has passed.")


def default_invitation_expiry():
    return int((utc_now() + timedelta(days=7)).timestamp())


def invitation_status(group):
    if group["archived_at"] is not None or group["invitation_revoked_at"] is not None:
        return "revoked"
    expires_at = group["invitation_expires_at"]
    if expires_at is not None and expires_at <= utc_now().timestamp():
        return "expired"
    return "active"
