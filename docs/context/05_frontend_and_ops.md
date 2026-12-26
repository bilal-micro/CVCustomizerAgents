# 05 — Frontend SPA, Deployment & Operations

## Frontend Architecture (`frontend/src/`)
Built with **React 19.2.4**, **TypeScript ~6.0.2**, **Vite 8.0.4**, **Axios 1.15.0**, and **React Router 7.14.1** (plain CSS in `App.css` / `index.css`; no Tailwind dependency inside `frontend/`).

### Routes (`frontend/src/App.tsx:108-123`)
Mounted under `<BrowserRouter basename="/cv-ats">`:
| Route | Component | Purpose |
|---|---|---|
| `/login` | `LoginPage` + `LoginForm` | JWT authentication |
| `/register` | `RegisterPage` + `RegistrationForm` | Account signup + auto-login |
| `/` | `JobForm` | Create Job (`.tex`/`.txt`/`.latex` drag-and-drop upload + optional `additional_skills`) and trigger `run_process` |
| `/history` | `ProcessList` | List previous process runs & statuses |
| `/profile` | `ProfilePage` | Select preferred OpenRouter model; displays read-only `dir="ltr"` masked key preview + `✓ Configured`/`Not configured` status pill, load-error **Retry**, hardened Add/Update API Key modal (`showNewApiKey` React state, `autoComplete="off"`, `spellCheck={false}`, `sk-or-` / 500-char validation, immediate clearing, ARIA dialog & `Escape`/backdrop close), and **Remove API Key** confirmation modal (`openrouter_api_key: ''`) |
| `/process/:id` | `ProcessDetail` + `ProcessTracker` | Live progress timeline, 3s polling, copy Stage 3 prompt, paste/submit LaTeX, Restart & Force Complete actions |

### Auth & API Layer
- **`AuthContext` (`frontend/src/context/AuthContext.tsx`):** Stores `access_token`, `refresh_token`, and `user` JSON in `localStorage`. Uses native `fetch('/cv-ats/api/auth/...')`. `logout()` blacklists refresh token and clears `localStorage` even if network call fails.
- **Axios Client (`frontend/src/api/index.ts`):** `baseURL: '/cv-ats/api'`, `timeout: 30000`. Exports `UserProfileResponse`, `UpdateProfilePayload`, and `UpdateProfileResponse` typing `getProfile()` and `updateProfile()`. Request interceptor attaches `Authorization: Bearer <token>`. Response interceptor logs only `{status, message, data}` (never full `AxiosError`/`error.request`/`error.config.data` so raw API keys cannot leak to DevTools), catches `401`, clears `localStorage`, and redirects to `/cv-ats/login`.
- **Token-Based Styling & Mobile Sheet (`frontend/src/index.css`, `frontend/src/App.css`):** Adds `--on-accent: #ffffff` token for solid destructive buttons (`.btn-danger`), semantic `.api-key-*` / `.btn-danger-outline` / `.profile-load-error` / `.inline-code` / `.confirm-modal-copy` classes, `<768px` bottom-sheet modal layout (`max-height: 85dvh`, `overflow-x: clip`, `44px` tap targets, safe-area padding), and `@media (prefers-reduced-motion: reduce)`.
- **Polling Loop (`frontend/src/pages/ProcessDetail.tsx:46-55`):** Automatically polls `getProcessRun(id)` + `getJob(run.job)` every `3000 ms` while `status` is `pending`, `running`, or `awaiting_manual_input`.

### Type Drift Note
- `frontend/src/types/index.ts:18` defines `ProcessRun.status` union as `'pending' | 'running' | 'awaiting_manual_input' | 'completed' | 'failed'` (omitting `'cancelled'`, which backend can return when a new run supersedes an active run).

## Build, Dev & Docker Operations
| Task | Command | Notes |
|---|---|---|
| Backend Dev | `cd backend && pip install -r requirements.txt && python manage.py migrate && python manage.py runserver 0.0.0.0:8000` | Add `'localhost', '127.0.0.1'` to `ALLOWED_HOSTS` locally |
| Frontend Dev | `cd frontend && npm install && npm run dev` | Serves at `http://localhost:5173/cv-ats/` with Vite proxy |
| Frontend Typecheck & Build | `cd frontend && npm run build` | Runs `tsc -b && vite build` |
| Frontend Lint | `cd frontend && npm run lint` | ESLint 9 flat config |
| Docker Stack | `docker compose up --build` | Starts `ats-backend` + `ats-frontend` on bridge network `ats-network` |
| Django Tests | `cd backend && python manage.py test` | 21 tests across `EncryptionHelperTests` (10), `UserProfileEncryptionTests` (7), and `UserProfileSerializerAndApiTests` (4) in `backend/ats_app/tests.py` |
| API Key Backfill / Rotation | `cd backend && python manage.py encrypt_api_keys [--dry-run] [--rotate]` | Encrypts legacy plaintext `UserProfile.openrouter_api_key` values or rotates ciphertexts using `FIELD_ENCRYPTION_KEYS` |

> **Local Frontend Verification Note:** `frontend/Dockerfile` uses `node:20`. If the host runs Node 18 without `frontend/node_modules`, verify build/lint via nvm Node 20 (`cd frontend && npm ci && npm run build && npm run lint`) or `docker compose up --build`.

## Deployment Details
- **Docker Compose (`docker-compose.yml`):**
  - Does not expose host `ports:` (production relies on an external reverse proxy joining `ats-network`).
  - Healthchecks are commented out.
  - Declares an unused `postgres-data` volume alongside `backend-data`.
  - Runs `python manage.py runserver` (replace with Gunicorn for hardened production).
- **Nginx (`frontend/nginx.conf`):**
  - Gzip enabled for text, JSON, JS, CSS, XML, and SVG.
  - `1y` immutable caching on `/cv-ats/assets/`; `no-store` on `/cv-ats/index.html`.
  - Proxies `/cv-ats/api/`, `/cv-ats/admin/`, and `/cv-ats/static/` to `http://backend:8000`.
