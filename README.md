# Robloxie — Secret Santa, Sorted 🎅

Robloxie is a web application for organising Secret Santa exchanges. Organisers create an exchange and invite participants; participants manage wishlists and restrictions, and the application handles draws, private assignments and exchange activity.

This repository contains the **React frontend and FastAPI backend together** so reviewers can understand, run and test the complete application from the default `main` branch.

## Contents

- [What Robloxie does](#what-robloxie-does)
- [Architecture](#architecture)
- [Technology](#technology)
- [Repository layout](#repository-layout)
- [Run locally](#run-locally)
- [Tests and quality checks](#tests-and-quality-checks)
- [API documentation](#api-documentation)
- [AWS deployment](#aws-deployment)
- [Security notes](#security-notes)
- [Team](#team)

## What Robloxie does

The application includes the following workflows and supporting capabilities:

- **Accounts and profiles:** account registration, login, revocable sessions and profile/avatar support.
- **Exchanges:** create an exchange, join with an invitation code, manage participants and exchange settings.
- **Wishlists:** create and manage wishlist items with participant-scoped access.
- **Restrictions:** manage gift-giving restrictions and restriction requests.
- **Secret Santa draw:** generate assignments, reveal each participant's own assignment and retain draw history.
- **Redraw and recovery workflows:** support redraw requests, participant dropout and replacement/recovery operations in the backend.
- **Gift progress:** private gift-preparation progress and exchange summaries.
- **Notifications and reminders:** account-specific notifications, preferences and scheduled reminders.
- **Activity history:** exchange activity and draw-version history.

Feature availability in the UI can differ from backend/API availability. See the frontend screens, backend API contract and QA tests for the implemented scope.

## Architecture

```text
Browser (React)
      |
      | HTTPS
      v
Nginx on AWS EC2
      |                         |
      | static files            | API requests
      v                         v
React production build      FastAPI / Uvicorn
                                |
                                v
                         SQLite database
                         + persistent photos
```

The backend is a FastAPI application. SQLite stores application data; profile photos are stored as files. The backend starts the reminder scheduler as part of its application lifespan.

## Technology

| Layer | Technologies |
|---|---|
| Frontend | React 19, Vite 8, React Router |
| Frontend quality | Oxlint, Node.js test runner, Playwright |
| Backend | Python, FastAPI, Uvicorn, Pydantic |
| Authentication | JWT bearer sessions, Argon2 password hashing |
| Database | SQLite with versioned SQL migrations |
| Deployment | AWS EC2 (Ubuntu), Nginx, systemd |
| HTTPS for the demo | Cloudflare Quick Tunnel (temporary hostname) |

## Repository layout

```text
Robloxie/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── context/
│   │   ├── hooks/
│   │   ├── pages/
│   │   ├── services/
│   │   └── utils/
│   ├── public/
│   ├── qa/
│   │   └── tests/
│   ├── package.json
│   └── vite.config.js
├── backend/
│   ├── main.py
│   ├── auth.py
│   ├── database.py
│   ├── schema.sql
│   ├── migrations/
│   ├── events/
│   ├── requirements.txt
│   ├── API_CONTRACT.md
│   └── test_*.py
├── docs/
│   ├── architecture.md
│   └── aws-deployment.md
├── .gitignore
└── README.md
```

Runtime databases, signing keys, virtual environments, dependency folders and environment files must remain local and are excluded by `.gitignore`.

## Run locally

### Prerequisites

- Python 3.11 or newer
- Node.js 22 LTS (Vite 8 requires a modern Node.js release)
- npm

### 1. Clone the repository

```bash
git clone https://github.com/sasmita208/Robloxie.git
cd Robloxie
```

### 2. Set up the backend

From the repository root:

```bash
python -m venv .venv
```

Activate the environment:

**Windows PowerShell**
```powershell
.\.venv\Scripts\Activate.ps1
```

**macOS / Linux**
```bash
source .venv/bin/activate
```

Install dependencies:

```bash
python -m pip install --upgrade pip
python -m pip install -r backend/requirements.txt
```

Generate a local JWT signing key once. Do not commit this file:

```bash
python -c "from pathlib import Path; from secrets import token_hex; p=Path('backend/secrets/jwt.key'); p.parent.mkdir(parents=True, exist_ok=True); p.write_text(token_hex(32), encoding='ascii'); p.chmod(0o600)"
```

Start the API from the repository root:

```bash
python -m uvicorn backend.main:app --host 127.0.0.1 --port 8000
```

The backend initialises/updates the SQLite schema on startup. The current schema version is **16**. The local database is created at `backend/secret_santa.sqlite3`; keep it out of version control.

Health check:

```text
http://127.0.0.1:8000/health
```

### 3. Set up the frontend

In a second terminal:

```bash
cd frontend
npm ci
```

Create `.env.local` in the `frontend/` directory:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
```

Start the development server:

```bash
npm run dev
```

Open the local URL printed by Vite (normally `http://localhost:5173`).

For a production build:

```bash
npm run lint
npm run build
```

The build output is written to `frontend/dist/`. The API base URL is embedded at build time; rebuild after changing `VITE_API_BASE_URL`.

## Tests and quality checks

### Backend

From the repository root with the backend virtual environment active:

```bash
python -m unittest discover -s backend -v
```

The backend tests use isolated/temporary test data. See [backend/README.md](backend/README.md) for focused test commands and coverage notes.

### Frontend

From `frontend/`:

```bash
npm run lint
npm run test:auth
npm run test:exchanges
npm run test:wishlists
npm run test:restrictions
npm run test:notifications
npm run test:recovery
npm run build
```

Playwright end-to-end tests are available through:

```bash
npm run test:e2e
```

See [frontend/qa/README.md](frontend/qa/README.md) for browser-test setup and individual suites.

## API documentation

- Interactive OpenAPI UI (when the backend is running): `http://127.0.0.1:8000/docs`
- OpenAPI JSON: `http://127.0.0.1:8000/openapi.json`
- Detailed endpoint contract: [backend/API_CONTRACT.md](backend/API_CONTRACT.md)

The API uses bearer JWT authentication for protected operations. Do not share access tokens or production signing keys.

## AWS deployment

The hackathon demonstration deployment runs the application on an AWS EC2 instance in the Asia Pacific (Mumbai) region:

- **Compute:** Amazon EC2 running Ubuntu.
- **Application server:** FastAPI/Uvicorn managed by systemd.
- **Web server/reverse proxy:** Nginx serves the React production build and proxies API routes to FastAPI on localhost.
- **Database:** SQLite on persistent EC2 block storage.
- **Profile photos:** persistent filesystem directory.
- **Demo HTTPS:** Cloudflare Quick Tunnel in front of the EC2 Nginx origin.

The backend health endpoint returns `{"status":"ok","database":"ok"}` when the application and database are healthy.

**Demo-hosting note:** Cloudflare Quick Tunnels provide temporary `trycloudflare.com` hostnames. The tunnel process must remain running and the hostname can change when a new quick tunnel is started. The application backend and frontend files are hosted on EC2; the Quick Tunnel supplies temporary public HTTPS access. This is a hackathon/demo arrangement, not a permanent domain-based production edge configuration.

See [docs/aws-deployment.md](docs/aws-deployment.md) and [docs/architecture.md](docs/architecture.md) for more detail.

## Security notes

- Never commit `.env` files, JWT signing keys, SSH private keys, access tokens, local SQLite databases or uploaded private data.
- Use a unique, securely generated JWT signing key per deployment.
- Keep the database and uploaded files on persistent storage outside the source checkout.
- Restrict SSH access to trusted IP addresses. Do not expose the Uvicorn port directly to the public internet.
- Use HTTPS for real user accounts and credentials.
- Secret Santa assignments and account-specific API responses are private; do not cache authenticated API responses at a shared proxy/CDN.
- Use test accounts and non-sensitive data for public demonstrations.

## Team

Built by the Robloxie team:

- **Sasmita Sahu** — backend development, API integration and AWS deployment.
- **Aditi Mishra** — frontend development, UI/UX, frontend integration and QA.

## Project

**Robloxie — Secret Santa, Sorted.** 🎄
