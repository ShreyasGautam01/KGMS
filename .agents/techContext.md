# KGMS — Technical Context

## System Prerequisites
- **Python**: 3.11+ (for backend)
- **Node.js**: 20+ (for frontend)
- **Docker Desktop**: Required for Neo4j container
- **OS**: Windows 11 (primary dev environment)

## Backend Dependencies (requirements.txt)
| Package | Version | Purpose |
|---------|---------|---------|
| fastapi | >=0.115.0 | Async web framework |
| uvicorn[standard] | >=0.30.0 | ASGI server |
| neo4j | >=5.20.0 | Async Neo4j Python driver |
| litellm | >=1.40.0 | Multi-provider LLM abstraction |
| python-dotenv | >=1.0.0 | .env file loading |
| pydantic | >=2.7.0 | Data validation/serialization |
| pydantic-settings | >=2.3.0 | Settings management from env |
| httpx | >=0.27.0 | Async HTTP client (Cohere API) |
| python-multipart | >=0.0.9 | File upload parsing |

## Frontend Dependencies (package.json)
| Package | Version | Purpose |
|---------|---------|---------|
| react | ^19.1.0 | UI framework |
| react-dom | ^19.1.0 | React DOM renderer |
| @tiptap/react | ^3.26.1 | Rich text editor |
| @tiptap/starter-kit | ^3.26.1 | Editor extensions bundle |
| @tiptap/extension-image | ^3.26.1 | Image support in editor |
| @tiptap/extension-placeholder | ^3.26.1 | Placeholder text |
| axios | ^1.18.0 | HTTP client |
| cytoscape | ^3.34.0 | Graph rendering engine |
| cytoscape-cose-bilkent | ^4.1.0 | Force-directed layout |
| cytoscape-dagre | ^4.0.0 | Hierarchical layout |
| react-cytoscapejs | ^2.0.0 | React wrapper for Cytoscape |
| react-dropzone | ^15.0.0 | File drag-and-drop |
| react-hot-toast | ^2.6.0 | Toast notifications |
| lucide-react | ^1.18.0 | Icon library |
| zustand | ^5.0.14 | State management |
| @vitejs/plugin-react | ^6.0.2 | Vite React plugin (dev) |
| vite | ^8.0.12 | Build tool (dev) |

## Third-Party API Dependencies

### Google AI Studio (Gemini)
- **Key**: `GEMINI_API_KEY` in `.env`
- **Model**: `gemini-2.5-flash`
- **Free Tier**: 15 RPM, 1M tokens/day
- **Used For**: Extraction, deep analysis, image parsing

### Groq Cloud
- **Key**: `GROQ_API_KEY` in `.env`
- **Model**: `llama-3.3-70b-versatile`
- **Free Tier**: 30 RPM, 14,400 requests/day
- **Used For**: Query translation, node classification

### Cohere
- **Key**: `COHERE_API_KEY` in `.env`
- **Model**: `embed-english-v3.0`
- **Free Tier**: 100 calls/min, 1000 calls/month
- **Used For**: 1024-dim text embeddings for semantic search
- **Fallback**: Deterministic feature hashing (zero-API, offline)

### Neo4j (Self-Hosted)
- **Docker Image**: `neo4j:5-community`
- **Ports**: 7474 (HTTP browser), 7687 (Bolt protocol)
- **Auth**: `neo4j / kgms_secure_2024`
- **Container Name**: `neo4j-kgms`
- **Startup**: `docker start neo4j-kgms`

## Environment Variables (.env)
```env
GEMINI_API_KEY=<from aistudio.google.com>
GROQ_API_KEY=<from console.groq.com>
COHERE_API_KEY=<from dashboard.cohere.com>
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=kgms_secure_2024
```

## Development Commands
```bash
# Backend
cd backend
python -m venv venv
venv\Scripts\activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# Frontend
cd frontend
npm install
npm run dev          # Dev server at localhost:5173
npm run build        # Production build

# Neo4j
docker start neo4j-kgms
# Browser UI: http://localhost:7474
```
