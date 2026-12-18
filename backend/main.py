"""Run the local Secret Santa API."""

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from backend.auth import JWT_SECRET_PATH, load_jwt_secret, router
from backend.activity_routes import router as activity_router
from backend.database import DATABASE_PATH, database_is_ready, initialize_database
from backend.exchanges import router as exchanges_router
from backend.exchange_management import router as exchange_management_router
from backend.groups import router as groups_router
from backend.notifications import router as notifications_router
from backend.preferences import router as preferences_router
from backend.profile_photos import AvatarUploadLimit
from backend.profiles import router as profiles_router
from backend.reminder_scheduler import run_reminder_scheduler
from backend.redraw_requests import router as redraw_requests_router
from backend.restriction_requests import router as restriction_requests_router


def create_app(database_path=DATABASE_PATH, jwt_secret_path=JWT_SECRET_PATH, *, photo_directory=None):
    """Build the API with local defaults or isolated files for tests."""
    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.jwt_secret = load_jwt_secret(jwt_secret_path)
        initialize_database(database_path)
        stop_event = asyncio.Event()
        scheduler = asyncio.create_task(
            run_reminder_scheduler(database_path, stop_event),
            name="secret-santa-reminder-scheduler",
        )
        app.state.reminder_scheduler_stop = stop_event
        app.state.reminder_scheduler_task = scheduler
        try:
            yield
        finally:
            stop_event.set()
            await scheduler

    app = FastAPI(title="Robloxie Secret Santa API", lifespan=lifespan)
    app.state.database_path = database_path
    app.state.photo_directory = photo_directory or jwt_secret_path.parent / "profile_photos"
    app.add_middleware(AvatarUploadLimit)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:5173"],
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def prevent_response_caching(request: Request, call_next):
        # Profiles, invitation codes, wishlists and assignments are account-specific.
        response = await call_next(request)
        response.headers["Cache-Control"] = "no-store"
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request: Request, error: RequestValidationError):
        # FastAPI normally includes the submitted value in validation errors.
        details = [
            {"loc": issue["loc"], "msg": issue["msg"], "type": issue["type"]}
            for issue in error.errors()
        ]
        return JSONResponse(status_code=422, content={"detail": details})

    @app.get("/health", responses={503: {"description": "SQLite is unavailable"}})
    def health():
        """Check that the API can read its SQLite database."""
        if database_is_ready(database_path):
            return {"status": "ok", "database": "ok"}
        return JSONResponse(
            status_code=503,
            content={"status": "unavailable", "database": "unavailable"},
        )

    app.include_router(router)
    app.include_router(profiles_router)
    app.include_router(exchange_management_router)
    app.include_router(activity_router)
    app.include_router(groups_router)
    app.include_router(preferences_router)
    app.include_router(restriction_requests_router)
    app.include_router(redraw_requests_router)
    app.include_router(exchanges_router)
    app.include_router(notifications_router)
    return app


app = create_app()
