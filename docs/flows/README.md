# Excalidraw v2 Architecture & Flow Diagrams

This directory contains 5 focused, editable **Excalidraw v2** (`.excalidraw`) diagrams documenting the verified architecture, runtime lifecycle, state machine, multi-agent internals, and auth/deployment topology of **ATS Agentic (`CVCustomizerAgents`)**.

## How to Open
- **Web:** Open [excalidraw.com](https://excalidraw.com) → **Menu → Open** → select any `.excalidraw` file.
- **VS Code / IDE:** Install the *Excalidraw* extension (`pomdtr.excalidraw-editor`) and click any file below.

## Diagram Index

| # | File | Purpose | Key Source Files / Symbols |
|---|---|---|---|
| 1 | [`01_system_architecture.excalidraw`](01_system_architecture.excalidraw) | High-level system topology: Browser, Nginx `/cv-ats/`, React 19 SPA, Django 6/DRF, daemon thread worker, SQLite, OpenRouter API & External LLM | `docker-compose.yml`, `frontend/nginx.conf`, `frontend/src/api/index.ts`, `backend/ats_app/views.py`, `backend/ats_app/services/llm_service.py` |
| 2 | [`02_core_request_lifecycle.excalidraw`](02_core_request_lifecycle.excalidraw) | End-to-end execution lifecycle: Job submit → atomic lock & auto-cancel → Phase 1 → HITL pause → LaTeX validation → Phase 2 rating → completion gate (`ATS >= 80 && Match >= 75`) + restart/force-complete | `JobViewSet.run_process`, `OrchestratorAgent.start_process`, `OrchestratorAgent.resume_after_manual_input`, `ProcessRunViewSet.submit_manual_latex`, `ProcessDetail.tsx` |
| 3 | [`03_data_and_state_flow.excalidraw`](03_data_and_state_flow.excalidraw) | Domain entity relationships (`User`, `UserProfile` with `EncryptedTextField`, `Job`, `ProcessRun`, `StageResult`), Fernet/MultiFernet encryption & `encrypt_api_keys` rotation flow, and `ProcessRun` state transitions | `backend/ats_app/models.py`, `backend/ats_app/fields.py`, `backend/ats_app/services/encryption.py`, `backend/ats_app/management/commands/encrypt_api_keys.py`, `backend/ats_app/agents/orchestrator.py` |
| 4 | [`04_multi_agent_pipeline.excalidraw`](04_multi_agent_pipeline.excalidraw) | Deep dive into the 4 pipeline stages, 6-sub-agent `CVMatcherAgent`, deterministic `fuzzywuzzy` + synonym matcher, `CVUpdaterAgent` validator, `ATSRaterAgent` (`temp=0`), and `LLMService` 7-strategy JSON recovery | `keyword_extractor.py`, `keyword_matcher.py`, `cv_matcher.py`, `match_evaluator.py`, `keyword_prioritizer.py`, `keyword_gap_analyzer.py`, `cv_updater.py`, `ats_rater.py`, `llm_service.py` |
| 5 | [`05_auth_and_subpath_deployment.excalidraw`](05_auth_and_subpath_deployment.excalidraw) | SimpleJWT auth, encrypted write-only BYOK OpenRouter profile lifecycle (`has_api_key`/`api_key_masked`), hardened `ProfilePage` / sanitized Axios client, 21 backend tests, and Docker Compose & Nginx `/cv-ats/` subpath routing | `authentication.py`, `serializers.py`, `fields.py`, `services/encryption.py`, `admin.py`, `tests.py`, `settings.py`, `AuthContext.tsx`, `ProfilePage.tsx`, `api/index.ts`, `vite.config.ts`, `frontend/nginx.conf`, `docker-compose.yml` |
