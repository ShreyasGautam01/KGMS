from fastapi import APIRouter, HTTPException
from app.models.schemas import QueryRequest, QueryResponse
from app.services import graph_service
from app.services.llm_router import run_llm_task
from app.utils.text_utils import strip_llm_code_fences

router = APIRouter(prefix="/query", tags=["Query"])

@router.post("", response_model=QueryResponse)
async def query_graph(req: QueryRequest):
    """
    Handles natural language, structural, or semantic search queries on the graph.
    """
    try:
        if req.mode == "semantic":
            if not (req.query or "").strip():
                return QueryResponse(nodes=[], edges=[], highlightedPath=[])
            matched_nodes = await graph_service.semantic_search(req.query, top_k=6)
            nodes = []
            highlighted_ids = []
            for n in matched_nodes:
                highlighted_ids.append(n["id"])
                nodes.append({
                    "data": {
                        "id": n["id"],
                        "label": n["title"] or n["id"],
                        "type": n["type"],
                        "content": n["content"],
                        "parent": n.get("parentTopic"),
                        "score": n.get("score"),
                    }
                })
            connecting_edges = await graph_service.get_edges_between_nodes(highlighted_ids)
            return QueryResponse(nodes=nodes, edges=connecting_edges, highlightedPath=highlighted_ids)

        elif req.mode == "structural":
            # Expects format: SourceType -> Predicate -> TargetType
            parts = req.query.split("->")
            if len(parts) != 3:
                raise HTTPException(
                    status_code=400,
                    detail="Invalid structural query format. Use: SourceType -> Predicate -> TargetType"
                )
            src_type = parts[0].strip()
            pred = parts[1].strip()
            tgt_type = parts[2].strip()

            try:
                result = await graph_service.structural_query(src_type, pred, tgt_type)
            except ValueError as e:
                raise HTTPException(status_code=400, detail=str(e))

            return QueryResponse(
                nodes=result["nodes"],
                edges=result["edges"],
                highlightedPath=result["highlightedPath"]
            )

        else:  # natural language
            if not (req.query or "").strip():
                raise HTTPException(status_code=400, detail="Query cannot be empty.")

            prompt = f"Translate the following natural language query into a Neo4j Cypher query:\nQuery: {req.query}"

            messages = [
                {
                    "role": "system",
                    "content": (
                        "You are a Cypher query generator for a note-taking graph.\n"
                        "Graph schema:\n"
                        "- Topics: (:Topic {name})\n"
                        "- MicroBlocks: (:MicroBlock {id, type, title, content, embedding})\n"
                        "- Containment: (:Topic)-[:CONTAINS]->(:MicroBlock)\n"
                        "- Relations: (:MicroBlock)-[:ENABLES|EXTENDS|PART_OF|EXEMPLIFIES|CONTRADICTS|ANALOGOUS_TO|RELATES_TO]->(:MicroBlock)\n"
                        "Rules:\n"
                        "- Read-only MATCH queries ONLY. Never emit CREATE, MERGE, SET, DELETE, REMOVE, or DROP.\n"
                        "- Return the paths or nodes/relationships.\n"
                        "- Maximum LIMIT 25.\n"
                        "- Output ONLY the Cypher query text. Do NOT include markdown code block formatting (```cypher) or any explanation."
                    )
                },
                {"role": "user", "content": prompt}
            ]

            raw_cypher = await run_llm_task("translate_query", messages)
            cleaned_cypher = strip_llm_code_fences(raw_cypher).strip()

            try:
                safe_cypher = graph_service.validate_readonly_cypher(cleaned_cypher)
                res = await graph_service.execute_custom_query(safe_cypher)
            except ValueError as ve:
                raise HTTPException(status_code=400, detail=str(ve))

            highlighted_ids = [n["data"]["id"] for n in res["nodes"]]
            return QueryResponse(
                nodes=res["nodes"],
                edges=res["edges"],
                highlightedPath=highlighted_ids,
                cypher=safe_cypher,
            )

    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/structural", response_model=QueryResponse)
async def query_structural(req: QueryRequest):
    """Structural query shortcut endpoint."""
    req.mode = "structural"
    return await query_graph(req)

@router.post("/natural", response_model=QueryResponse)
async def query_natural(req: QueryRequest):
    """Natural language query shortcut endpoint."""
    req.mode = "natural"
    return await query_graph(req)
