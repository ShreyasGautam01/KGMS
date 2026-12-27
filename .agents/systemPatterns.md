# KGMS — System Patterns

## Architecture Overview

```
┌─────────────┐    HTTP/REST    ┌──────────────────┐    Bolt    ┌──────────┐
│   Frontend   │ ◄────────────► │   Backend API    │ ◄────────► │  Neo4j   │
│  Vite+React  │   localhost    │    FastAPI        │  :7687     │ Community│
│  :5173       │                │    :8000          │            │  5.x     │
└─────────────┘                └──────────────────┘            └──────────┘
                                       │
                          ┌────────────┼────────────┐
                          ▼            ▼            ▼
                     ┌─────────┐ ┌─────────┐ ┌──────────┐
                     │ Gemini  │ │  Groq   │ │ Cohere   │
                     │ 2.5Flash│ │ Llama70B│ │ Embed v3 │
                     └─────────┘ └─────────┘ └──────────┘
```

## Technology Stack

### Backend
| Layer | Technology | Purpose |
|-------|-----------|---------|
| Framework | FastAPI 0.115+ | Async REST API |
| Database | Neo4j 5.x Community (Docker) | Graph storage |
| LLM Router | LiteLLM 1.40+ | Multi-provider model abstraction |
| Primary LLM | Gemini 2.5 Flash (free tier) | Extraction, deep analysis, vision |
| Fast LLM | Groq Llama-3.3-70B (free tier) | Query translation, classification |
| Embeddings | Cohere embed-english-v3.0 (free tier) | 1024-dim vectors for semantic search |
| Embedding Fallback | Deterministic feature hashing | Zero-dependency offline fallback |

### Frontend
| Layer | Technology | Purpose |
|-------|-----------|---------|
| Build Tool | Vite 8.x | Fast dev server + HMR |
| Framework | React 19.x | Component UI |
| State | Zustand 5.x | Lightweight global state |
| Rich Text Editor | TipTap 3.x (StarterKit) | Note editing with formatting |
| Graph Rendering | Cytoscape.js 3.34 + react-cytoscapejs | Interactive knowledge graph |
| Graph Layouts | cose-bilkent, dagre | Force-directed + hierarchical |
| HTTP Client | Axios 1.18 | API communication |
| Notifications | react-hot-toast 2.6 | User feedback toasts |
| Icons | lucide-react 1.18 | Consistent icon set |
| File Upload | react-dropzone 15 | Image drag-and-drop |

## Routing Architecture

### Backend API Routes
```
/api/health              GET    → Health check + API key status
/api/notes               GET    → List all notes
/api/notes               POST   → Create note
/api/notes/{id}          GET    → Get note by ID
/api/notes/{id}          PUT    → Update note
/api/notes/{id}          DELETE → Delete note
/api/notes/upload-image  POST   → Upload image file
/api/graph               GET    → Full Cytoscape-formatted graph
/api/graph/topic/{name}/expand  GET → Expand topic MicroBlocks
/api/staging             GET    → Pending staging items
/api/staging/{id}/approve  PATCH → Approve staging item
/api/staging/{id}/dismiss  PATCH → Dismiss staging item
/api/consolidate/{id}    POST   → Consolidate single note
/api/consolidate/all     POST   → Consolidate all notes
/api/knowledge/from-headings POST → Research trusted sources for headings & synthesize notes/MicroBlocks
/api/graph/nodes         POST   → Manually create MicroBlock concept
/api/graph/nodes/{id}    PUT/DELETE → Edit or delete MicroBlock concept
/api/graph/edges         POST/DELETE → Manually create or delete Topic/MicroBlock edges
/api/graph/command       POST   → Execute CLI-style node/edge command
/api/query               POST   → Unified query (natural/structural/semantic)
/api/query/natural       POST   → Natural language query shortcut
/api/query/structural    POST   → Structural query shortcut
/api/optimize/quick-fix  POST   → Quick duplicate/orphan/consistency scan
/api/optimize/deep-analysis POST → Background deep analysis
/api/optimize/status     GET    → Live deep-analysis job progress
```

### Frontend State Stores
- `noteStore.js` → Note CRUD, draft management, search/sort
- `graphStore.js` → Cytoscape elements, topic expansion, highlights
- `stagingStore.js` → Staging items, filters, approve/dismiss

## Graph Schema (Neo4j)

### Node Labels
- `:Topic` — High-level note (compound parent)
- `:MicroBlock` — Atomic concept block (child of Topic)
- `:StagingItem` — Pending AI suggestion

### MicroBlock Types (NodeType enum)
- `Definition` 🔵 — Core definitions, explanations
- `Feature` 🟣 — Characteristics, properties, mechanisms
- `Pro` 🟢 — Advantages, benefits, strengths
- `Con` 🔴 — Disadvantages, limitations, weaknesses
- `Example` 🟠 — Use cases, instances, illustrations

### Relationship Types (EdgePredicate enum)
- `ENABLES` → Prerequisite/causes/leads-to
- `CONTRADICTS` → Conflicts/limits/argues-against
- `EXEMPLIFIES` → Example/instance/demonstration-of
- `RELATES_TO` → General conceptual relation
- `ANALOGOUS_TO` → Structural analogy across domains

### Containment
- `(:Topic)-[:CONTAINS]->(:MicroBlock)`

## Design System

### Color Palette (Dark Theme)
```css
--bg-primary: #09090b       /* App background */
--bg-secondary: #18181b     /* Panel background */
--accent-violet: #8b5cf6    /* Primary accent */
--accent-cyan: #06b6d4      /* Secondary accent */
--node-definition: #3b82f6  /* Blue — Definitions */
--node-feature: #8b5cf6     /* Purple — Features */
--node-pro: #22c55e         /* Green — Pros */
--node-con: #ef4444         /* Red — Cons */
--node-example: #f59e0b     /* Orange — Examples */
```

### Typography
- Primary: `Inter` (Google Fonts)
- Monospace: `JetBrains Mono` (code blocks)

## LLM Task Routing
```
extract_components    → Gemini 2.5 Flash / Flash Latest → Groq GPT-OSS 120B / Qwen3.8 27B
parse_image           → Gemini 2.5 Flash / Flash Latest / 2.5 Pro (vision required)
translate_query       → Groq GPT-OSS 120B / Qwen3.8 27B → Gemini 2.5 Flash
classify_node         → Groq GPT-OSS 120B / Qwen3.8 27B → Gemini 2.5 Flash
deep_analysis         → Gemini 2.5 Flash / Flash Latest → Groq GPT-OSS 120B / Qwen3.8 27B
synthesize_from_sources → Gemini 2.5 Flash / Flash Latest → Groq GPT-OSS 120B / Qwen3.8 27B
```

## Security Patterns
- All dynamic Cypher predicates validated against `ALLOWED_PREDICATES` whitelist
- LLM-generated Cypher queries run in READ-ONLY transactions
- Staging data uses denormalized properties (no APOC dependency)
- CORS restricted to localhost:5173
