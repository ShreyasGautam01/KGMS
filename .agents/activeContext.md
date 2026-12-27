# KGMS — Active Context

## Current State (2026-12-14)

### Completed Work
- **Phases 1–5 Complete**: Security/data integrity, bug fixes, Neo4j vector/index performance, frontend hardening, and backend service/schema architecture refactoring.
- **Local Runtime Verified**: Docker (`neo4j-kgms`), Python 3.11 FastAPI backend (`:8000`), and Vite React frontend (`:5173`) configured and tested together.
- **Recursive Learner-Centric Evaluation & Improvements (3 Cycles)**:
  - **Cycle 1 (Reliability)**: Auto-disambiguated duplicate note titles (`Untitled Note (2)`), image persistence on note save/delete, HTML-stripped note search, enriched staging edge context + missing-endpoint approval guard, `"Any"` wildcards in structural queries + Semantic Search tab, targeted Quick Fix scans (`duplicates`, `orphans`, `consistency`) + `/api/optimize/status` polling.
  - **Cycle 2 (Manual Graph Synthesis & Inspection)**: Manual node/edge CRUD & CLI command API (`/api/graph/nodes`, `/api/graph/edges`, `/api/graph/command`), Topic-to-Topic edge support in `get_full_graph`, `CommandConnectBar` (`Ctrl+K` with typed commands, autocomplete, and guided link/node forms), `ConceptInspector` (full explanation, prerequisite/consequence traversal, inline Feynman revision, delete/link shortcuts), and `RelationshipView` enhancements (schema completeness hints & full content).
  - **Cycle 3 (Active Recall Study)**: `ActiveRecallView` mode alongside Table View and Graph View, interleaving concept recall and relational synthesis flashcards with spaced intra-session re-queueing.
- **Trusted Reputable-Source Heading Generation**: Added `POST /api/knowledge/from-headings` (`trusted_knowledge_service.py`) + `TrustedKnowledgeModal.jsx` to research headings across OpenAlex, arXiv, Wikipedia, Gemini Search Grounding, and SSRF-checked custom URLs, generating cited MicroBlocks/edges into Staging Inbox and/or inserting formatted sections directly under headings in `NoteEditor.jsx`. Updated `llm_router.py` fallback chains to active Gemini & Groq models.

## Key Context (Personal Use)
- Project is for **personal use on laptop** — runs locally on `http://localhost:5173` (UI) and `http://127.0.0.1:8000` (API) backed by `neo4j-kgms`.
- Supports both **AI-assisted extraction** (Gemini 2.5 Flash / Groq / Cohere) and **manual knowledge construction** (`Ctrl+K`).
