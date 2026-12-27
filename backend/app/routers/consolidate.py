from fastapi import APIRouter
from app.models.schemas import ConsolidationResponse
from app.services import consolidation_service

router = APIRouter(prefix="/consolidate", tags=["Consolidation"])


@router.post("/all", response_model=ConsolidationResponse)
async def consolidate_all_notes():
    return await consolidation_service.consolidate_all_notes()


@router.post("/{note_id}", response_model=ConsolidationResponse)
async def consolidate_note(note_id: str):
    return await consolidation_service.consolidate_note(note_id)
