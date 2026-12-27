import os
import uuid
from datetime import datetime
from typing import List
from fastapi import APIRouter, File, HTTPException, UploadFile
from app.config import settings
from app.models.schemas import ImageUploadResponse, NoteCreate, NoteResponse, StatusResponse
from app.services import graph_service
from app.utils.file_validation import validate_uploaded_image

router = APIRouter(prefix="/notes", tags=["Notes"])


def _to_note_response(topic: dict) -> NoteResponse:
    return NoteResponse(
        id=topic["id"],
        title=topic["name"],
        content=topic["rawContent"],
        createdAt=datetime.fromisoformat(topic["createdAt"]),
        updatedAt=datetime.fromisoformat(topic["updatedAt"]) if topic.get("updatedAt") else None,
        subNodeCount=topic["subNodeCount"] if "subNodeCount" in topic else len(topic.get("subNodes") or []),
        images=topic.get("images") or [],
    )


@router.post("", response_model=NoteResponse)
async def create_new_note(note: NoteCreate):
    return _to_note_response(await graph_service.create_note(note.title, note.content, images=note.images))


@router.put("/{note_id}", response_model=NoteResponse)
async def update_existing_note(note_id: str, note: NoteCreate):
    topic = await graph_service.update_note(note_id, note.title, note.content, images=note.images)
    if not topic:
        raise LookupError("Note not found")
    return _to_note_response(topic)


@router.get("", response_model=List[NoteResponse])
async def get_notes(skip: int = 0, limit: int = 50):
    return [_to_note_response(n) for n in await graph_service.get_all_notes(skip=skip, limit=limit)]


@router.get("/{note_id}", response_model=NoteResponse)
async def get_note(note_id: str):
    note = await graph_service.get_note_by_id(note_id)
    if not note:
        raise LookupError("Note not found")
    return _to_note_response(note)


@router.delete("/{note_id}", response_model=StatusResponse)
async def delete_existing_note(note_id: str):
    if not await graph_service.delete_note(note_id):
        raise LookupError("Note not found")
    return StatusResponse(status="success", message="Note deleted")


@router.post("/upload-image", response_model=ImageUploadResponse)
async def upload_image(file: UploadFile = File(...)):
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    contents = await file.read()
    ok, ext_or_err, _ = validate_uploaded_image(file.filename, contents)
    if not ok:
        raise HTTPException(status_code=413 if "too large" in ext_or_err.lower() else 400, detail=ext_or_err)
    filename = f"{uuid.uuid4()}{ext_or_err}"
    with open(os.path.join(settings.UPLOAD_DIR, filename), "wb") as f:
        f.write(contents)
    return {"imageUrl": f"/uploads/{filename}"}
