import logging
from fastapi import APIRouter, HTTPException
from app.services import consolidation_service
from app.models.schemas import ConsolidationResponse

logger = logging.getLogger("kgms.consolidate")

router = APIRouter(prefix="/consolidate", tags=["Consolidation"])

@router.post("/all", response_model=ConsolidationResponse)
async def consolidate_all_notes():
    """Consolidate all notes that haven't been processed yet."""
    try:
        return await consolidation_service.consolidate_all_notes()
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/{note_id}", response_model=ConsolidationResponse)
async def consolidate_note(note_id: str):
    """
    Triggers the AI extraction pipeline for a single note:
    1. Extracts concepts (MicroBlocks) and internal connections.
    2. Proposes global cross-topic connections using vector similarity search.
    3. Queues all proposals in the staging inbox.
    """
    try:
        result = await consolidation_service.consolidate_note(note_id)
        return result
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Consolidation failed: {str(e)}")
