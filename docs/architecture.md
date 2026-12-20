# Architecture

## Runtime flow

1. A browser loads the React single-page application served by Nginx.
2. The frontend API client sends HTTP requests to the configured API base URL.
3. Nginx proxies API paths to Uvicorn/FastAPI on `127.0.0.1:8000`.
4. FastAPI validates requests, checks bearer JWT sessions and applies application rules.
5. SQLite stores users, exchanges, participants, restrictions, assignments, wishlists, notifications and progress.
6. Profile photos are stored as files and referenced by keys in the database.

## Main backend modules

| Module | Responsibility |
|---|---|
| `main.py` | FastAPI application, routers, health endpoint and reminder scheduler lifecycle |
| `auth.py` | Signup, login, JWT validation and logout |
| `database.py` | SQLite connections, schema initialisation and migrations |
| `groups.py`, `exchanges.py` | Exchange and participant workflows |
| `matching.py` | Secret Santa matching |
| `preferences.py`, `restriction_requests.py` | Wishlists/preferences and restriction workflows |
| `redraw_requests.py`, `exchange_management.py` | Redraw, replacement and exchange management |
| `notifications.py`, `reminder_scheduler.py` | Notifications and scheduled reminders |
| `profiles.py`, `profile_photos.py` | User profiles and photo storage |

## Data and privacy

- Passwords are stored as Argon2 password hashes, not plaintext.
- JWTs are bearer credentials and must be kept private.
- Assignment APIs are participant-scoped; clients should never receive the complete giver-to-recipient mapping.
- Notifications, wishlists and gift progress are account/participant scoped.
- SQLite foreign-key enforcement is enabled by the backend database connection helper.
- Schema migrations are versioned under `backend/migrations/`; the current schema version is 16.

## Deployment topology

The hackathon deployment uses EC2, Nginx, systemd, SQLite and persistent filesystem storage. For the public demo, a Cloudflare Quick Tunnel terminates visitor HTTPS and forwards to the EC2 Nginx listener. The Quick Tunnel hostname is temporary and requires the tunnel process to remain active.

For a long-lived production deployment, use a stable domain and managed TLS/edge configuration, backups, monitoring, restricted origin access and a deliberate database migration/backup strategy.
