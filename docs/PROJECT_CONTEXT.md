# Project Context Pack — ATS Agentic (`CVCustomizerAgents`)

> **Master Index** | Verified against codebase (`main` @ `e4916c2`). Zero assumptions; every file path, symbol, route, and behavior is traced directly from source.

## 1. Executive Overview
**ATS Agentic** is a full-stack, multi-agent LaTeX CV optimization platform designed for job seekers and engineers who want maximum ATS (Applicant Tracking System) compatibility **without** hallucinated experience or broken LaTeX syntax.

- **Users:** Authenticated users supplying their own OpenRouter API key & preferred model (BYOK).
- **Primary Input:** Job title, job description, LaTeX resume (`.tex`/`.txt`/`.latex`), and optional `additional_skills`.
- **Core Loop:** Automated keyword extraction → 6-sub-agent hybrid matching → HITL "Skill Translation" prompt pause (`awaiting_manual_input`) → validated LaTeX resubmission → re-matching & harsh zero-temperature ATS scoring until `ats_score >= 80.0` **and** `match_rate >= 75.0` (or `max_iterations`, default `5`).

## 2. Tech Stack & Runtime Topology
| Layer | Technology (Pinned / Actual) | Entry / Config |
|---|---|---|
| Backend Runtime | Python `3.12-slim` (Docker), Django `6.0.4`, DRF `3.17.1` | `backend/Dockerfile`, `backend/requirements.txt` |
| Auth | `djangorestframework-simplejwt==5.5.0` (`HS256`, 1h access, 7d rotating refresh + blacklist) | `backend/ats_project/settings.py`, `backend/ats_app/authentication.py` |
| Matching & HTTP | `fuzzywuzzy`, `python-Levenshtein`, `requests==2.33.1`, `django-cors-headers==4.9.0` | `backend/ats_app/agents/keyword_matcher.py`, `backend/ats_app/services/llm_service.py` |
| LLM Provider | OpenRouter (`https://openrouter.ai/api/v1/chat/completions`, BYOK per user; Ollama deprecated) | `backend/ats_app/services/llm_service.py` |
| Database | SQLite (`BASE_DIR / 'db.sqlite3'`) | `backend/ats_project/settings.py:134-139` |
| Frontend | React `19.2.4`, TypeScript `~6.0.2`, Vite `8.0.4`, Axios `1.15.0`, React Router `7.14.1` | `frontend/package.json`, `frontend/vite.config.ts` |
| Edge / Proxy | Nginx Alpine serving SPA at `/cv-ats/` & proxying `/cv-ats/api/` → `http://backend:8000` | `frontend/nginx.conf`, `docker-compose.yml` |
| Subpath Mount | `/cv-ats` (`FORCE_SCRIPT_NAME`, Vite `base`, React Router `basename`, Axios `baseURL`) | `settings.py:180`, `vite.config.ts:6`, `App.tsx:108`, `api/index.ts:4` |

## 3. Context Pack Modules
| Module | Scope |
|---|---|
| [`context/01_architecture.md`](context/01_architecture.md) | Runtime topology, subpath routing, per-user concurrency lock, background daemon threads, cancellation & error model |
| [`context/02_backend_apis.md`](context/02_backend_apis.md) | Complete REST API contract table (Auth + `JobViewSet` + `ProcessRunViewSet` + `StageResultViewSet`), auth guards & payload shapes |
| [`context/03_agents_and_pipeline.md`](context/03_agents_and_pipeline.md) | `OrchestratorAgent`, all 9 agent modules, 6-sub-agent `CVMatcherAgent`, `CVUpdaterAgent` LaTeX validator, `ATSRaterAgent` rubric, and `LLMService` 7-strategy JSON parser |
| [`context/04_data_layer.md`](context/04_data_layer.md) | Django models (`UserProfile`, `Job`, `ProcessRun`, `StageResult`), constraints, state machines, and Admin configuration |
| [`context/05_frontend_and_ops.md`](context/05_frontend_and_ops.md) | React 19 routes, `AuthContext`, Axios interceptors, `ProcessDetail` 3s polling loop, Docker Compose, Nginx & testing status |
| [`PRE_PUBLISH_AUDIT.md`](PRE_PUBLISH_AUDIT.md) | Read-only security, privacy & hygiene audit with exact `file:line` references |
| [`flows/README.md`](flows/README.md) | Index of 5 validated Excalidraw v2 architecture & execution flow diagrams |

## 4. Core Execution Chains (Verified Call Paths)
1. **Start Optimization:** `JobForm.tsx::handleSubmit` → `POST /cv-ats/api/jobs/` → `JobViewSet.run_process` (`select_for_update` + cancel active runs) → `threading.Thread(_run_orchestrator_async)` → `OrchestratorAgent.start_process` → `KeywordExtractorAgent.run` → `CVMatcherAgent.run` → `CVUpdaterAgent.generate_prompt` → `status='awaiting_manual_input'`.
2. **HITL Resume & Rating:** `ProcessDetail.tsx::handleSubmitLatex` → `POST /cv-ats/api/process-runs/{id}/submit_manual_latex/` → `ManualLatexSubmissionSerializer.validate_latex_content` + `CVUpdaterAgent.validate_manual_latex` → `threading.Thread(_resume_orchestrator_async)` → `OrchestratorAgent.resume_after_manual_input` → `CVMatcherAgent.run` → `ATSRaterAgent.run(temperature=0)` → `_evaluate_results` (`ATS >= 80 && Match >= 75`).
3. **Failure Recovery:** `ProcessDetail.tsx::handleRestart` → `POST /cv-ats/api/process-runs/{id}/restart/` → `threading.Thread(_restart_orchestrator_async)` → `OrchestratorAgent.restart_from_failure` (resets only failed + downstream stages, preserves completed stages).
4. **LLM JSON Resilience:** Any LLM agent → `LLMService.generate_json` → `LLMService._generate_openrouter` → 7-strategy parser (`direct` → `brace slice` → `code fence` → `bracket close` → `sanitize` → `_complete_truncated_json` → `string-aware balance`).
5. **User Cancellation on Burst:** New `run_process` → cancels prior `pending`/`running`/`awaiting_manual_input` rows in DB → in-flight thread hits `OrchestratorAgent._check_if_cancelled` → raises `ProcessCancelledException` → exits without overwriting `cancelled`.

## 5. Known Constraints & Audit Highlights
- **No Automated Tests Yet:** `backend/ats_app/tests.py` is currently a 3-line stub.
- **No `.env` Auto-Loading:** `settings.py` defines settings as Python literals (only `DJANGO_SETTINGS_MODULE` is read via `os.environ.setdefault`).
- **Pre-Publish Action Items:** Hardcoded `SECRET_KEY`, `backend/db.sqlite3` in Git history, unmasked `UserProfileSerializer.openrouter_api_key`, and missing `get_queryset()` scoping on `StageResultViewSet` — full details in [`PRE_PUBLISH_AUDIT.md`](PRE_PUBLISH_AUDIT.md).
- **Showcase Assets:** Standalone interactive simulator at [`../showcase/demo.html`](../showcase/demo.html), React/Tailwind version at [`../showcase/FlowSimulator.tsx`](../showcase/FlowSimulator.tsx), and portfolio metadata at [`../showcase/portfolio-meta.json`](../showcase/portfolio-meta.json).
