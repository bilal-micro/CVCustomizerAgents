# Pre-Publish Security & Repository Hygiene Audit

> **Scope:** Read-only audit of `/home/belal/CVCustomizerAgents` (`main` @ `e4916c2`).  
> **No application code was modified.** All findings below are documented with exact file paths and line numbers for manual remediation prior to making the repository public.

---

## Summary Matrix

| Severity | Count | Categories |
|---|---|---|
| **CRITICAL** | 2 | Hardcoded cryptographic secret, SQLite DB containing user data/API keys in Git history |
| **HIGH** | 3 | Plaintext API key storage & response exposure, cross-user IDOR, dev server & permissive prod defaults |
| **MEDIUM** | 3 | Hardcoded personal domain/subpath, personal filesystem paths & internal artifacts, non-English internal comments |
| **LOW** | 4 | `.env.example` config drift, unregistered refresh endpoint, regional platform names in prompt, minor React hook dep & case-collision risk |

---

## CRITICAL Findings

### C-1: Hardcoded Django `SECRET_KEY` (also used as JWT `SIGNING_KEY`)
- **Locations:**
  - `backend/ats_project/settings.py:23` — `SECRET_KEY = 'django-insecure-w*!m9!_9-tg76-y-ozy%@00*w&%b481%+e!_k0+@04nnqr7=12'`
  - `backend/ats_project/settings.py:80` — `'SIGNING_KEY': SECRET_KEY` (reused for HS256 JWT signing)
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

### H-1: OpenRouter API Key Stored in Plaintext & Returned Unmasked by Profile API
- **Locations:**
  - `backend/ats_app/models.py:11-17` — `openrouter_api_key = models.CharField(max_length=500, ...)` (plaintext column, no field-level encryption).
  - `backend/ats_app/serializers.py:34` — `'write_only': True` is commented out.
  - `backend/ats_app/serializers.py:45-57` — masking logic inside `to_representation()` is commented out, so `GET /cv-ats/api/auth/profile/` and `PUT /cv-ats/api/auth/profile/` return the raw API key in JSON responses.
  - `frontend/src/pages/ProfilePage.tsx:167-194` — fetches and populates the raw key into the DOM input field.
- **Remediation:**
  1. Encrypt `openrouter_api_key` at rest (e.g., Fernet key from env var).
  2. Re-enable masking (`sk-or-****...`) or `write_only=True` in `UserProfileSerializer`, returning a boolean `has_api_key` flag instead of the raw secret.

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

### M-3: Mixed-Language Internal Comments
- **Locations:**
  - `backend/ats_app/serializers.py:45-55` — Arabic comments inside `UserProfileSerializer.to_representation`.
  - `backend/ats_app/admin.py:39-63` — Arabic comments inside `UserProfileAdmin`.
- **Remediation:** Translate to English comments for international open-source readability (non-security hygiene).

---

## LOW Findings

### L-1: `.env.example` Exists & Drifts From Actual Code
- **Status:** `.env.example` **already exists** at the repository root and was **not overwritten** per the *"only if missing"* rule.
- **Drift Details:**
  - `.env.example:5-7` declares `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `docker-compose.yml:52` declares an unused `postgres-data` volume — yet `settings.py:134-139` exclusively configures SQLite (`BASE_DIR / 'db.sqlite3'`), and `requirements.txt` contains no `psycopg` driver.
  - `.env.example:17` declares `OLLAMA_HOST`, and lines 20-21 declare `EXTERNAL_LLM_API_KEY` / `EXTERNAL_LLM_ENDPOINT`, whereas `settings.py` reads **zero** `os.environ` / `os.getenv` variables (only `DJANGO_SETTINGS_MODULE` is read in `manage.py:9`, `wsgi.py:14`, and `asgi.py:14`).
  - Missing documented keys if you later wire env loading: `DJANGO_SECRET_KEY`, `ALLOWED_HOSTS`, `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS`, `FORCE_SCRIPT_NAME`, `LLM_PROVIDER`, `OPENROUTER_BASE_URL`, `OPENROUTER_MAX_TOKENS`.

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
- [ ] Encrypt `UserProfile.openrouter_api_key` and restore response masking in `UserProfileSerializer`.
- [ ] Add `get_queryset()` user scoping + `IsAuthenticated` permission on `StageResultViewSet`.
- [ ] Replace `runserver` with Gunicorn in `backend/Dockerfile` / `docker-compose.yml`.
- [ ] Clean or archive `Scopes/`, `ExecutionSummary/`, `SETUP_STATUS.md`, and legacy `Docs/` (resolving `Docs/` vs `docs/` casing).
- [ ] Remove unused `POSTGRES_*` / `OLLAMA_HOST` variables from `.env.example` or wire PostgreSQL support.
- [ ] Fix `JobForm.tsx` `useCallback` deps and register `TokenRefreshView` in `backend/ats_app/urls.py`.
- [ ] Verify the pre-existing unstaged modification to `.gitignore` is intentional before committing.
