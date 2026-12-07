# Gokula Krishna College of Engineering
## Examination Cell Automation System

An enterprise-grade examination cell management and automated seating allocation system engineered for **Gokula Krishna College of Engineering (GKCE)**. 

Features deterministic multi-branch cross-pairing algorithms, physical 2D hall seating floorplans, institutional printable rosters and door notices, automated hall supervisor duty assignment, and sandboxed role-based access for Administrators, Faculty Invigilators, and Candidates.

---

## 🏛️ System Architecture

```
gkce22/
├── backend/                       # FastAPI (Python 3.10+) Backend
│   ├── app/
│   │   ├── algorithms/            # SeatingEngine with multi-branch mixing
│   │   ├── api/v1/endpoints/      # REST API endpoints (exams, rooms, seating, etc.)
│   │   ├── core/                  # Security, JWT tokens, config & CORS
│   │   ├── db/                    # SQLAlchemy models & Neon/SQLite session
│   │   └── models/                # Academic, Infrastructure, Exam, & Seating ORM models
│   ├── tests/                     # 25 Automated Pytest Test Cases
│   ├── reset_and_import_rooms.py  # 22 Physical Examination Halls Seed Script
│   ├── requirements.txt           # Python dependencies
│   └── run.py                     # Local ASGI server launcher
│
├── frontend/                      # Next.js 16 (App Router + Turbopack) Frontend
│   ├── src/
│   │   ├── app/                   # App Router pages (Root, Invigilator, Student, Auth)
│   │   │   ├── root/              # Admin Control Center (Dashboard, Allocation, Rooms)
│   │   │   ├── invigilator/       # Faculty duty sandbox & attendance scanner
│   │   │   └── student/           # Candidate hall ticket & desk finder
│   │   ├── components/            # UI Bento Grid, RoomSeatingGrid, Navbar, Sidebar
│   │   ├── context/               # AuthContext & Session management
│   │   └── lib/                   # API client & data mappers
│   ├── package.json               # Node.js dependencies
│   └── vercel.json                # Vercel deployment configuration
│
├── render.yaml                    # Render Blueprint Infrastructure Configuration
└── README.md                      # Deployment & Project Documentation
```

---

## 🚀 Cloud Deployment Guide

The application is architected for zero-downtime decoupled deployment:
- **Backend**: Hosted on **Render** (FastAPI Web Service + Neon Serverless PostgreSQL / Render PostgreSQL).
- **Frontend**: Hosted on **Vercel** (Next.js 16 edge / serverless platform).

---

### 1. Render Deployment Settings (FastAPI Backend)

You can deploy the backend using either **Render Blueprints (Automated via `render.yaml`)** or **Manual Web Service Creation**.

#### Option A: One-Click Blueprint Deployment (Recommended)
1. Fork or push this repository to GitHub.
2. Log in to your [Render Dashboard](https://dashboard.render.com).
3. Click **New +** → **Blueprint**.
4. Connect this repository (`exam-cell-automation`).
5. Render will automatically detect [`render.yaml`](./render.yaml) and configure the web service:
   - **Service Name**: `gkce-exam-cell-backend`
   - **Runtime**: `Python`
   - **Root Directory**: `backend`
   - **Build Command**: `pip install -r requirements.txt`
   - **Start Command**: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path**: `/health`
6. Supply the required environment variables when prompted and click **Apply**.

---

#### Option B: Manual Web Service Setup on Render
1. On the Render Dashboard, click **New +** → **Web Service**.
2. Connect your GitHub repository.
3. Configure the following service settings:

| Setting | Value |
| :--- | :--- |
| **Name** | `gkce-exam-cell-backend` |
| **Region** | Singapore (`ap-southeast-1`) or Oregon (`us-west-1`) |
| **Branch** | `main` |
| **Root Directory** | `backend` *(CRITICAL)* |
| **Runtime** | `Python 3` |
| **Build Command** | `pip install -r requirements.txt` |
| **Start Command** | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| **Plan Type** | `Free` (or `Starter` for no cold starts) |

4. Under **Advanced Settings**:
   - **Health Check Path**: `/health`
   - **Auto-Deploy**: `Yes`

5. Add the following **Environment Variables** in Render:

| Variable Name | Required | Example / Recommended Value | Description |
| :--- | :---: | :--- | :--- |
| `PYTHON_VERSION` | Yes | `3.11.9` | Python runtime version |
| `ENVIRONMENT` | Yes | `production` | Deployment mode |
| `DATABASE_URL` | Yes | `postgresql://user:pass@ep-xyz.neon.tech/gkcedb?sslmode=require` | Connection string for Neon PostgreSQL |
| `GKCE_JWT_SECRET` | Yes | *Click "Generate" on Render or paste a 32+ byte string* | Cryptographic key for signing JWTs |
| `BACKEND_CORS_ORIGINS` | Yes | `https://gkce-exam-cell.vercel.app,http://localhost:3000` | Comma-separated list of allowed frontend URLs |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | Optional | `1440` | Token expiration in minutes (default 24h) |

> [!NOTE]
> On the first startup, FastAPI's `lifespan` handler automatically initializes all tables and seeds the database. To seed the 22 physical examination halls into PostgreSQL, run:
> ```bash
> python reset_and_import_rooms.py
> ```
> in the Render Shell or locally targeting your `DATABASE_URL`.

> [!WARNING]
> **Single-Worker In-Memory Cache Constraint**: The backend uses a process-local in-memory TTL cache (`_STORE` in `backend/app/core/cache.py`). Run Uvicorn as a single worker process (the default `uvicorn app.main:app ...` without `--workers > 1`). Scaling to `--workers > 1` or multiple backend instances requires replacing `_STORE` with a shared cache (such as Redis) or disabling per-process caching so invalidations stay consistent across workers.

---

### 2. Vercel Deployment Settings (Next.js Frontend)

1. Log in to [Vercel](https://vercel.com).
2. Click **Add New...** → **Project**.
3. Import your GitHub repository (`exam-cell-automation`).
4. In the **Configure Project** screen, configure the following:

| Setting | Value |
| :--- | :--- |
| **Project Name** | `gkce-exam-cell` |
| **Framework Preset** | `Next.js` |
| **Root Directory** | Click **Edit** → select `frontend` *(CRITICAL)* |
| **Build Command** | `npm run build` *(default)* |
| **Output Directory** | `.next` *(default)* |
| **Install Command** | `npm install` *(default)* |

5. Under **Environment Variables**, add:

| Variable Name | Environment | Value | Description |
| :--- | :---: | :--- | :--- |
| `NEXT_PUBLIC_API_URL` | Production, Preview, Dev | `https://gkce-exam-cell-backend.onrender.com/api/v1` | URL of your deployed Render backend |

6. Click **Deploy**. Vercel will build and launch the frontend at `https://<your-project>.vercel.app`.

> [!IMPORTANT]
> Once your Vercel deployment URL is generated (e.g. `https://gkce-exam-cell.vercel.app`), go back to your **Render Backend Environment Variables** and add this exact URL into `BACKEND_CORS_ORIGINS`.

---

## 💻 Local Development Setup

### Prerequisites
- Python 3.10 or higher
- Node.js 18.17 or higher
- Git

### 1. Clone Repository
```bash
git clone https://github.com/chakrichitteti24-afk/exam-cell-automation.git
cd exam-cell-automation
```

### 2. Backend Setup
```bash
cd backend

# Create and activate virtual environment
python -m venv venv
# Windows:
.\venv\Scripts\activate
# Linux/macOS:
source venv/bin/activate

# Install dependencies
pip install -r requirements.txt

# Run backend development server (defaults to SQLite gkce_exam_cell.db)
python run.py
```
Backend will be live at `http://127.0.0.1:8000` with interactive Swagger docs at `http://127.0.0.1:8000/docs`.

### 3. Frontend Setup
```bash
cd ../frontend

# Install dependencies
npm install

# Start development server
npm run dev
```
Frontend will be live at `http://localhost:3000`.

### 4. Running Backend Test Suite
```bash
cd backend
python -m pytest
```
All 25 test cases validate RBAC sandboxing, branch-mixing compliance, and examination regulation integrity.

---

## 👥 Default Demo Credentials

| Role | Username / Identifier | Default Password | Access Scope |
| :--- | :--- | :--- | :--- |
| **Root Administrator** | `root@gkce.edu.in` (or `root@gkce.eduin`, `root`) | `gkce@1234` | Full Exam Cell Control: Scheduling, Hall Architecture, Seating Allocation, Reports |
| **Faculty Invigilator** | `prof.sharma@gkce.edu.in` | `Faculty@123` | Sandboxed to assigned hall: 2D Attendance radar & student verification |
| **Student (Candidate)** | `22GK1A0501` | `Student@123` | Hall Ticket, Digital Desk Slip, & Room/Bench navigation |

---

## 🏢 GKCE Campus Hall Architecture

The system models **22 unique physical examination halls** (528 physical benches, 1,056 total dual seats):
- **1st B.Tech Halls**: `001`, `002`, `003`, `004`, `005`, `006`, `007` (Block A)
- **2nd B.Tech - 4th B.Tech / PG Halls**: `101`–`110`, `211`–`213`, `AV-1`, `AV-2` (Block B & Block C)

Each room supports:
- **Mid Examinations (MID)**: 2 candidates per bench (Dual-Seater • 48 students/hall) with cross-branch pairing.
- **Semester Examinations (SEM)**: 1 candidate per bench (Single-Seater • 24 students/hall) with adjacent buffer isolation.
- **Physical 2D Floor Plan Canvas**: Interactive CAD blackboard, entrance door orientation, column aisle flow, and institutional print preview.

---

## 🔒 Security & Standards Compliance
- **OWASP Top 10 A01**: Strict role-based sandboxing on all seating matrices and attendance endpoints.
- **OWASP Top 10 A03**: CSV formula neutralization protecting exported student roster files.
- **OWASP Top 10 A05**: Strict HTTP response headers (`X-Frame-Options: DENY`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`).
- **OWASP Top 10 A09**: Audit logging on all state-altering POST/PUT/DELETE operations.
