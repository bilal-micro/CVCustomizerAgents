# 04 — Data Layer & State Machines

Database engine configured in `backend/ats_project/settings.py:134-139`: **SQLite** (`BASE_DIR / 'db.sqlite3'`). All domain models live in `backend/ats_app/models.py`.

## Entity Relationship Summary
```text
auth.User (1) ──── (1) UserProfile
auth.User (1) ──── (N) Job
auth.User (1) ──── (N) ProcessRun
Job (1)       ──── (N) ProcessRun
ProcessRun (1) ─── (N) StageResult  [unique_together: (process_run, stage)]
```

## Model Schemas

### `UserProfile` (`models.py:8-33`)
| Field | Type | Notes |
|---|---|---|
| `user` | `OneToOneField(User, CASCADE, related_name='profile')` | Auto-created in `UserSerializer.create()` and lazily in `profile_view` |
| `openrouter_api_key` | `CharField(max_length=500, blank=True, null=True, default='')` | Plaintext storage *(flagged in `PRE_PUBLISH_AUDIT.md` H-1)* |
| `preferred_model` | `CharField(max_length=200, blank=True, null=True, default='')` | OpenRouter model slug (e.g., `openai/gpt-4o-mini`) |
| `created_at` / `updated_at` | `DateTimeField` | Auto timestamps |

### `Job` (`models.py:36-53`)
| Field | Type | Notes |
|---|---|---|
| `id` | `UUIDField(PK, default=uuid4)` | Non-editable UUID |
| `user` | `ForeignKey(User, CASCADE, null=True, blank=True, related_name='jobs')` | Owner scoping in `JobViewSet.get_queryset()` |
| `title` | `CharField(max_length=500)` | Target job title |
| `description` | `TextField` | Full job description |
| `latex_cv` | `TextField` | Updated in place upon Phase 2 completion or `force_complete` |
| `additional_skills` | `TextField(blank=True, default='')` | Optional candidate skills injected into Stage 3 prompt |
| `created_at` | `DateTimeField(auto_now_add=True)` | Default ordering: `-created_at` |

### `ProcessRun` (`models.py:56-83`)
| Field | Type | Default | Notes |
|---|---|---|---|
| `id` | `UUIDField(PK)` | `uuid4` | Run identifier |
| `user` | `ForeignKey(User, null=True, blank=True)` | — | Owner |
| `job` | `ForeignKey(Job, CASCADE)` | — | Target job |
| `status` | `CharField(30)` | `'pending'` | `pending`, `running`, `awaiting_manual_input`, `completed`, `failed`, `cancelled` |
| `retry_count` / `max_retries` | `PositiveIntegerField` | `0` / `3` | High-water mark retry counter across stages |
| `iteration_count` / `max_iterations` | `PositiveIntegerField` | `0` / `5` | Note: some code comments mention "max 3"; model default is `5` |
| `manual_latex_input` | `TextField(blank=True)` | `''` | Latest validated HITL LaTeX submission |
| `original_latex` | `TextField(blank=True)` | `''` | Snapshot of initial CV before optimization |
| `created_at` / `updated_at` | `DateTimeField` | auto | Default ordering: `-created_at` |

### `StageResult` (`models.py:86-119`)
| Field | Type | Notes |
|---|---|---|
| `id` | `UUIDField(PK)` | Stage identifier |
| `process_run` | `ForeignKey(ProcessRun, CASCADE, related_name='stage_results')` | Parent run |
| `stage` | `CharField(30)` | `keyword_extraction`, `cv_matching`, `cv_update`, `ats_rating` |
| `status` | `CharField(20)` | `pending`, `running`, `completed`, `failed` |
| `result` | `JSONField(default=dict, blank=True)` | Full structured agent JSON (or `{prompt, iteration_number, update_notes}`) |
| `rating` | `FloatField(null=True, blank=True)` | `0–100` stage quality metric |
| `notes` / `iteration_notes` / `manual_feedback` | `TextField(blank=True)` | `manual_feedback` stores serialized feedback JSON for next prompt |
| `iteration_number` | `IntegerField(default=0)` | Iteration index on `cv_update` |

- **Uniqueness Constraint:** `unique_together = ['process_run', 'stage']`. Re-running a stage in Iteration 2+ overwrites the existing `StageResult` row for that stage rather than appending historical snapshots.

## `ProcessRun` State Transitions
- `pending` → `running` (daemon thread enters `start_process`)
- `running` → `awaiting_manual_input` (Stage 3 generates prompt)
- `awaiting_manual_input` → `running` (`submit_manual_latex` spawns resume thread)
- `running` → `completed` (`ATS >= 80 && Match >= 75`, or `iteration_count >= max_iterations`)
- `running` → `failed` (unrecoverable exception or stage exceeds `max_retries`)
- `failed` → `running` (`POST /restart/` resets failed & downstream stages)
- `pending | running | awaiting_manual_input` → `cancelled` (new `run_process` lock cancels stale runs)
- `*` → `completed` (`POST /force_complete/` bypasses remaining agents)

## Django Admin (`backend/ats_app/admin.py`)
- Registers `JobAdmin` (inline `ProcessRunInline`), `ProcessRunAdmin` (inline `StageResultInline`), `StageResultAdmin`, and `UserProfileAdmin` (displays boolean `has_api_key` rather than raw key; uses `autocomplete_fields = ('user',)`).
