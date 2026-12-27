from fastapi import APIRouter
from app.models.schemas import QueryRequest, QueryResponse
from app.services import graph_service
from app.services.llm_router import run_llm_task
from app.utils.text_utils import strip_llm_code_fences

router = APIRouter(prefix="/query", tags=["Query"])

_CYPHER_SYS_PROMPT = (
    "You are a Cypher query generator for a note-taking graph.\n"
    "Graph schema:\n- Topics: (:Topic {name})\n- MicroBlocks: (:MicroBlock {id, type, title, content, embedding})\n"
    "- Containment: (:Topic)-[:CONTAINS]->(:MicroBlock)\n"
    "- Relations: (:MicroBlock)-[:ENABLES|EXTENDS|PART_OF|EXEMPLIFIES|CONTRADICTS|ANALOGOUS_TO|RELATES_TO]->(:MicroBlock)\n"
    "Rules:\n- Read-only MATCH queries ONLY. Never emit CREATE, MERGE, SET, DELETE, REMOVE, or DROP.\n"
    "- Return the paths or nodes/relationships.\n- Maximum LIMIT 25.\n"
    "- Output ONLY the Cypher query text. Do NOT include markdown code block formatting (```cypher) or any explanation."
)


@router.post("", response_model=QueryResponse)
async def query_graph(req: QueryRequest):
    if req.mode == "semantic":
        if not (req.query or "").strip():
            return QueryResponse(nodes=[], edges=[], highlightedPath=[])
        matched = await graph_service.semantic_search(req.query, top_k=6)
        nodes = [{"data": {"id": n["id"], "label": n["title"] or n["id"], "type": n["type"], "content": n["content"], "parent": n.get("parentTopic"), "score": n.get("score")}} for n in matched]
        ids = [n["id"] for n in matched]
        return QueryResponse(nodes=nodes, edges=await graph_service.get_edges_between_nodes(ids), highlightedPath=ids)

    if req.mode == "structural":
        parts = [p.strip() for p in req.query.split("->")]
        if len(parts) != 3:
            raise ValueError("Invalid structural query format. Use: SourceType -> Predicate -> TargetType")
        res = await graph_service.structural_query(*parts)
        return QueryResponse(nodes=res["nodes"], edges=res["edges"], highlightedPath=res["highlightedPath"])

    if not (req.query or "").strip():
        raise ValueError("Query cannot be empty.")
    raw = await run_llm_task("translate_query", [{"role": "system", "content": _CYPHER_SYS_PROMPT}, {"role": "user", "content": f"Translate the following natural language query into a Neo4j Cypher query:\nQuery: {req.query}"}])
    safe_cypher = graph_service.validate_readonly_cypher(strip_llm_code_fences(raw).strip())
    res = await graph_service.execute_custom_query(safe_cypher)
    return QueryResponse(nodes=res["nodes"], edges=res["edges"], highlightedPath=[n["data"]["id"] for n in res["nodes"]], cypher=safe_cypher)


@router.post("/structural", response_model=QueryResponse)
async def query_structural(req: QueryRequest):
    req.mode = "structural"
    return await query_graph(req)


@router.post("/natural", response_model=QueryResponse)
async def query_natural(req: QueryRequest):
    req.mode = "natural"
    return await query_graph(req)
