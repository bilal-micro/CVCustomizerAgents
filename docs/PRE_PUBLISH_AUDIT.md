# Pre-Publish Security & Repository Hygiene Audit

> **Scope:** Read-only audit of `/home/belal/CVCustomizerAgents` (`main` @ `331c530` + uncommitted API key encryption & Profile UI updates).  
> **No application code was modified by this audit.** Findings reflect current working-tree status for manual remediation prior to making the repository public.

---

## Summary Matrix

| Severity | Open | Resolved | Categories |
|---|---|---|---|
| **CRITICAL** | 2 | 0 | Hardcoded cryptographic secret, SQLite DB containing user data/API keys in Git history |
| **HIGH** | 2 | 1 | ~~Plaintext API key storage & response exposure (H-1 resolved)~~, cross-user IDOR, dev server & permissive prod defaults |
| **MEDIUM** | 2 | 1 | Hardcoded personal domain/subpath, personal filesystem paths & internal artifacts, ~~non-English internal comments (M-3 resolved)~~ |
| **LOW** | 4 | 0 | `.env.example` config drift (partially updated for `FIELD_ENCRYPTION_KEYS`), unregistered refresh endpoint, regional platform names in prompt, minor React hook dep & case-collision risk |

---

## CRITICAL Findings

### C-1: Hardcoded Django `SECRET_KEY` (also used as JWT `SIGNING_KEY`)
- **Locations:**
  - `backend/ats_project/settings.py:24` — `SECRET_KEY = 'django-insecure-w*!m9!_9-tg76-y-ozy%@00*w&%b481%+e!_k0+@04nnqr7=12'`
  - `backend/ats_project/settings.py:81` — `'SIGNING_KEY': SECRET_KEY` (reused for HS256 JWT signing)
  - `Scopes/scope_2026_04_19_20_40_project_preparation.md:106` — exact same key duplicated in documentation
- **Risk:** Anyone reading the public repo can forge arbitrary Django sessions, CSRF tokens, and HS256 JWT access/refresh tokens for any user.
- **Remediation:**
  1. Read `SECRET_KEY` from `os.environ['DJANGO_SECRET_KEY']` (or `SECRET_KEY`) with no insecure fallback in production.
  2. Generate a fresh 64-byte random key for any deployed environment.
  3. Redact line 106 of `Scopes/scope_2026_04_19_20_40_project_preparation.md` (or exclude `Scopes/` before publishing).

### C-2: `backend/db.sqlite3` Committed to Git History
- **Evidence (`git log --oneline -- backend/db.sqlite3`):**
  - Present from `fc39bae` (*Initial commit*) through `a5143e6`, removed from tracking in `f6c6979` (*Fix: Apply .gitignore by removing tracked files from cache*).
  - Referenced as binary diffs in `ExecutionSummary/Commit_2026-04-29_17-54-17_24a061be.md:128` and `ExecutionSummary/Commit_2026-04-29_18-14-07_255836c6.md:28,55,150-152`.
  - Binary entry appears in `project_map_output/file_structure.json:873-875`.
- **Risk:** Making the repo public exposes historical snapshots of `auth_user`, `ats_app_userprofile` (including any **plaintext OpenRouter API keys** saved during development), and submitted CVs/job descriptions.
- **Remediation:**
  1. Rotate **every** OpenRouter API key and user password ever entered into local development databases.
  2. Rewrite Git history with `git filter-repo --invert-paths --path backend/db.sqlite3` before publishing (or publish a clean orphan/squashed branch).

---

## HIGH Findings

### H-1: OpenRouter API Key Stored in Plaintext & Returned Unmasked by Profile API — **RESOLVED**
- **Implemented Fixes:**
  - `backend/ats_app/services/encryption.py` — Fernet/MultiFernet encryption helper (`enc:v1:` prefix, `FIELD_ENCRYPTION_KEYS` rotation, fail-closed `ImproperlyConfigured` when `DEBUG=False`, `mask_api_key()`).
  - `backend/ats_app/fields.py` & `backend/ats_app/models.py:13-18` — `UserProfile.openrouter_api_key` migrated to `EncryptedTextField`.
  - `backend/ats_app/serializers.py:28-53` — `openrouter_api_key` set to `write_only=True`; responses return only `has_api_key` and `api_key_masked`.
  - `backend/ats_app/admin.py:45-46` — `exclude = ('openrouter_api_key',)` keeps decrypted keys out of Django Admin.
  - `backend/ats_app/management/commands/encrypt_api_keys.py` — `--dry-run` backfill & `--rotate` command for existing databases.
  - `frontend/src/pages/ProfilePage.tsx` & `frontend/src/api/index.ts:25-44` — replaced raw key input with read-only masked preview, hardened Add/Update/Remove modals, and stripped `error.config.data`/`error.request` from Axios console logs.
- **Residual Operational Step:** Generate & apply Django migration, set strong `FIELD_ENCRYPTION_KEYS` in production, and run `python manage.py encrypt_api_keys` on any existing database. (Remember to rotate any historical keys in C-2.)

### H-2: Missing Per-User Scoping on `StageResultViewSet` (IDOR)
- **Location:** `backend/ats_app/views.py:376-378`
  ```python
  class StageResultViewSet(viewsets.ReadOnlyModelViewSet):
      queryset = StageResult.objects.select_related('process_run__job').all()
      serializer_class = StageResultSerializer
  ```
- **Risk:** Unlike `JobViewSet` and `ProcessRunViewSet`, `StageResultViewSet` does not override `get_queryset()` to filter by `process_run__user=self.request.user`. Any authenticated user can list or inspect other users' stage results (including extracted CV keywords, matching analysis, and generated CV prompts).
- **Remediation:** Add `permission_classes = [IsAuthenticated]` and filter `get_queryset()` by `process_run__user=self.request.user`.

### H-3: Production-Unsafe Defaults (`DEBUG`, `CORS`, and Django `runserver`)
- **Locations:**
  - `backend/ats_project/settings.py:26` — `DEBUG = True` (leaks full stack traces, local variables, and settings on errors).
  - `backend/ats_project/settings.py:58` — `CORS_ALLOW_ALL_ORIGINS = True` (allows any origin to make cross-origin requests).
  - `backend/Dockerfile:29` and `docker-compose.yml:20-21` — runs single-threaded development server `python manage.py runserver 0.0.0.0:8000` instead of a WSGI/ASGI server (e.g., Gunicorn).
  - `docker-compose.yml:13-14` — sets `DEBUG=True` and defaults `SECRET_KEY` to `django-insecure-dev-key-change-in-production`.
- **Remediation:**
  1. Control `DEBUG` and `CORS_ALLOWED_ORIGINS` strictly via environment variables (`DEBUG=False` in production).
  2. Run Gunicorn (or Waitress/Uvicorn) inside the production Docker image and remove `--noreload`/dev-server flags.

---

## MEDIUM Findings

### M-1: Hardcoded Personal Domain & Subpath Deployment Coupling
- **Locations:**
  - `backend/ats_project/settings.py:28-29` — `ALLOWED_HOSTS = ['belal-hassan.com']`, `CSRF_TRUSTED_ORIGINS = ['https://belal-hassan.com']` (breaks `localhost` requests out of the box when running locally unless edited).
  - `backend/ats_project/settings.py:176-180` — `STATIC_URL = '/cv-ats/static/'`, `FORCE_SCRIPT_NAME = '/cv-ats'`.
  - `frontend/vite.config.ts:6-20` — `base: '/cv-ats/'` and `/cv-ats/api` proxy rules.
  - `frontend/nginx.conf:15-63` — all `location` blocks scoped to `/cv-ats/`.
  - `frontend/src/App.tsx:108` — `<BrowserRouter basename="/cv-ats">`.
  - `frontend/src/api/index.ts:4,35` — hardcoded `baseURL: '/cv-ats/api'` and redirect `'/cv-ats/login'`.
  - `frontend/src/context/AuthContext.tsx:53,91,122,150` — hardcoded `/cv-ats/api/auth/...` fetch URLs.
- **Remediation:** Parameterize `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `FORCE_SCRIPT_NAME`, and `VITE_BASE_PATH`/`VITE_API_BASE_URL` via environment variables so contributors can run at `/` locally while production stays at `/cv-ats/`.

### M-2: Personal Filesystem Paths & Internal Development Artifacts
- **Locations:**
  - `Scopes/scope_2026_04_19_20_40_project_preparation.md:23,46` — `/home/belal/ATS-Agentic/backend`, `/home/belal/ATS-Agentic/frontend`
  - `Scopes/scope_2026_04_29_01_53_add_login_option_to_frontend_and_backend_with_user.md:5` — `/home/belal/ATS-Agentic`
  - `Scopes/scope_2026_04_29_02_36_enhance_frontend_registration_and_login_functional.md:5` — `/home/belal/ATS-Agentic`
  - `Scopes/scope_2026_04_29_16_32_remove_all_hardcoded_default_model_and_api_key_dep.md:5` — `/home/belal/ATS-Agentic`
  - Internal folders: `ExecutionSummary/`, `Scopes/`, `SETUP_STATUS.md`, `project_map_output/`, and root `*.excalidraw.json`.
  - Git remote URL in git log history: `https://github.com/bilal-micro/CV-Customizer-Agents` (benign if intentional, noted for consistency with portfolio links).
- **Note:** No hardcoded private LAN IPs (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`), AWS/GCP/GitHub tokens (`AKIA`, `AIza`, `ghp_`), or real OpenRouter API keys (`sk-or-v1-...`) were found in source files.
- **Remediation:** Archive or remove `Scopes/`, `ExecutionSummary/`, and `SETUP_STATUS.md` before publishing if you want a clean public repository root.

### M-3: Mixed-Language Internal Comments — **RESOLVED**
- **Status:** Arabic comments in `backend/ats_app/serializers.py` and `backend/ats_app/admin.py` were removed/replaced with concise English comments during the API key hardening updates.

---

## LOW Findings

### L-1: `.env.example` Exists & Drifts From Actual Code
- **Status:** `.env.example` **already exists** at the repository root and was **not overwritten** per the *"only if missing"* rule.
- **Drift Details:**
  - `.env.example:10-12` declares `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `docker-compose.yml` declares an unused `postgres-data` volume — yet `settings.py:143-144` exclusively configures SQLite (`BASE_DIR / 'db.sqlite3'`), and `requirements.txt` contains no `psycopg` driver.
  - `.env.example` now documents `FIELD_ENCRYPTION_KEYS` (lines 4-7) and `settings.py:97-98` reads `FIELD_ENCRYPTION_KEYS` (with `FIELD_ENCRYPTION_KEY` fallback) from `os.environ` (forwarded in `docker-compose.yml:15`). However, `OLLAMA_HOST`, `EXTERNAL_LLM_API_KEY`, `EXTERNAL_LLM_ENDPOINT`, and `SECRET_KEY` are still not read from `os.environ` inside `settings.py`.
  - Still missing env-loading wiring in `settings.py`: `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, `FORCE_SCRIPT_NAME`, `LLM_PROVIDER`, `OPENROUTER_BASE_URL`, `OPENROUTER_MAX_TOKENS`.

### L-2: Unregistered Frontend Refresh Token Endpoint
- **Location:** `frontend/src/context/AuthContext.tsx:150` calls `POST /cv-ats/api/auth/token/refresh/`.
- **Mismatch:** `backend/ats_app/urls.py` does not register `auth/token/refresh/` (nor `TokenRefreshView` from `rest_framework_simplejwt.views`). Calling `refreshToken()` returns `404`.

### L-3: Regional Platform Brand Examples in Prompt Template
- **Location:** `backend/ats_app/agents/cv_updater.py:28` — references regional e-commerce platforms `Zid` and `Salla` inside an example bullet in `INITIAL_PROMPT_TEMPLATE`.
- **Remediation:** Replace with generic examples (e.g., *Stripe*, *Shopify*) if you want a region-neutral open-source prompt.

### L-4: Minor React & Cross-Platform File Hygiene
- **Missing Hook Dependency:** `frontend/src/components/JobForm.tsx:96` omits `additionalSkills` from the `handleSubmit` `useCallback` dependency array (stale closure risk when submitting optional additional skills).
- **Case-Sensitivity Collision (`Docs/` vs `docs/`):** Legacy documentation lives under `Docs/` (capital `D`). New documentary pack & audit files live under `docs/` (lowercase `d`). On Linux both coexist safely, but on case-insensitive macOS/Windows clones they will collide. Archive or consolidate `Docs/` before public release.

---

## Pre-Publish Checklist

- [ ] Rotate any OpenRouter API keys and dev passwords previously saved in `backend/db.sqlite3`.
- [ ] Purge `backend/db.sqlite3` from Git history (`git filter-repo` or clean initial commit).
- [ ] Move `SECRET_KEY`, `DEBUG`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, and `FORCE_SCRIPT_NAME` to environment variables.
- [x] Encrypt `UserProfile.openrouter_api_key` at rest (Fernet/MultiFernet `EncryptedTextField`), switch `UserProfileSerializer` to write-only + `has_api_key`/`api_key_masked`, exclude raw key in `UserProfileAdmin`, and harden `ProfilePage.tsx` + Axios error logging. *(Still run migration + `encrypt_api_keys` on existing DBs and set `FIELD_ENCRYPTION_KEYS` in production.)*
- [ ] Add `get_queryset()` user scoping + `IsAuthenticated` permission on `StageResultViewSet`.
- [ ] Replace `runserver` with Gunicorn in `backend/Dockerfile` / `docker-compose.yml`.
- [ ] Clean or archive `Scopes/`, `ExecutionSummary/`, `SETUP_STATUS.md`, and legacy `Docs/` (resolving `Docs/` vs `docs/` casing).
- [ ] Remove unused `POSTGRES_*` / `OLLAMA_HOST` variables from `.env.example` or wire PostgreSQL support.
- [ ] Fix `JobForm.tsx` `useCallback` deps and register `TokenRefreshView` in `backend/ats_app/urls.py`.
- [ ] Verify the pre-existing unstaged modification to `.gitignore` is intentional before committing.
