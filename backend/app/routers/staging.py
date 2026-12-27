from fastapi import APIRouter, HTTPException
from typing import List
from app.services import graph_service
from app.models.schemas import StagingItem, StagingActionResponse, StagingItemUpdate

router = APIRouter(prefix="/staging", tags=["Staging Inbox"])

@router.get("", response_model=List[StagingItem])
async def get_pending_items():
    """Retrieve all pending suggestions from the staging inbox."""
    try:
        return await graph_service.get_staging_items("PENDING")
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.patch("/{item_id}", response_model=StagingItem)
async def update_item(item_id: str, req: StagingItemUpdate):
    """Refine a pending edge staging item (flip direction, change predicate or verbal phrase)."""
    try:
        updated = await graph_service.update_staging_item(
            item_id=item_id,
            updates=req.model_dump(exclude_unset=True),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to update staging item: {str(e)}")
    if not updated:
        raise HTTPException(status_code=404, detail="Pending staging item not found")
    return updated

@router.patch("/{item_id}/approve", response_model=StagingActionResponse)
async def approve_item(item_id: str, include_dependencies: bool = False):
    """
    Approve a suggestion and deploy it to the live graph.
    When include_dependencies=True on an edge waiting on PENDING Staging nodes,
    approves those named prerequisite concept nodes first cleanly in atomic order.
    """
    try:
        res = await graph_service.approve_staging_with_dependencies(
            item_id, include_dependencies=include_dependencies
        )
    except ValueError as e:
        raise HTTPException(status_code=409, detail=str(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to approve staging item: {str(e)}")
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail="Staging item not found, already processed, or invalid")
    approved_ids = res.get("approved_ids") or [item_id]
    msg = (
        f"Approved prerequisite concept(s) and deployed connection ({len(approved_ids)} item(s))."
        if len(approved_ids) > 1
        else "Item approved and deployed to graph"
    )
    return {"status": "success", "message": msg, "approved_ids": approved_ids}

@router.patch("/{item_id}/dismiss", response_model=StagingActionResponse)
async def dismiss_item(item_id: str):
    """Dismiss a suggestion individually and clean up dependent pending edges orphaned by dismissing a concept."""
    res = await graph_service.dismiss_staging_item_with_cascade(item_id)
    if not res.get("ok"):
        raise HTTPException(status_code=404, detail="Staging item not found or already processed")
    dismissed_ids = res.get("dismissed_ids") or [item_id]
    extra = len(dismissed_ids) - 1
    msg = (
        f"Item dismissed (cleaned up {extra} dependent edge proposal{'s' if extra != 1 else ''})."
        if extra > 0
        else "Item dismissed"
    )
    return {"status": "success", "message": msg, "dismissed_ids": dismissed_ids}

@router.post("/restore-node/{node_id}", response_model=StagingActionResponse)
async def restore_dismissed_node(node_id: str):
    """Restores a previously dismissed concept StagingItem back into PENDING Staging."""
    restored_id = await graph_service.restore_dismissed_staging_node(node_id)
    if not restored_id:
        raise HTTPException(status_code=404, detail="Dismissed concept node not found in Staging history")
    return {
        "status": "success",
        "message": f"Restored '{node_id}' back to Staging Inbox for review.",
        "restored_id": restored_id,
    }

@router.delete("/orphans", response_model=StagingActionResponse)
async def cleanup_orphaned_staging_edges():
    """Dismisses all unapprovable pending edges whose missing endpoints do not exist in the graph or PENDING Staging."""
    dismissed_ids = await graph_service.dismiss_orphaned_staging_edges()
    return {
        "status": "success",
        "message": f"Cleaned up {len(dismissed_ids)} unapprovable orphaned connection(s).",
        "dismissed_ids": dismissed_ids,
    }
