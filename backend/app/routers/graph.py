import json
from fastapi import APIRouter, Response
from app.models.schemas import (
    GraphCommandRequest, GraphCommandResponse, ManualEdgeCreate, ManualEdgeDelete,
    ManualEdgeUpdate, ManualNodeCreate, ManualNodeUpdate, ReviewNodeRequest, ReviewNodeResponse, StatusResponse,
)
from app.services import graph_service
from app.services.predicate_registry import CANONICAL_PREDICATE_ORDER, PREDICATE_SPECS

router = APIRouter(prefix="/graph", tags=["Graph"])


@router.get("/predicates")
async def list_predicates():
    return [PREDICATE_SPECS[k] for k in CANONICAL_PREDICATE_ORDER]


@router.get("")
async def get_graph_data(skip: int = 0, limit: int = 50):
    return await graph_service.get_full_graph(skip=skip, limit=limit)


@router.get("/topic/{topic_name}/expand")
async def expand_topic(topic_name: str):
    return await graph_service.expand_topic_blocks(topic_name)


@router.post("/nodes")
async def create_manual_node(req: ManualNodeCreate):
    return await graph_service.create_manual_node(req.topic_name, req.type.value, req.title, req.content, req.id, req.citations)


@router.put("/nodes/{node_id}")
async def update_manual_node(node_id: str, req: ManualNodeUpdate):
    updated = await graph_service.update_manual_node(node_id, req.title, req.type.value if req.type else None, req.content)
    if not updated:
        raise LookupError("Concept node not found")
    return updated


@router.delete("/nodes/{node_id}", response_model=StatusResponse)
async def delete_manual_node(node_id: str):
    if not await graph_service.delete_manual_node(node_id):
        raise LookupError("Concept node not found")
    return StatusResponse(status="success", message="Concept node deleted")


@router.post("/edges")
async def create_manual_edge(req: ManualEdgeCreate):
    return await graph_service.create_manual_edge(req.source_id, req.target_id, req.predicate, req.confidence, req.verbalLabel, req.rationale, req.flip_on_passive)


@router.delete("/edges", response_model=StatusResponse)
async def delete_manual_edge(req: ManualEdgeDelete):
    if not await graph_service.delete_manual_edge(req.source_id, req.predicate, req.target_id):
        raise LookupError("Edge not found")
    return StatusResponse(status="success", message="Edge removed")


@router.put("/edges")
async def update_manual_edge(req: ManualEdgeUpdate):
    return await graph_service.update_manual_edge(req.source_id, req.target_id, req.old_predicate, req.new_predicate, req.verbalLabel, req.rationale, req.flip_direction)


@router.post("/command", response_model=GraphCommandResponse)
async def execute_command(req: GraphCommandRequest):
    return await graph_service.execute_graph_command(req.command)


@router.post("/nodes/{node_id}/review", response_model=ReviewNodeResponse)
async def review_node(node_id: str, req: ReviewNodeRequest):
    res = await graph_service.record_node_review(node_id=node_id, recalled=req.recalled)
    if not res:
        raise LookupError("Concept node not found")
    return res


@router.get("/export")
async def export_graph(format: str = "json"):
    exported = await graph_service.export_knowledge_base(fmt=format)
    is_md = exported["format"] == "markdown"
    return Response(
        content=exported["content"] if is_md else json.dumps(exported, indent=2),
        media_type=f"{'text/markdown' if is_md else 'application/json'}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{"kgms-study-guide.md" if is_md else "kgms-knowledge-graph.json"}"'},
    )
