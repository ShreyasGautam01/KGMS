---
name: backend-api
description: Backend API development skill for FastAPI routers, Neo4j graph queries, LLM task routing, and service layer logic in the KGMS backend.
---

# Backend API Skill

## Scope
This skill covers all backend development in `backend/app/`:
- `routers/` — FastAPI route handlers
- `services/` — Business logic (graph_service, extraction, optimization, LLM routing, embeddings)
- `models/` — Pydantic schemas and enums
- `database/` — Neo4j driver management and migrations
- `config.py` — Environment settings

## Boundary Conditions
- **Never** interpolate user-provided strings directly into Cypher queries
- **Always** validate dynamic predicates against `ALLOWED_PREDICATES` set
- **Always** check `db_manager.get_driver()` returns non-None before use
- **Always** use `result.consume()` to check counters for delete operations
- LLM-generated Cypher must run in READ-ONLY sessions
- Staging items store denormalized lookup properties (`dataId`, `dataSourceId`, `dataTargetId`, `dataPredicate`) alongside the JSON `data_str` field

## Key Patterns
- Use `uuid.uuid4()` for all ID generation (not APOC)
- Enum values must use `.value` when serializing to JSON dicts
- `import os` goes at the TOP of files
- All service functions raise `ConnectionError` when Neo4j is unavailable
- Routers catch `ConnectionError` and return HTTP 503

## LLM Task Names
```python
"extract_components"  # Note → MicroBlocks + edges (Gemini primary)
"parse_image"         # Vision parsing of uploaded images (Gemini only)
"translate_query"     # NL → Cypher translation (Groq primary)
"classify_node"       # Global connection proposals (Groq primary)
"deep_analysis"       # Full graph analysis (Gemini primary)
```
