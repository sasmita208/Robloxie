# 🎅 Robloxie

### Secret Santa, Sorted.

Robloxie is a Christmas-themed Secret Santa and wishlist application that makes organising gift exchanges easier, more personal, and more fun.

Whether you're planning a Secret Santa with friends, family, or teammates, Robloxie helps bring everything together in one place — from creating exchanges and sharing wishlists to managing restrictions and organising gift assignments.

**Bringing people together, one surprise gift at a time. 🎄**

---

## ✨ Features

- **Create and join exchanges** — Set up a Secret Santa exchange or join one using a unique invite code.
- **Wishlist management** — Create and manage gift wishlists within exchanges.
- **Participant management** — Manage exchange participants and organiser controls.
- **Restriction management** — Create, request, review, and manage gift-giving restrictions.
- **Secret Santa assignments** — Organise gift assignments and redraw workflows.
- **Notifications** — Keep participants informed about important exchange activity.
- **Exchange recovery** — Support participant departures, organiser succession, and exchange recovery workflows.
- **Festive experience** — A Christmas-inspired interface designed to make the experience enjoyable and intuitive.

---

## 🛠️ Technology Stack

| Category | Technologies |
|---|---|
| Frontend | React 19 |
| Build Tool | Vite |
| Routing | React Router |
| Testing | Node.js Test Runner, Playwright |
| Linting | Oxlint |
| Backend | FastAPI, Python |
| Database | SQLite |
| Version Control | Git, GitHub |
| Cloud | AWS *(deployment details to be added)* |

---

## 📁 Project Structure

```text
Robloxie/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── services/
│   │   └── hooks/
│   ├── qa/
│   ├── package.json
│   ├── playwright.config.js
│   └── vite.config.js
├── test-results/
└── README.md
```

---

## 🚀 Getting Started

### Prerequisites

- Node.js
- npm
- Python (for the backend, when running it locally)

### 1. Clone the repository

```bash
git clone https://github.com/sasmita208/Robloxie.git
cd Robloxie
```

### 2. Set up the frontend

```bash
cd frontend
npm install
```

### 3. Configure the backend URL

The frontend API client uses `http://127.0.0.1:8000` by default.

To use another backend URL, create a `.env.local` file inside the `frontend/` directory:

```env
VITE_API_BASE_URL=http://127.0.0.1:8000
```

### 4. Start the frontend

```bash
npm run dev
```

Open the local URL shown in your terminal, usually:

```text
http://localhost:5173
```

### 5. Build for production

```bash
npm run build
```

To preview the production build:

```bash
npm run preview
```

---

## 🧪 Testing

Robloxie includes automated tests covering important application workflows.

### Service tests

```bash
npm run test:auth
npm run test:exchanges
npm run test:wishlists
npm run test:restrictions
npm run test:notifications
npm run test:recovery
```

### End-to-end tests

Run the complete Playwright test suite:

```bash
npm run test:e2e
```

### Linting

```bash
npm run lint
```

---

## 🔐 Development Notes

Some frontend functionality supports browser-local demo behaviour. Demo authentication and frontend-generated draw assignments should not be treated as production-secure authentication or a secure production draw system.

Production behaviour depends on the backend integration and deployed services.

---

## ☁️ AWS & Deployment

Robloxie is being developed with cloud deployment in mind, with AWS forming part of the project infrastructure.

The final deployment architecture, AWS services used, and deployment instructions will be documented here.

---

## 👥 Team

Built with ❤️ by:

**Aditi Mishra**
- Frontend development and UI/UX
- Frontend–backend integration
- Application workflows and feature implementation
- End-to-end testing and quality assurance

**Sishu**
- Backend development
- API implementation
- Backend integration 
- AWS deployment

---

## 🎄 Our Goal

To make Secret Santa exchanges easier to organise, more enjoyable to participate in, and a little more magical.

**Robloxie — Secret Santa, Sorted.**