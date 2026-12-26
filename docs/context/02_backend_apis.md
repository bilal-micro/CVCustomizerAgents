# 02 — Backend REST API Surface

All endpoints are rooted at `/cv-ats/api/` (`FORCE_SCRIPT_NAME = '/cv-ats'` + `backend/ats_project/urls.py:10` + `backend/ats_app/urls.py`).

## Authentication Endpoints (`backend/ats_app/authentication.py`)
| Method | Path | Permission | Handler | Notes |
|---|---|---|---|---|
| `POST` | `/auth/register/` | `AllowAny` | `register_view` | Validates `UserSerializer`, creates `User` + empty `UserProfile`, returns `201` with `{message, refresh, access, user}` |
| `POST` | `/auth/login/` | `AllowAny` | `login_view` | Validates `LoginSerializer`, calls `authenticate()`, returns `200` with `{refresh, access, user}` or `401` |
| `POST` | `/auth/logout/` | `IsAuthenticated` | `logout_view` | Reads `request.data['refresh']` and blacklists token via `RefreshToken(t).blacklist()` |
| `GET` | `/auth/profile/` | `IsAuthenticated` | `profile_view` | Auto-creates `UserProfile` if missing; returns `{id, openrouter_api_key, preferred_model}` *(key currently unmasked — see audit H-1)* |
| `PUT` | `/auth/profile/` | `IsAuthenticated` | `profile_view` | Partial update via `UserProfileSerializer`; validates key starts with `sk-or-` if non-empty |
| `POST` | `/auth/change-password/` | `IsAuthenticated` | `change_password_view` | Verifies `old_password` and `len(new_password) >= 8`, calls `user.set_password()` |

> **Frontend/Backend Mismatch:** `frontend/src/context/AuthContext.tsx:150` calls `POST /cv-ats/api/auth/token/refresh/`, which is **not** registered in `backend/ats_app/urls.py`.

## Jobs API (`JobViewSet` in `backend/ats_app/views.py:93-141`)
- **Permissions:** `IsAuthenticated`.
- **Queryset:** `Job.objects.prefetch_related('process_runs__stage_results').filter(user=self.request.user)`.
- **Serializer:** `JobCreateSerializer` on `create` (sets `user = request.user`), `JobSerializer` otherwise.

| Method | Path | Purpose & Key Contract |
|---|---|---|
| `GET` | `/jobs/` | List authenticated user's jobs with nested `process_runs` and `stage_results` |
| `POST` | `/jobs/` | Body: `{title, description, latex_cv, additional_skills?}`. Returns `{id, title, description, latex_cv, additional_skills}` |
| `GET/PUT/PATCH/DELETE` | `/jobs/{id}/` | Standard DRF ModelViewSet CRUD scoped to owner |
| `POST` | `/jobs/{id}/run_process/` | Acquires `transaction.atomic()` + `select_for_update(User)`, cancels active runs (`pending`/`running`/`awaiting_manual_input`), creates new `ProcessRun`, spawns `_run_orchestrator_async` daemon thread, returns `201` with `ProcessRunSerializer` |

## Process Runs API (`ProcessRunViewSet` in `backend/ats_app/views.py:144-373`)
- **Permissions:** `IsAuthenticated`, `ReadOnlyModelViewSet` + 5 custom `@action` endpoints.
- **Queryset:** `ProcessRun.objects.prefetch_related('stage_results').select_related('job').filter(user=self.request.user)`.

| Method | Path | State Guard | Purpose & Response |
|---|---|---|---|
| `GET` | `/process-runs/` | — | List user's process runs |
| `GET` | `/process-runs/{id}/` | — | Fetch single run with nested `stage_results` (polled every 3s by `ProcessDetail.tsx`) |
| `GET` | `/process-runs/{id}/get_prompt/` | Requires `cv_update` stage with `result.prompt` | Returns `{prompt, iteration_number, max_iterations}` (`400` if no prompt, `404` if missing key) |
| `POST` | `/process-runs/{id}/submit_manual_latex/` | `status == 'awaiting_manual_input'` | Body: `{latex_content}`. Validates via `ManualLatexSubmissionSerializer` + `CVUpdaterAgent.validate_manual_latex()` (`\begin{document}`, `\end{document}`, balanced braces). Saves `manual_latex_input`, spawns `_resume_orchestrator_async`, returns `{message, iteration}` |
| `POST` | `/process-runs/{id}/continue_iterating/` | `status == 'completed'` and `iteration_count < max_iterations` | Calls `OrchestratorAgent(user=request.user).trigger_manual_iteration(process_run)` synchronously, bumps `max_iterations += 1`, returns `{message, process}` |
| `POST` | `/process-runs/{id}/restart/` | `status == 'failed'` | Spawns `_restart_orchestrator_async` thread to resume from first failed stage while preserving completed stages |
| `POST` | `/process-runs/{id}/force_complete/` | Any status | Copies `manual_latex_input` (if present) into `job.latex_cv`, sets `status = 'completed'`, bypasses remaining agents |

> **Subtle Behavior Note:** `continue_iterating` (`views.py:265`) rejects requests when `iteration_count >= max_iterations`, yet `OrchestratorAgent.trigger_manual_iteration()` (`orchestrator.py:667`) increments `process_run.max_iterations += 1` inside the method — meaning once `iteration_count` reaches `max_iterations`, the view-level guard blocks invoking it.

## Stage Results API (`StageResultViewSet` in `backend/ats_app/views.py:376-378`)
| Method | Path | Permission | Note |
|---|---|---|---|
| `GET` | `/stage-results/`, `/stage-results/{id}/` | Inherited `IsAuthenticated` | **Missing `get_queryset()` user scoping** (IDOR flagged as H-2 in [`../PRE_PUBLISH_AUDIT.md`](../PRE_PUBLISH_AUDIT.md)) |

## Validation Rules (`backend/ats_app/serializers.py`)
- `UserProfileSerializer.validate_openrouter_api_key`: strips whitespace; if non-empty, requires prefix `'sk-or-'`.
- `ManualLatexSubmissionSerializer.validate_latex_content`: rejects empty text and requires both `\begin{document}` and `\end{document}`.
- `CVUpdaterAgent.validate_manual_latex`: additionally verifies `latex_content.count('{') == latex_content.count('}')`.
- `PasswordChangeSerializer`: checks `user.check_password(old_password)` and `len(new_password) >= 8`.
