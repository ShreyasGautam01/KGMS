from typing import List
from fastapi import APIRouter
from app.models.schemas import StagingActionResponse, StagingItem, StagingItemUpdate
from app.services import graph_service

router = APIRouter(prefix="/staging", tags=["Staging Inbox"])


@router.get("", response_model=List[StagingItem])
async def get_pending_items():
    return await graph_service.get_staging_items("PENDING")


@router.patch("/{item_id}", response_model=StagingItem)
async def update_item(item_id: str, req: StagingItemUpdate):
    updated = await graph_service.update_staging_item(item_id, req.model_dump(exclude_unset=True))
    if not updated:
        raise LookupError("Pending staging item not found")
    return updated


@router.patch("/{item_id}/approve", response_model=StagingActionResponse)
async def approve_item(item_id: str, include_dependencies: bool = False):
    res = await graph_service.approve_staging_with_dependencies(item_id, include_dependencies=include_dependencies)
    if not res.get("ok"):
        raise LookupError("Staging item not found, already processed, or invalid")
    approved_ids = res.get("approved_ids") or [item_id]
    msg = f"Approved prerequisite concept(s) and deployed connection ({len(approved_ids)} item(s))." if len(approved_ids) > 1 else "Item approved and deployed to graph"
    return {"status": "success", "message": msg, "approved_ids": approved_ids}


@router.patch("/{item_id}/dismiss", response_model=StagingActionResponse)
async def dismiss_item(item_id: str):
    res = await graph_service.dismiss_staging_item_with_cascade(item_id)
    if not res.get("ok"):
        raise LookupError("Staging item not found or already processed")
    dismissed_ids = res.get("dismissed_ids") or [item_id]
    extra = len(dismissed_ids) - 1
    msg = f"Item dismissed (cleaned up {extra} dependent edge proposal{'s' if extra != 1 else ''})." if extra > 0 else "Item dismissed"
    return {"status": "success", "message": msg, "dismissed_ids": dismissed_ids}


@router.post("/restore-node/{node_id}", response_model=StagingActionResponse)
async def restore_dismissed_node(node_id: str):
    restored_id = await graph_service.restore_dismissed_staging_node(node_id)
    if not restored_id:
        raise LookupError("Dismissed concept node not found in Staging history")
    return {"status": "success", "message": f"Restored '{node_id}' back to Staging Inbox for review.", "restored_id": restored_id}


@router.delete("/orphans", response_model=StagingActionResponse)
async def cleanup_orphaned_staging_edges():
    dismissed_ids = await graph_service.dismiss_orphaned_staging_edges()
    return {"status": "success", "message": f"Cleaned up {len(dismissed_ids)} unapprovable orphaned connection(s).", "dismissed_ids": dismissed_ids}
