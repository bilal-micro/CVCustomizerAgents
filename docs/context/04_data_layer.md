# 04 — Data Layer & State Machines

Database engine configured in `backend/ats_project/settings.py:143-144`: **SQLite** (`BASE_DIR / 'db.sqlite3'`). All domain models live in `backend/ats_app/models.py`, with custom field encryption in `backend/ats_app/fields.py` and `backend/ats_app/services/encryption.py`.

## Entity Relationship Summary
```text
auth.User (1) ──── (1) UserProfile
auth.User (1) ──── (N) Job
auth.User (1) ──── (N) ProcessRun
Job (1)       ──── (N) ProcessRun
ProcessRun (1) ─── (N) StageResult  [unique_together: (process_run, stage)]
```

## Model Schemas

### `UserProfile` (`models.py:10-34`)
| Field | Type | Notes |
|---|---|---|
| `user` | `OneToOneField(User, CASCADE, related_name='profile')` | Auto-created in `UserSerializer.create()` and lazily in `profile_view` |
| `openrouter_api_key` | `EncryptedTextField(blank=True, null=True, default='')` | Fernet/MultiFernet ciphertext at rest (`enc:v1:...`); empty string and `NULL` stored as-is so presence checks stay accurate |
| `preferred_model` | `CharField(max_length=200, blank=True, null=True, default='')` | OpenRouter model slug (e.g., `openai/gpt-4o-mini`) |
| `created_at` / `updated_at` | `DateTimeField` | Auto timestamps |

#### `EncryptedTextField` Behavior (`backend/ats_app/fields.py:12-42`)
- Extends `models.TextField` so Fernet ciphertexts exceeding 500 chars are never truncated.
- `get_prep_value()` calls `encrypt_value()` idempotently on non-empty values (including queryset `.update()`); `None` and `""` stay untouched.
- `from_db_value()` strictly decrypts `enc:v1:` tokens (raising `DecryptionError` on wrong key or tampered data). Legacy unencrypted values log a warning without leaking the secret and pass through to support zero-downtime backfill.
- **ORM Caveat:** Because Fernet uses a random IV per write, exact-match ORM filters (e.g., `.filter(openrouter_api_key=...)`) will not match stored rows.

#### Key Backfill & Rotation Command (`backend/ats_app/management/commands/encrypt_api_keys.py`)
| Command | Purpose |
|---|---|
| `python manage.py encrypt_api_keys --dry-run` | Scans `ats_app_userprofile` via raw SQL and prints counts (`encrypted`, `rotated`, `already_encrypted`, `empty`) without mutating DB or logging keys |
| `python manage.py encrypt_api_keys` | Backfills legacy plaintext rows atomically with `enc:v1:` ciphertext using primary key in `FIELD_ENCRYPTION_KEYS` |
| `python manage.py encrypt_api_keys --rotate` | Decrypts existing ciphertexts with any key in `FIELD_ENCRYPTION_KEYS` and re-encrypts them with the primary key; aborts with `CommandError` before committing if any row fails decryption |

> **Migration Note:** `backend/ats_app/migrations/` is not currently tracked in the working tree. When deploying onto an existing database, run `python manage.py makemigrations && python manage.py migrate`, then run `encrypt_api_keys --dry-run` followed by `encrypt_api_keys`.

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
- Registers `JobAdmin` (inline `ProcessRunInline`), `ProcessRunAdmin` (inline `StageResultInline`), `StageResultAdmin`, and `UserProfileAdmin` (`admin.py:39-52`: sets `exclude = ('openrouter_api_key',)` and `readonly_fields = ('has_api_key', 'created_at', 'updated_at')` so admins never view decrypted keys in the change form; uses `autocomplete_fields = ('user',)`).
