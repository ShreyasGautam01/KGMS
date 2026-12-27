import os
import shutil
import uuid
from datetime import datetime
from typing import List
from fastapi import APIRouter, HTTPException, UploadFile, File, Form
from app.models.schemas import NoteCreate, NoteResponse, StatusResponse, ImageUploadResponse
from app.services import graph_service
from app.config import settings
from app.utils.file_validation import validate_uploaded_image

router = APIRouter(prefix="/notes", tags=["Notes"])

def _parse_iso_dt(val: str | None) -> datetime | None:
    return datetime.fromisoformat(val) if val else None

@router.post("", response_model=NoteResponse)
async def create_new_note(note: NoteCreate):
    """Create a new note (Topic node)."""
    try:
        topic = await graph_service.create_note(note.title, note.content, images=note.images)
        return NoteResponse(
            id=topic["id"],
            title=topic["name"],
            content=topic["rawContent"],
            createdAt=datetime.fromisoformat(topic["createdAt"]),
            updatedAt=_parse_iso_dt(topic.get("updatedAt")),
            subNodeCount=topic.get("subNodeCount", 0),
            images=topic.get("images") or []
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.put("/{note_id}", response_model=NoteResponse)
async def update_existing_note(note_id: str, note: NoteCreate):
    """Update an existing note."""
    try:
        topic = await graph_service.update_note(note_id, note.title, note.content, images=note.images)
        if not topic:
            raise HTTPException(status_code=404, detail="Note not found")
        return NoteResponse(
            id=topic["id"],
            title=topic["name"],
            content=topic["rawContent"],
            createdAt=datetime.fromisoformat(topic["createdAt"]),
            updatedAt=_parse_iso_dt(topic.get("updatedAt")),
            subNodeCount=topic.get("subNodeCount", 0),
            images=topic.get("images") or []
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("", response_model=List[NoteResponse])
async def get_notes(skip: int = 0, limit: int = 50):
    """Get all notes with sub-node counts."""
    try:
        notes = await graph_service.get_all_notes(skip=skip, limit=limit)
        return [
            NoteResponse(
                id=n["id"],
                title=n["name"],
                content=n["rawContent"],
                createdAt=datetime.fromisoformat(n["createdAt"]),
                updatedAt=_parse_iso_dt(n.get("updatedAt")),
                subNodeCount=n["subNodeCount"],
                images=n.get("images") or []
            ) for n in notes
        ]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/{note_id}", response_model=NoteResponse)
async def get_note(note_id: str):
    """Get note by ID."""
    note = await graph_service.get_note_by_id(note_id)
    if not note:
        raise HTTPException(status_code=404, detail="Note not found")
        
    return NoteResponse(
        id=note["id"],
        title=note["name"],
        content=note["rawContent"],
        createdAt=datetime.fromisoformat(note["createdAt"]),
        updatedAt=_parse_iso_dt(note.get("updatedAt")),
        subNodeCount=len(note.get("subNodes") or []),
        images=note.get("images") or []
    )

@router.delete("/{note_id}", response_model=StatusResponse)
async def delete_existing_note(note_id: str):
    """Delete a note."""
    success = await graph_service.delete_note(note_id)
    if not success:
        raise HTTPException(status_code=404, detail="Note not found")
    return StatusResponse(status="success", message="Note deleted")

@router.post("/upload-image", response_model=ImageUploadResponse)
async def upload_image(file: UploadFile = File(...)):
    """Uploads a validated image (magic-byte + size checked) to uploads/ and returns its URL path."""
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    contents = await file.read()

    is_valid, ext_or_error, _detected = validate_uploaded_image(file.filename, contents)
    if not is_valid:
        status = 413 if "too large" in ext_or_error.lower() else 400
        raise HTTPException(status_code=status, detail=ext_or_error)

    unique_filename = f"{uuid.uuid4()}{ext_or_error}"
    filepath = os.path.join(settings.UPLOAD_DIR, unique_filename)

    try:
        with open(filepath, "wb") as buffer:
            buffer.write(contents)

        image_url = f"/uploads/{unique_filename}"
        return {"imageUrl": image_url}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Image upload failed: {e}")
