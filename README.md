# Meeting Assistant (AI Meeting Intelligence Platform)

An AI-powered, single-user portfolio Meeting Intelligence Platform that transforms uploaded meeting audio recordings into timestamped transcripts, multi-perspective structured summaries, persistent action items, cross-meeting analytics, exports (PDF, DOCX, CSV), and grounded follow-up emails.

---

## 1. Project Overview & Major Features

- **Audio Upload & Security Validation:** Supports `.mp3`, `.wav`, and `.m4a` files up to **25 MB** with extension, MIME type, and magic-byte signature validation, UUID-prefixed server storage filenames, HTTP byte-range audio streaming (`206` / `416`), and rate limiting (`429`).
- **Speech-to-Text Transcription:** Transcribes meeting audio via Groq Whisper (`whisper-large-v3-turbo`) and persists timestamped transcript segments in SQLite with audio click-to-seek playback.
- **Multi-Perspective Structured AI Summaries:** Uses Groq LLM (`openai/gpt-oss-120b`) with Pydantic schema validation across four perspectives (**Executive**, **Technical**, **Business**, **Academic**) plus conservative transcript-anchored proper-noun spelling reconciliation.
- **Persistent Action Item Management:** Extracts tasks with `assignee`, `priority`, `deadline`, and completion status; supports inline creation, editing, deletion, filtering, and cross-meeting management (**All Action Items**).
- **Meeting Analytics Dashboard & Task Insights:** SQL-aggregated completion rates, status/priority distributions, daily activity, and `Asia/Kolkata` timezone-aware deadline classification (`overdue`, `due_today`, `upcoming`, `none`).
- **Professional Exports & Follow-up Emails:** Generates Unicode-safe ReportLab PDF reports, editable `.docx` Word documents, UTF-8 BOM `.csv` task exports, and grounded AI follow-up email drafts.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 18, Vite 5, Tailwind CSS 3, `lucide-react`, `react-markdown`, Nginx 1.27 |
| **Backend** | Python 3.12, Flask 3.1, Flask-SQLAlchemy, Flask-CORS, Flask-Limiter, Pydantic v2, Gunicorn |
| **Database** | SQLite (with idempotent SQL schema migrations) |
| **AI Services** | Groq Whisper (`whisper-large-v3-turbo`) & Groq Chat Completions (`openai/gpt-oss-120b`) |
| **Document Exports** | ReportLab (PDF), `python-docx` (DOCX), Python `csv` (UTF-8 BOM CSV) |
| **CI/CD & Containers** | Docker, Docker Compose, GitHub Actions |

---

## 3. Prerequisites

### For Local Development (Without Docker)
- **Python 3.12+** and `pip`
- **Node.js 22+** (or 18+) and `npm`
- **Groq API Key** from [Groq Console](https://console.groq.com/keys)

### For Docker Deployment
- **Docker Engine / Docker Desktop** with **Docker Compose v2+**
- **Groq API Key** from [Groq Console](https://console.groq.com/keys)

---

## 4. Local Development Setup (Without Docker)

### Windows PowerShell

1. **Create and activate the backend virtual environment:**
   ```powershell
   cd backend
   python -m venv venv
   .\venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

2. **Configure backend environment variables:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `backend\.env` and set your real `GROQ_API_KEY`.

3. **Start the Flask backend (`http://localhost:5000`):**
   ```powershell
   python app.py
   ```

4. **In a second terminal, install frontend dependencies and start Vite (`http://localhost:3000`):**
   ```powershell
   cd frontend
   Copy-Item .env.example .env
   npm ci
   npm run dev
   ```

### macOS / Linux

```bash
cd backend && python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
cp .env.example .env   # add your GROQ_API_KEY
python app.py
```

In a second terminal:
```bash
cd frontend && cp .env.example .env && npm ci && npm run dev
```

---

## 5. Docker-Based Setup

In Docker Compose, the **Nginx** frontend container serves the built React app on port `3000` and reverse-proxies `/api/*` requests over the internal Docker bridge network to the **Gunicorn/Flask** backend container (`backend:5000`). Both containers run as non-root users (`appuser` and `nginx`).

1. **Create the root `.env` file from template (Windows PowerShell):**
   ```powershell
   Copy-Item .env.example .env
   ```
   Edit `.env` at the repository root and set `GROQ_API_KEY`.

2. **Build and start containers:**
   ```powershell
   docker compose up -d --build
   ```

3. **Verify container health:**
   ```powershell
   docker compose ps
   curl http://localhost:3000/api/health
   ```

4. Open **http://localhost:3000** in your browser.

---

## 6. Environment Variable Configuration

### Backend-Only Variables (Private — Never Baked into Frontend Builds)

| Variable | Default | Purpose |
|---|---|---|
| `GROQ_API_KEY` | *(empty placeholder)* | Groq API key for transcription, summarization, and follow-up email generation. |
| `REQUIRE_GROQ_KEY` | `false` | If `true`, prevents backend startup when `GROQ_API_KEY` is missing or placeholder. |
| `FLASK_DEBUG` | `false` | Keep `false` in production; debug mode is disabled by default regardless of `FLASK_ENV`. |
| `LOG_LEVEL` | `INFO` | Python logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`, `CRITICAL`). |
| `APP_TIMEZONE` | `Asia/Kolkata` | IANA timezone used for deadline status classification (`overdue`, `due_today`, `upcoming`). |
| `CORS_ORIGINS` | `http://localhost:3000,http://127.0.0.1:3000` | Comma-separated allowed browser origins (`*` wildcards are rejected). |
| `DATABASE_URL` | `sqlite:///meetings.db` *(Compose overrides to `/app/data/db/meetings.db`)* | SQLAlchemy database URI. |
| `UPLOAD_FOLDER` | `uploads` *(Compose overrides to `/app/data/uploads`)* | Directory for server-generated uploaded audio files. |
| `MAX_UPLOAD_BYTES` | `26214400` | Maximum audio upload size in bytes (25 MB). |
| `RATELIMIT_ENABLED` | `true` | Enables Flask-Limiter request throttling. |
| `RATELIMIT_STORAGE_URI` | `memory://` | Storage backend for Flask-Limiter (`memory://` for single-worker deployment). |
| `RATE_LIMIT_DEFAULT` / `_UPLOAD` / `_TRANSCRIBE` / `_SUMMARIZE` / `_FOLLOWUP_EMAIL` | `120` / `15` / `10` / `15` / `15 per minute` | Per-route rate limits returning HTTP `429` JSON. |

### Frontend Build-Time & Compose Variables (Public — Safe for Static Bundles)

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_URL` | `http://localhost:5000` *(Compose build arg sets empty `""`)* | Empty `""` uses same-origin `/api/*` via Nginx; set `https://YOUR-RENDER-SERVICE.onrender.com` on Netlify. Never put secrets in `VITE_*`. |
| `VITE_API_TIMEOUT_MS` | `75000` | Default HTTP request timeout in milliseconds (tolerates Render Free cold starts). |
| `FRONTEND_PORT` | `3000` | Host port mapped to the frontend Nginx container (`:8080`). |

---

## 7. Starting, Stopping & Rebuilding Containers

```powershell
# Start existing containers in detached mode
docker compose up -d

# Stop containers while preserving persistent SQLite and upload volumes
docker compose down

# View live structured backend & Nginx logs
docker compose logs -f
```

> **Important:** Never run `docker compose down -v` unless you intentionally want to wipe all stored meetings, transcripts, action items, and uploaded audio files.

---

## 8. Rebuilding Containers After Code Changes

```powershell
docker compose build --no-cache
docker compose up -d
```

Named Docker volumes (`meeting_summarizer_db_data` and `meeting_summarizer_uploads_data`) persist across `docker compose down`, image rebuilds, and container recreations.

---

## 9. How SQLite & Uploaded Audio Persistence Work

- **Backend Image Hygiene:** `backend/.dockerignore` and `.dockerignore` ensure `.env`, `venv/`, `backups/`, `instance/`, `uploads/`, and `*.db` are **never copied** into Docker images.
- **Persistent Docker Volumes:**
  - `meeting_summarizer_db_data` mounts at `/app/data/db` (`DATABASE_URL=sqlite:////app/data/db/meetings.db`).
  - `meeting_summarizer_uploads_data` mounts at `/app/data/uploads` (`UPLOAD_FOLDER=/app/data/uploads`).
- **Safe Startup Migrations:** `run_schema_migrations()` runs idempotent schema checks on startup (`CREATE TABLE IF NOT EXISTS`, `schema_migrations` tracking) without overwriting or dropping existing records.
- **Gunicorn Concurrency Note:** The backend container intentionally runs `--workers 1 --threads 4` so SQLite writes stay lock-safe and `memory://` rate-limit buckets are shared consistently across all requests.

---

## 10. Database Backup and Restore Commands

### Backup (Windows PowerShell)

```powershell
New-Item -ItemType Directory -Force -Path .\backups | Out-Null
$stamp = Get-Date -Format "yyyyMMdd_HHmmss"

# Consistent online SQLite backup (safe while container is running)
docker compose exec -T backend python -c "import sqlite3; src = sqlite3.connect('/app/data/db/meetings.db'); dst = sqlite3.connect('/tmp/meetings_backup.db'); src.backup(dst); dst.close(); src.close()"
docker compose cp backend:/tmp/meetings_backup.db ".\backups\meetings_$stamp.db"
docker compose exec -T backend rm -f /tmp/meetings_backup.db

# Backup uploaded audio volume into a compressed archive
docker run --rm -v meeting_summarizer_uploads_data:/data -v "${PWD}\backups:/backup" alpine tar czf "/backup/uploads_$stamp.tar.gz" -C /data .
```

### Restore (Windows PowerShell)

```powershell
# Stop writes before replacing SQLite database and uploads
docker compose stop backend

docker run --rm -v meeting_summarizer_db_data:/db -v "${PWD}\backups:/backup" alpine sh -c "cp /backup/meetings_YYYYMMDD_HHMMSS.db /db/meetings.db && chown 10001:10001 /db/meetings.db"
docker run --rm -v meeting_summarizer_uploads_data:/uploads -v "${PWD}\backups:/backup" alpine sh -c "rm -rf /uploads/* && tar xzf /backup/uploads_YYYYMMDD_HHMMSS.tar.gz -C /uploads && chown -R 10001:10001 /uploads"

docker compose start backend
```

---

## 11. Running Automated Tests

### Backend Tests (Mocked Groq APIs)

```powershell
.\backend\venv\Scripts\python.exe -B -c "import ast, pathlib; [ast.parse(p.read_text(encoding='utf-8')) for p in pathlib.Path('backend').rglob('*.py') if 'venv' not in p.parts]; print('Backend AST OK')"
.\backend\venv\Scripts\python.exe -B -m unittest discover -s backend/tests -v
```

### Frontend Tests & Production Build

```powershell
cd frontend
npm test
npm run build
```

---

## 12. GitHub Actions CI/CD

Workflow file: [`.github/workflows/ci.yml`](.github/workflows/ci.yml)

Triggers automatically on every `push` to `main` and every `pull_request` targeting `main`:
1. **`backend` job:** Sets up Python 3.12 with pip caching, validates Python AST syntax, and runs `unittest discover` with mocked Groq responses (no real API key required).
2. **`frontend` job:** Sets up Node.js 22 with npm caching, runs `npm ci`, `npm test`, and verifies `npm run build` with `VITE_API_URL=""`.
3. **`docker` job:** Runs after both test jobs succeed; validates `docker compose config -q`, builds the backend & frontend images (`push: false`), starts the stack, checks `/healthz`, `/api/health`, `/api/meetings`, and asserts `/app/.env` and `/app/meetings.db` do not exist inside the backend image.

---

## 13. Production Deployment Considerations (Netlify + Render + Supabase)

- **Netlify Frontend:** Configured via [`netlify.toml`](netlify.toml) (`base = "frontend"`, `command = "npm ci && npm run build"`, `publish = "dist"`) and [`frontend/public/_redirects`](frontend/public/_redirects) for SPA routing. Set `VITE_API_URL=https://YOUR-RENDER-SERVICE.onrender.com` and `VITE_API_TIMEOUT_MS=75000` in Netlify environment settings (never add backend or Supabase keys to Netlify).
- **Render + Supabase Backend:** Configure `DATABASE_URL` (Supabase IPv4 Session Pooler URI), `STORAGE_BACKEND=supabase`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=meeting-audio`, `GROQ_API_KEY`, and `CORS_ORIGINS=https://YOUR-NETLIFY-SITE.netlify.app` strictly in Render environment variables.
- **Cold Starts & Signed Audio Recovery:** Initial requests show a waking-up notice if the backend takes >5s to respond on Render Free; `/api/meetings/<id>/audio` issues a `302` redirect to a fresh signed URL and `TranscriptViewer` includes a **Retry Audio** control if a playback link expires.
- Put a TLS-terminating reverse proxy in front of self-hosted Docker port `3000`, schedule off-host backups, and monitor `/app/data/uploads` if using local storage.

---

## 14. Current Limitations

- **Single-User Portfolio Design:** Intentionally omits user authentication, multi-tenancy, and role-based access control. Do not deploy on the open internet for untrusted multi-user access without adding authentication.
- **Single-Instance SQLite & In-Memory Limits:** Uses SQLite + `memory://` rate limiting with a single Gunicorn worker (`--threads 4`), suitable for personal/team single-node hosting rather than multi-replica horizontal scaling.
- **Live Groq Verification:** Automated CI and unit tests mock Groq API calls; live audio transcription and summarization still require a valid `GROQ_API_KEY` at runtime.

## License

MIT License.
