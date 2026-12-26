# 01 — Architecture, Topology & Concurrency

## Runtime Topology
The repository ships as a two-container Docker Compose stack on bridge network `ats-network` (`docker-compose.yml`):

1. **`ats-frontend` (Nginx Alpine + React 19 SPA):**
   - Multi-stage build (`frontend/Dockerfile`): `node:20` runs `npm ci && npm run build`, copies `dist/` to `/usr/share/nginx/html/cv-ats`.
   - `frontend/nginx.conf` listens on port `80`, redirects `/` and `/cv-ats` to `/cv-ats/`, serves SPA fallback `/cv-ats/index.html`, and proxies:
     - `/cv-ats/api/` → `http://backend:8000/cv-ats/api/`
     - `/cv-ats/admin/` → `http://backend:8000/cv-ats/admin/`
     - `/cv-ats/static/` → `http://backend:8000/cv-ats/static/`
2. **`ats-backend` (Python 3.12-slim + Django 6.0.4 / DRF 3.17.1):**
   - Mounts `./backend:/app` and named volume `backend-data:/app/db` (note: `settings.py` writes `BASE_DIR / 'db.sqlite3'`, i.e., `/app/db.sqlite3`, not `/app/db/db.sqlite3`).
   - Startup command: `python manage.py migrate && python manage.py runserver 0.0.0.0:8000`.
3. **External Services:**
   - **OpenRouter API** (`https://openrouter.ai/api/v1/chat/completions`), authenticated per user via `UserProfile.openrouter_api_key` and `UserProfile.preferred_model`.
   - **User's External LLM** (outside backend control) used manually during the Stage 3 HITL pause.

## Subpath Routing (`/cv-ats`)
Every layer aligns on the `/cv-ats` prefix so the app runs under `https://belal-hassan.com/cv-ats/`:
- `backend/ats_project/settings.py:176-180` — `STATIC_URL = '/cv-ats/static/'`, `FORCE_SCRIPT_NAME = '/cv-ats'`
- `frontend/vite.config.ts:6-20` — `base: '/cv-ats/'` and dev proxies for `/cv-ats/{api,admin,static}`
- `frontend/src/App.tsx:108` — `<BrowserRouter basename="/cv-ats">`
- `frontend/src/api/index.ts:4,35` — Axios `baseURL: '/cv-ats/api'`, 401 redirect `'/cv-ats/login'`
- `frontend/src/context/AuthContext.tsx:53,91,122,150` — Fetch endpoints prefixed with `/cv-ats/api/auth/...`

## Concurrency & Background Execution Model
There is **no Celery, Redis, or external task queue**. Async work runs in daemon `threading.Thread` workers launched from `backend/ats_app/views.py`:

| Thread Target | Triggered By | Purpose |
|---|---|---|
| `_run_orchestrator_async` (`views.py:25`) | `JobViewSet.run_process` | Runs Phase 1 + generates Iteration 1 prompt |
| `_resume_orchestrator_async` (`views.py:48`) | `ProcessRunViewSet.submit_manual_latex` | Re-matches, rates ATS, evaluates gate, completes or prepares next prompt |
| `_restart_orchestrator_async` (`views.py:71`) | `ProcessRunViewSet.restart` | Resumes from first `failed` stage preserving completed stages |

Each thread wrapper:
1. Calls `db.connections.close_all()` on entry and in `finally` to prevent stale SQLite/DB connections across threads.
2. Checks `if process_run.status == 'cancelled': return` before initializing `OrchestratorAgent`.
3. Catches `ProcessCancelledException` silently (logs info, leaves status as `cancelled`).
4. Catches generic `Exception` and updates status with `.exclude(status='cancelled').update(status='failed')` so a late failure never overwrites a user cancellation.

## Single-Active-Process Lock
In `JobViewSet.run_process` (`views.py:113-131`):
```python
with transaction.atomic():
    User.objects.select_for_update().get(id=request.user.id)
    active_statuses = ['pending', 'running', 'awaiting_manual_input']
    ProcessRun.objects.filter(
        user=request.user, status__in=active_statuses
    ).update(status='cancelled')
    job = self.get_object()
    process_run = ProcessRun.objects.create(job=job, user=request.user)
```
Between stages in `OrchestratorAgent`, `_check_if_cancelled(process_run)` queries fresh status from DB (`values_list('status', flat=True).first()`) and raises `ProcessCancelledException` if `'cancelled'`.

> **Design Note:** Under SQLite, `select_for_update()` is a no-op at the row level (SQLite uses database-level write locks during transactions), so it still serializes writes inside `transaction.atomic()` cleanly on single-host setups and becomes row-level locking automatically if switched to PostgreSQL.

## Security & Configuration Highlights
- Global DRF default: `JWTAuthentication` + `IsAuthenticated` (`settings.py:61-68`).
- `SIMPLE_JWT`: `ACCESS_TOKEN_LIFETIME = 1h`, `REFRESH_TOKEN_LIFETIME = 7d`, `ROTATE_REFRESH_TOKENS = True`, `BLACKLIST_AFTER_ROTATION = True`, `ALGORITHM = 'HS256'`.
- `ALLOWED_HOSTS = ['belal-hassan.com']`, `CSRF_TRUSTED_ORIGINS = ['https://belal-hassan.com']`, `CORS_ALLOW_ALL_ORIGINS = True`, `DEBUG = True`.
- See [`../PRE_PUBLISH_AUDIT.md`](../PRE_PUBLISH_AUDIT.md) for all security recommendations prior to open-sourcing.
