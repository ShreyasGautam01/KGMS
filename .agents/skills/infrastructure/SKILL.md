---
name: infrastructure
description: Infrastructure skill for Neo4j Docker setup, environment configuration, deployment procedures, and system prerequisites for the KGMS project.
---

# Infrastructure Skill

## Neo4j Setup
```bash
# Initial setup (one-time)
docker run --name neo4j-kgms -p 7474:7474 -p 7687:7687 -d \
  -e NEO4J_AUTH=neo4j/kgms_secure_2024 \
  neo4j:5-community

# Start existing container
docker start neo4j-kgms

# Check status
docker ps --filter name=neo4j-kgms

# Browser UI
# http://localhost:7474
```

> **Note**: APOC plugin is NOT required. All UUID generation uses Python `uuid.uuid4()`, and staging dedup uses denormalized Neo4j properties.

## Database Migrations (auto-run on backend startup)
```cypher
CREATE CONSTRAINT unique_topic IF NOT EXISTS FOR (t:Topic) REQUIRE t.name IS UNIQUE
CREATE CONSTRAINT unique_micro IF NOT EXISTS FOR (b:MicroBlock) REQUIRE b.id IS UNIQUE
CREATE VECTOR INDEX micro_embedding IF NOT EXISTS
  FOR (b:MicroBlock) ON (b.embedding)
  OPTIONS {indexConfig: {`vector.dimensions`: 1024, `vector.similarity_function`: 'cosine'}}
CREATE FULLTEXT INDEX topic_search IF NOT EXISTS FOR (t:Topic) ON EACH [t.name, t.rawContent]
```

## API Key Provisioning
| Provider | URL | Free Tier |
|----------|-----|-----------|
| Google AI Studio | https://aistudio.google.com | 15 RPM, 1M tok/day |
| Groq Cloud | https://console.groq.com | 30 RPM, 14.4K req/day |
| Cohere | https://dashboard.cohere.com | 100/min, 1000/month |

## Environment Configuration
1. Copy `backend/.env.example` → `backend/.env`
2. Fill in API keys from providers above
3. Neo4j credentials default to `neo4j/kgms_secure_2024`

## Startup Sequence
1. `docker start neo4j-kgms` — Database
2. `cd backend && venv\Scripts\activate && uvicorn app.main:app --reload --port 8000` — API
3. `cd frontend && npm run dev` — UI at localhost:5173

## Troubleshooting
- **Neo4j won't start**: Check Docker Desktop is running, port 7687 not in use
- **Backend 503 errors**: Neo4j container not running or not ready yet (wait 10-15s)
- **Embedding fallback**: If Cohere key missing, hashing fallback activates (lower quality but functional)
- **LLM errors**: Check `.env` keys are set; LiteLLM logs to console
