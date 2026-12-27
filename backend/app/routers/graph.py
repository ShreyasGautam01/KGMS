import json
from fastapi import APIRouter, HTTPException, Response
from app.services import graph_service
from app.services.predicate_registry import PREDICATE_SPECS, CANONICAL_PREDICATE_ORDER
from app.models.schemas import (
    ManualNodeCreate,
    ManualNodeUpdate,
    ManualEdgeCreate,
    ManualEdgeUpdate,
    ManualEdgeDelete,
    GraphCommandRequest,
    GraphCommandResponse,
    ReviewNodeRequest,
    ReviewNodeResponse,
    StatusResponse,
)

router = APIRouter(prefix="/graph", tags=["Graph"])

@router.get("/predicates")
async def list_predicates():
    """Return the canonical 7-primitive cognitive predicate taxonomy and dual-coding metadata."""
    return [PREDICATE_SPECS[k] for k in CANONICAL_PREDICATE_ORDER]

@router.get("")
async def get_graph_data(skip: int = 0, limit: int = 50):
    """Retrieve full Cytoscape-formatted graph data."""
    try:
        return await graph_service.get_full_graph(skip=skip, limit=limit)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/topic/{topic_name}/expand")
async def expand_topic(topic_name: str):
    """Get all MicroBlocks under a specific topic."""
    try:
        return await graph_service.expand_topic_blocks(topic_name)
    except ConnectionError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/nodes")
async def create_manual_node(req: ManualNodeCreate):
    """Manually create a concept MicroBlock under a Topic."""
    try:
        return await graph_service.create_manual_node(
            topic_name=req.topic_name,
            node_type=req.type.value,
            title=req.title,
            content=req.content,
            node_id=req.id,
            citations=req.citations,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.put("/nodes/{node_id}")
async def update_manual_node(node_id: str, req: ManualNodeUpdate):
    """Manually update a concept MicroBlock's title, type, or explanation."""
    try:
        updated = await graph_service.update_manual_node(
            node_id=node_id,
            title=req.title,
            node_type=req.type.value if req.type else None,
            content=req.content,
        )
        if not updated:
            raise HTTPException(status_code=404, detail="Concept node not found")
        return updated
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/nodes/{node_id}", response_model=StatusResponse)
async def delete_manual_node(node_id: str):
    """Manually delete a concept MicroBlock and its relationships."""
    try:
        deleted = await graph_service.delete_manual_node(node_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="Concept node not found")
        return StatusResponse(status="success", message="Concept node deleted")
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/edges")
async def create_manual_edge(req: ManualEdgeCreate):
    """Manually connect two Topics or MicroBlocks (accepts canonical codes or natural verbal phrases)."""
    try:
        return await graph_service.create_manual_edge(
            source_ref=req.source_id,
            target_ref=req.target_id,
            predicate=req.predicate,
            confidence=req.confidence,
            verbal_label=req.verbalLabel,
            rationale=req.rationale,
            flip_on_passive=req.flip_on_passive,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.delete("/edges", response_model=StatusResponse)
async def delete_manual_edge(req: ManualEdgeDelete):
    """Manually remove a relational edge between two Topics or MicroBlocks."""
    try:
        deleted = await graph_service.delete_manual_edge(
            source_ref=req.source_id,
            predicate=req.predicate,
            target_ref=req.target_id,
        )
        if not deleted:
            raise HTTPException(status_code=404, detail="Edge not found")
        return StatusResponse(status="success", message="Edge removed")
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.put("/edges")
async def update_manual_edge(req: ManualEdgeUpdate):
    """Manually refine an existing edge's predicate, verbal linking phrase, direction, or rationale."""
    try:
        return await graph_service.update_manual_edge(
            source_ref=req.source_id,
            target_ref=req.target_id,
            old_predicate=req.old_predicate,
            new_predicate=req.new_predicate,
            verbal_label=req.verbalLabel,
            rationale=req.rationale,
            flip_direction=req.flip_direction,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/command", response_model=GraphCommandResponse)
async def execute_command(req: GraphCommandRequest):
    """Execute a CLI-style command to create a concept node or link concepts/topics."""
    try:
        return await graph_service.execute_graph_command(req.command)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/nodes/{node_id}/review", response_model=ReviewNodeResponse)
async def review_node(node_id: str, req: ReviewNodeRequest):
    """Record an active-recall review result and update SM-2 spaced repetition schedule."""
    try:
        res = await graph_service.record_node_review(node_id=node_id, recalled=req.recalled)
        if not res:
            raise HTTPException(status_code=404, detail="Concept node not found")
        return res
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/export")
async def export_graph(format: str = "json"):
    """Export notes, MicroBlocks, verified citations, and relationships as JSON or Markdown."""
    try:
        exported = await graph_service.export_knowledge_base(fmt=format)
        if exported["format"] == "markdown":
            return Response(
                content=exported["content"],
                media_type="text/markdown; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="kgms-study-guide.md"'},
            )
        return Response(
            content=json.dumps(exported, indent=2),
            media_type="application/json; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="kgms-knowledge-graph.json"'},
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
