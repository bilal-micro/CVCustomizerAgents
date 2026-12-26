# ATS Agentic (`CVCustomizerAgents`)

**A human-in-the-loop, multi-agent LaTeX CV optimization platform that extracts prioritized ATS keywords, performs hybrid fuzzy + LLM gap analysis, and iteratively refines resumes using Skill Translation prompts until strict scoring gates pass.**

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![Django](https://img.shields.io/badge/Django-6.0.4-092E20?logo=django&logoColor=white)
![DRF](https://img.shields.io/badge/DRF-3.17.1-A30000)
![React](https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8.0-646CFF?logo=vite&logoColor=white)
![OpenRouter](https://img.shields.io/badge/LLM-OpenRouter%20BYOK-6366F1)
![SQLite](https://img.shields.io/badge/Database-SQLite-003B57?logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Compose%20%2B%20Nginx-2496ED?logo=docker&logoColor=white)

---

## The Problem & Architectural Approach

Blindly passing a resume to an LLM and asking it to *"rewrite for this job"* produces two common failures:
1. **Fabricated experience** — models invent tools, metrics, or credentials the candidate never had.
2. **Broken ATS parsing & LaTeX** — unescaped symbols, unbalanced braces, and keyword-stuffed lists cause LaTeX compilation failures and poor ATS ranking.

### Key Architectural Decisions & Trade-offs

| Decision | Implementation | Trade-off |
|---|---|---|
| **Human-in-the-Loop (HITL) Skill Translation** | At Stage 3 (`cv_update`), the system generates a strict, truth-bound prompt mapping missing tools to foundational skills, pauses in `awaiting_manual_input`, and lets the user run it in any frontier LLM before validating submitted LaTeX (`\begin{document}`, `\end{document}`, balanced braces). | Adds one manual copy/paste step per iteration, but eliminates hallucinated claims and decouples the heavy rewriting step from API token costs. |
| **Hybrid Deterministic + LLM Matching** | `EnhancedKeywordMatcherAgent` runs deterministic case-insensitive matching, synonym maps, quantification regexes, and `fuzzywuzzy` (`python-Levenshtein`) filtering before invoking LLM agents for section relevance, evaluation, prioritization, and gap synthesis. | Slightly more code than a single LLM prompt, but cuts LLM hallucination of missing/present keywords and gives exact line-number locations in LaTeX. |
| **BYOK (Bring Your Own Key) Multi-Model Routing** | Users store their own OpenRouter API key and preferred model in `UserProfile`, encrypted at rest via `EncryptedTextField` (Fernet/`MultiFernet` with `enc:v1:` prefix and key rotation); `UserProfileSerializer` exposes only `has_api_key` and `api_key_masked`. | Zero operator LLM bill, model freedom per user, and protected secrets at rest/in transit/in admin/in logs; production deployments must set `FIELD_ENCRYPTION_KEYS` (`DEBUG=False` fails closed). |
| **Background Threads + DB-Backed State** | `JobViewSet.run_process()` spawns daemon `threading.Thread` workers with `select_for_update()` locking and cooperative DB status polling (`ProcessCancelledException`). | Zero external broker (Redis/Celery) needed for lightweight deployment; best suited for single-instance WSGI/dev deployments rather than multi-node worker fleets. |

---

## System Architecture

```mermaid
flowchart LR
    Browser["Browser / User"]
    Nginx["Nginx Reverse Proxy\n(/cv-ats/*)"]
    SPA["React 19 + TS SPA\n(Vite 8, Axios, 3s Poll)"]
    API["Django 6 + DRF API\n(SimpleJWT Auth + Lock)"]
    Orch["OrchestratorAgent\n(Daemon Thread)"]
    SQLite[("SQLite DB\nUserProfile / Job\nProcessRun / StageResult")]
    OpenRouter["OpenRouter API\n(/chat/completions)"]
    ExtLLM["External LLM\n(User HITL LaTeX Edit)"]

    Browser --> Nginx
    Nginx -->|Static SPA| SPA
    SPA -->|/cv-ats/api/*| Nginx
    Nginx -->|Proxy| API
    API <--> SQLite
    API -->|Spawn Thread| Orch
    Orch <--> SQLite
    Orch -->|Stages 1, 2, 4| OpenRouter
    Orch -->|Stage 3: Pause & Prompt| SQLite
    Browser -.->|Copy Prompt / Paste LaTeX| ExtLLM
    ExtLLM -.->|Manual LaTeX| Browser
```

## Core Workflow Sequence (Happy Path + Error & Recovery Paths)

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant SPA as React SPA (/cv-ats)
    participant API as Django/DRF API
    participant DB as SQLite DB
    participant Orch as OrchestratorAgent
    participant LLM as LLMService (OpenRouter)

    User->>SPA: Submit Job + LaTeX CV + Additional Skills
    SPA->>API: POST /cv-ats/api/jobs/
    API->>DB: Save Job (user-scoped)
    SPA->>API: POST /cv-ats/api/jobs/{id}/run_process/
    API->>DB: transaction.atomic + select_for_update(User)\nCancel active ProcessRuns -> create ProcessRun(pending)
    API-->>SPA: 201 Created (daemon thread spawned)

    par Phase 1: Initial Analysis
        Orch->>LLM: Stage 1: KeywordExtractorAgent.run()
        alt Truncated or wrapped JSON
            LLM->>LLM: 7-strategy JSON repair (_complete_truncated_json)
        end
        Orch->>DB: Save StageResult(keyword_extraction)
        Orch->>Orch: _check_if_cancelled() -> ProcessCancelledException if cancelled
        Orch->>Orch: Stage 2: CVMatcherAgent (6 sub-agents:\nFuzzy + Section + Evaluator + Prioritizer + Gap + Synthesizer)
        Orch->>DB: Save StageResult(cv_matching)
    and Polling Loop (every 3s)
        SPA->>API: GET /cv-ats/api/process-runs/{id}/
        API-->>SPA: Stage progress & status
    end

    Orch->>Orch: Stage 3: CVUpdaterAgent.generate_prompt()
    Orch->>DB: Save prompt, set status = awaiting_manual_input

    User->>SPA: Copy prompt -> run in External LLM -> paste LaTeX
    SPA->>API: POST /cv-ats/api/process-runs/{id}/submit_manual_latex/
    API->>API: Validate \begin{document}, \end{document}, balanced braces
    API-->>SPA: 200 OK (resume thread spawned)

    Orch->>Orch: Phase 2: Re-run CVMatcherAgent on new LaTeX
    Orch->>LLM: Stage 4: ATSRaterAgent.run(temperature=0)
    alt Evaluation Gate: ATS >= 80 AND Match >= 75
        Orch->>DB: Save updated Job.latex_cv & status = completed
    else Needs Improvement & iteration < max_iterations (default 5)
        Orch->>DB: Inject feedback into next prompt -> awaiting_manual_input
    else Stage Failure after max_retries (default 3)
        Orch->>DB: Mark failed stage & ProcessRun(failed)
        User->>SPA: Click Restart (or Force Complete)
        SPA->>API: POST /cv-ats/api/process-runs/{id}/restart/
        API->>Orch: restart_from_failure() (preserves completed stages)
    end
```

---

## Engineering Highlights

1. **Atomic Single-Active-Run Concurrency Lock** — `JobViewSet.run_process()` (`backend/ats_app/views.py`) wraps run creation in `transaction.atomic()` with `User.objects.select_for_update()`, automatically cancelling any existing `pending`, `running`, or `awaiting_manual_input` process for that user so concurrent jobs never collide.
2. **Cooperative Cancellation & Stage-Level Recovery** — `OrchestratorAgent` (`backend/ats_app/agents/orchestrator.py`) polls fresh DB status between stages and raises `ProcessCancelledException` to halt cleanly without overwriting `cancelled` state. If a stage fails after `max_retries`, `restart_from_failure()` resets only the failed and downstream stages, preserving completed work.
3. **6-Sub-Agent Matching Pipeline with Deterministic Filtering** — `CVMatcherAgent` (`backend/ats_app/agents/cv_matcher.py`) coordinates a deterministic `EnhancedKeywordMatcherAgent` (`backend/ats_app/agents/keyword_matcher.py` — case-insensitive search, `SKILL_SYNONYMS`, quantification regexes, `fuzzywuzzy` matching with `SIMILARITY_THRESHOLD=85`, and `FALSE_POSITIVE_PATTERNS` filtering) alongside `SectionAnalyzerAgent`, `MatchEvaluatorAgent`, `KeywordPrioritizerAgent`, `KeywordGapAnalyzerAgent`, and `AnalysisSynthesizerAgent`.
4. **7-Strategy Truncated-JSON Recovery** — `LLMService.generate_json()` (`backend/ats_app/services/llm_service.py`) chains 7 progressive parsing strategies (direct parse, brace slicing, markdown fence extraction, naive bracket closing, sanitization hook, truncation detection/completion, and string-aware brace/bracket balancing) to recover usable dicts from noisy or truncated LLM responses.
5. **Truth-Bound "Skill Translation" & Strict LaTeX Validation** — `CVUpdaterAgent` (`backend/ats_app/agents/cv_updater.py`) enforces mapping missing tools to foundational experience (plus optional `additional_skills`), and `ManualLatexSubmissionSerializer` + `validate_manual_latex()` reject empty payloads, missing document boundaries, or unbalanced braces before resuming the pipeline.
6. **Harsh, Deterministic ATS Scoring, Encrypted BYOK & JWT Lifecycle** — `ATSRaterAgent` (`backend/ats_app/agents/ats_rater.py`) runs at `temperature=0` penalizing multi-column LaTeX traps (`minipage`/`tabular`), fluff, and weak verbs. User OpenRouter keys are encrypted at rest via `EncryptedTextField` (`backend/ats_app/fields.py`) + `MultiFernet` (`backend/ats_app/services/encryption.py`), kept write-only in `UserProfileSerializer`, excluded from `UserProfileAdmin`, sanitized in Axios error logs, and covered by 21 Django tests (`backend/ats_app/tests.py`). Auth (`backend/ats_app/authentication.py`) uses `SimpleJWT` with 1-hour access tokens, 7-day rotating refresh tokens, and token blacklisting on logout.

---

## Annotated Directory Structure

```text
CVCustomizerAgents/
├── backend/
│   ├── ats_app/
│   │   ├── agents/
│   │   │   ├── orchestrator.py           # 4-stage lifecycle, HITL pause/resume, cancel & restart
│   │   │   ├── keyword_extractor.py      # Prioritized JD keyword extraction (1-10 scale)
│   │   │   ├── keyword_matcher.py        # Deterministic fuzzy, synonym, quantification matcher
│   │   │   ├── cv_matcher.py             # 6-sub-agent matching coordinator + section/synthesizer
│   │   │   ├── match_evaluator.py        # Weighted match_rate, strengths & weaknesses
│   │   │   ├── keyword_prioritizer.py    # Critical gap & optimization priority planner
│   │   │   ├── keyword_gap_analyzer.py   # Section gap & immediate/short/long-term action plan
│   │   │   ├── cv_updater.py             # Skill Translation prompt builder + LaTeX validator
│   │   │   └── ats_rater.py              # Strict ATS scorer (temp=0) & criteria gate (>=80/>=75)
│   │   ├── management/commands/
│   │   │   └── encrypt_api_keys.py       # Backfill legacy keys & MultiFernet --rotate (--dry-run)
│   │   ├── services/
│   │   │   ├── encryption.py             # Fernet/MultiFernet encrypt, decrypt, rotate & mask helpers
│   │   │   └── llm_service.py            # OpenRouter client + 7-strategy JSON recovery engine
│   │   ├── authentication.py             # Register, login, logout (blacklist), profile, password
│   │   ├── fields.py                     # EncryptedTextField (transparent enc:v1: encryption)
│   │   ├── models.py                     # UserProfile (encrypted key), Job, ProcessRun, StageResult
│   │   ├── serializers.py                # DRF serializers + write-only API key & LaTeX validators
│   │   ├── tests.py                      # 21 tests: encryption, rotation, API, admin & CLI command
│   │   ├── views.py                      # ViewSets, async thread spawners, lock/HITL actions
│   │   ├── urls.py                       # /api/auth/* and DRF router endpoints
│   │   └── admin.py                      # Django Admin (excludes raw API key; shows has_api_key)
│   ├── ats_project/
│   │   ├── settings.py                   # Django 6, SimpleJWT, FIELD_ENCRYPTION_KEYS & /cv-ats config
│   │   └── urls.py                       # Root URL conf (/admin/, /api/)
│   ├── Dockerfile                        # Python 3.12-slim backend container
│   ├── manage.py
│   └── requirements.txt                  # Django 6.0.4, DRF, SimpleJWT, cryptography, fuzzywuzzy
├── frontend/
│   ├── src/
│   │   ├── api/index.ts                  # Axios instance (/cv-ats/api) + JWT interceptors
│   │   ├── context/AuthContext.tsx       # Auth state & localStorage token lifecycle
│   │   ├── components/                   # JobForm, ProcessTracker, ProcessList, Keyword* & Auth forms
│   │   ├── pages/                        # ProcessDetail (3s polling + HITL UI), ProfilePage, Auth pages
│   │   ├── types/index.ts                # TypeScript domain interfaces
│   │   └── App.tsx                       # BrowserRouter (basename="/cv-ats") & nav shell
│   ├── nginx.conf                        # /cv-ats/ SPA serving & API reverse proxy
│   ├── vite.config.ts                    # Vite 8 build base & dev proxy rules
│   └── package.json                      # React 19.2, TypeScript 6, Vite 8, Axios, React Router 7
├── docs/
│   ├── PROJECT_CONTEXT.md                # Master Project Context Pack index
│   ├── PRE_PUBLISH_AUDIT.md              # Read-only security & hygiene checklist (file:line)
│   ├── context/                          # Modular architecture, API, agent, data & ops docs
│   └── flows/                            # 5 validated Excalidraw v2 architecture & flow diagrams
├── showcase/
│   ├── demo.svg                          # Self-playing inline SVG simulation (renders on GitHub, no JS)
│   ├── demo.html                         # Zero-dependency standalone interactive flow simulator
│   ├── FlowSimulator.tsx                 # React + TS + Tailwind simulator for belal-hassan.com
│   └── portfolio-meta.json               # GitHub & portfolio card metadata
├── docker-compose.yml                    # backend + frontend containers on ats-network
└── .env.example                          # Template env file (see PRE_PUBLISH_AUDIT.md for drift notes)
```

---

## Quick Start

> **Important Configuration Notes (Verified Against Code):**
> - The app is configured to mount under the **`/cv-ats`** subpath (`FORCE_SCRIPT_NAME = '/cv-ats'` in `backend/ats_project/settings.py`, `base: '/cv-ats/'` in `frontend/vite.config.ts`, `basename="/cv-ats"` in `frontend/src/App.tsx`).
> - `backend/ats_project/settings.py` currently uses **SQLite** (`BASE_DIR / 'db.sqlite3'`), sets `ALLOWED_HOSTS = ['belal-hassan.com']`, and reads **`FIELD_ENCRYPTION_KEYS`** (comma-separated Fernet keys; first encrypts, all decrypt) from `os.environ` (other settings are not auto-loaded from `.env`). For `DEBUG=False`, `FIELD_ENCRYPTION_KEYS` is required (fails closed with `ImproperlyConfigured`). For local development on `localhost`, add `'localhost'` and `'127.0.0.1'` to `ALLOWED_HOSTS` locally.
> - **LLM Setup (BYOK):** After registering and logging in, open **Profile** and provide your [OpenRouter](https://openrouter.ai/keys) API key (`sk-or-...`) and preferred model slug (e.g., `openai/gpt-4o-mini`). Keys are encrypted at rest and displayed only in masked form.

### Option A: Local Development

**1. Backend (Django 6 + SQLite)**
```bash
cd backend
python -m venv venv
source venv/bin/activate          # Windows: venv\Scripts\activate
pip install -r requirements.txt
export FIELD_ENCRYPTION_KEYS="$(python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"
python manage.py makemigrations && python manage.py migrate
python manage.py test             # Runs 21 encryption, model, API, admin & CLI tests
python manage.py runserver 0.0.0.0:8000
```
*(When upgrading an existing database with legacy plaintext keys, run `python manage.py encrypt_api_keys --dry-run` followed by `python manage.py encrypt_api_keys`. Add `--rotate` after prepending a new key to `FIELD_ENCRYPTION_KEYS`.)*

**2. Frontend (React 19 + Vite 8)**
```bash
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173/cv-ats/` — Vite proxies `/cv-ats/api`, `/cv-ats/admin`, and `/cv-ats/static` to `http://localhost:8000`.

### Option B: Docker Compose

```bash
docker compose up --build
```
This builds and starts:
- `ats-backend` (`python manage.py migrate && python manage.py runserver 0.0.0.0:8000`) on `ats-network`
- `ats-frontend` (Nginx serving built SPA at `/cv-ats/` and proxying `/cv-ats/api/` → `http://backend:8000/cv-ats/api/`)

*(Note: `docker-compose.yml` does not publish host `ports:` mappings by default because production sits behind an external reverse proxy; add `ports:` such as `"8080:80"` on `frontend` if exposing directly on localhost.)*

### API Surface Overview

| Method | Endpoint (under `/cv-ats/api/`) | Purpose |
|---|---|---|
| `POST` | `auth/register/`, `auth/login/`, `auth/logout/` | JWT signup, login, refresh-token blacklist logout |
| `GET/PUT` | `auth/profile/` | Return `{has_api_key, api_key_masked, preferred_model}`; write-only key update/clear (`""`) |
| `POST` | `auth/change-password/` | Change authenticated user password |
| `GET/POST` | `jobs/` | List/create job applications with LaTeX CV & optional skills |
| `POST` | `jobs/{id}/run_process/` | Atomically lock user, cancel active runs, start pipeline |
| `GET` | `process-runs/`, `process-runs/{id}/` | Poll status, stage ratings, iteration count & results |
| `GET` | `process-runs/{id}/get_prompt/` | Fetch Stage 3 Skill Translation prompt for external LLM |
| `POST` | `process-runs/{id}/submit_manual_latex/` | Validate & submit updated LaTeX to resume Phase 2 |
| `POST` | `process-runs/{id}/continue_iterating/` | Trigger an additional manual iteration after completion |
| `POST` | `process-runs/{id}/restart/` | Restart failed run from failed stage (keeps prior stages) |
| `POST` | `process-runs/{id}/force_complete/` | Bypass remaining agents and save latest LaTeX to Job |

---

## Demo Showcase

![ATS Agentic Live Architecture Flow Simulation](showcase/demo.svg)

- **Inline Animated SVG (plays automatically on GitHub — zero downloads, zero JS):** [`showcase/demo.svg`](showcase/demo.svg) loops continuously through the real 4-stage pipeline, atomic locking, HITL LaTeX pause/resubmit loop, and OpenRouter evaluation gate.
- **Interactive Browser Simulator (zero dependencies):** Open [`showcase/demo.html`](showcase/demo.html) directly in any browser to step through:
  1. *Standard Optimization Flow* (Phase 1 → HITL Pause → Phase 2 Convergence)
  2. *Concurrent Run Lock & Multi-Iteration Loop* (`select_for_update` cancellation + feedback loop)
  3. *JSON Repair, Retry & Stage-Level Recovery* (7-strategy repair + `restart_from_failure`)
- **Portfolio Embed Component:** [`showcase/FlowSimulator.tsx`](showcase/FlowSimulator.tsx) (React + TypeScript + Tailwind CSS drop-in for `belal-hassan.com`).
- **Excalidraw v2 Architecture Suite:** 5 editable flow diagrams under [`docs/flows/`](docs/flows/README.md).

---

## Documentation Index

- [`docs/PROJECT_CONTEXT.md`](docs/PROJECT_CONTEXT.md) — Executive Project Context Pack
- [`docs/context/01_architecture.md`](docs/context/01_architecture.md) — Topology, Concurrency & Subpath Routing
- [`docs/context/02_backend_apis.md`](docs/context/02_backend_apis.md) — Complete REST API Contracts
- [`docs/context/03_agents_and_pipeline.md`](docs/context/03_agents_and_pipeline.md) — Multi-Agent Pipeline & `LLMService`
- [`docs/context/04_data_layer.md`](docs/context/04_data_layer.md) — Models, Constraints & State Machines
- [`docs/context/05_frontend_and_ops.md`](docs/context/05_frontend_and_ops.md) — React SPA, Docker & Nginx Operations
- [`docs/PRE_PUBLISH_AUDIT.md`](docs/PRE_PUBLISH_AUDIT.md) — Pre-Publish Security & Hygiene Audit
