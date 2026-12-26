# 03 — Multi-Agent Pipeline & `LLMService`

## Orchestrator (`backend/ats_app/agents/orchestrator.py`)
`OrchestratorAgent(user=user)` requires a `User` with a valid `UserProfile` containing both non-empty `openrouter_api_key` and `preferred_model` (raises `ValueError` immediately otherwise). Reading `profile.openrouter_api_key` (`orchestrator.py:51`) transparently decrypts the stored `enc:v1:` ciphertext in memory via `EncryptedTextField.from_db_value`; the plaintext key is passed only to `LLMService(api_key=..., model=...)` and is never persisted back unencrypted or returned via API.

### Fixed Stage Order
```python
STAGE_ORDER = [
    'keyword_extraction',
    'cv_matching',
    'cv_update',
    'ats_rating',
]
```

### Two-Phase Workflow
- **Phase 1 — Initial Analysis (`start_process`):**
  1. Persists `original_latex` on `ProcessRun` if blank.
  2. Executes `keyword_extraction` with retry loop (`<= max_retries`, default `3`).
  3. Executes `cv_matching` (runs `CVMatcherAgent(include_advanced_analysis=True)`).
  4. Calls `_run_iteration_loop`: increments `iteration_count` (`1`), generates Iteration 1 prompt via `cv_updater`, sets `ProcessRun.status = 'awaiting_manual_input'`, and **exits** thread cleanly.
- **Phase 2 — Iterative Optimization (`resume_after_manual_input`):**
  1. Re-runs `cv_matching` against `process_run.manual_latex_input`.
  2. Runs `ats_rating` via `ATSRaterAgent.run(..., temperature=0)`.
  3. Updates `job.latex_cv = new_latex`.
  4. Evaluates gate (`_evaluate_results`): `ats_score >= 80.0 and match_rate >= 75.0`.
     - If met → `_complete_process("CV meets criteria")`.
     - Else if `current_iteration >= max_iterations` (default `5`) → `_complete_process("Max iterations reached")`.
     - Else → `_prepare_feedback_for_next_iteration` (saves JSON feedback to `cv_update.manual_feedback`) → `_continue_to_next_iteration` (increments `iteration_count`, generates feedback-informed prompt, pauses at `awaiting_manual_input`).

### Stage Retry & Scoring Rules (`orchestrator.py:591-618`)
A stage triggers retry (up to `max_retries`) if:
- `result.get("parse_error")` is truthy
- `keyword_extraction`: missing both `hard_skills` and `keywords`
- `cv_matching`: `match_rate is None`
- `cv_update`: `prompt` missing
- `ats_rating`: `ats_score is None`

Stage `rating` (`0–100`) recorded in `StageResult.rating`:
- `parse_error` → `0.0`
- `keyword_extraction` → `min(len(hard_skills) + len(keywords), 20) / 20 * 100`
- `cv_matching` → `match_rate`
- `cv_update` → `100.0` if `prompt` else `30.0`
- `ats_rating` → `ats_score`

### Failure Recovery (`restart_from_failure`)
1. Scans `STAGE_ORDER` for the first `StageResult` with `status == 'failed'`.
2. Verifies every preceding stage is `'completed'`.
3. Resets the failed stage and all subsequent stages to `'pending'` (preserving completed stages).
4. Dispatches:
   - `keyword_extraction` → `start_process()`
   - `cv_matching` → `_execute_cv_matching()` then `_run_iteration_loop()`
   - `cv_update` → `_run_iteration_loop()` using `manual_latex_input or job.latex_cv`
   - `ats_rating` → `resume_after_manual_input()`

---

## Agent Inventory (9 Files under `backend/ats_app/agents/`)

| Agent File | Class(es) | Uses LLM? | Temp | Role & Output |
|---|---|---|---|---|
| `keyword_extractor.py` | `KeywordExtractorAgent` | Yes | `0.3` | Extracts prioritized `hard_skills`, `soft_skills`, `qualifications`, `keywords`, `must_have`, `nice_to_have` (priority `1–10`, `placement_hints`, `confidence`) + `job_notes` |
| `keyword_matcher.py` | `EnhancedKeywordMatcherAgent` | **No** (Deterministic) | — | Case-insensitive exact match → `SKILL_SYNONYMS` (score `95`) → quantification regex (`years`, degrees, score `90`) → `fuzzywuzzy` `token_sort_ratio` (`SIMILARITY_THRESHOLD=85`, `MAX_CANDIDATES=3`) + `FALSE_POSITIVE_PATTERNS` guard + LaTeX section detection & `effectiveness_score` |
| `cv_matcher.py` | `CVMatcherAgent`, `SectionAnalyzerAgent`, `AnalysisSynthesizerAgent` | Yes (2 LLM sub-agents) | `0.3` / `0.5` | Coordinates 6 sub-agents: Matcher → SectionAnalyzer → MatchEvaluator → Prioritizer (adv) → GapAnalyzer (adv) → AnalysisSynthesizer |
| `match_evaluator.py` | `MatchEvaluatorAgent` | Yes | `0.4` | Finds 3–7 strengths/weaknesses, weighted `match_rate` (40% keyword coverage, 40% section relevance, 20% content quality), `evaluation_summary`, `detailed_feedback` |
| `keyword_prioritizer.py` | `KeywordPrioritizerAgent` | Yes | `0.4` | Produces `priority_order`, `critical_gaps`, `enhancement_opportunities`, `summary` |
| `keyword_gap_analyzer.py` | `KeywordGapAnalyzerAgent` | Yes | `0.5` | Produces `section_gaps`, `density_improvements`, `action_plan` (`immediate`/`short_term`/`long_term`), `priority_score` (0–10) |
| `cv_updater.py` | `CVUpdaterAgent` | **No** (Prompt Builder) | — | Generates `INITIAL_PROMPT_TEMPLATE` (iter 1) or `ITERATION_PROMPT_TEMPLATE` (iter >= 2) with optional `additional_skills`, strict "Skill Translation" rules (no hallucinated tools, organic embedding), LaTeX `$` safety rules, and `validate_manual_latex()` |
| `ats_rater.py` | `ATSRaterAgent` | Yes | `0` | Strict ATS scoring rubric returning `ats_score`, `parsing_safety_score`, `ats_breakdown`, `recruiter_appeal`, `parsing_risks`, `strong_points`, `weak_points`, `expected_interview_questions`, `improvement_suggestions`, `overall_assessment` |
| `orchestrator.py` | `OrchestratorAgent`, `ProcessCancelledException` | Coordinator | — | Manages full process lifecycle, locking checks, retries, HITL pause/resume, feedback, and failure restart |

### Deterministic Matcher Details (`keyword_matcher.py`)
- **Hard skill strictness:** Categories in `['hard', 'technical', 'programming']` skip fuzzy matching (require exact/synonym/quantification match) to prevent false positives like matching `Java` to `JavaScript`.
- **Synonyms (`SKILL_SYNONYMS`):** `git`, `machine learning`, `natural language processing`, `kubernetes`, `docker`, `ci/cd`, `python`.
- **False positive guard (`FALSE_POSITIVE_PATTERNS`):** Filters technical phrases like `inter-service communication`, `queue management`, `data management`, `management system` from matching soft skills.
- **Note on unused settings:** `USE_LLM_VALIDATION`, `LLM_VALIDATION_THRESHOLD_LOW/HIGH` are defined in `settings.py` and imported in `keyword_matcher.py:13-15`, but `EnhancedKeywordMatcherAgent` currently runs purely deterministically with zero LLM calls.

---

## `LLMService` (`backend/ats_app/services/llm_service.py`)
- Active provider: `'openrouter'` (`POST {OPENROUTER_BASE_URL}/chat/completions`, `timeout=600`, `max_tokens=32768`, default `temperature=0.3`). Ollama code path remains with a `DeprecationWarning`.
- Headers sent: `Authorization: Bearer {self.api_key}`, `Content-Type: application/json`, `HTTP-Referer: https://github.com`, `X-Title: ATS-Agentic`.
- **7-Strategy `generate_json()` Recovery Pipeline:**
  1. Strip leading/trailing ```` ```json ```` / ```` ``` ```` fences → direct `json.loads(raw)`.
  2. Slice between first `{` and last `}` → `json.loads`.
  3. Split by ```` ``` ```` and try parsing odd-indexed fenced blocks.
  4. Count naive brace/bracket deltas and append missing `}` / `]`.
  5. Run `_sanitize_json_string()` (currently a pass-through hook) + brace slice.
  6. Detect truncation via `_is_truncated_json()` (unclosed braces/brackets/odd quotes accounting for escapes) → `_complete_truncated_json()` closes trailing quote, then inner `]`, then outer `}`.
  7. Aggressive string-aware balancing pass closing quotes, arrays, and objects in reverse nesting order.
  - All strategies pass through `_ensure_dict_result()` (wraps lists as `{"data": ..., "_type": "list_wrapped"}`).
  - Final fallback if all 7 fail: `{"raw_response": raw, "parse_error": "Failed to extract valid JSON"}` (which triggers orchestrator retry).
