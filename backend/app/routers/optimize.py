from typing import Optional
from fastapi import APIRouter, HTTPException, BackgroundTasks, Body
from app.services import optimization_service
from app.models.schemas import OptimizationActionResponse, OptimizationStatusResponse, QuickFixRequest

router = APIRouter(prefix="/optimize", tags=["Optimization"])

@router.post("/quick-fix", response_model=OptimizationActionResponse)
async def run_quick_fix_endpoint(req: Optional[QuickFixRequest] = Body(default=None)):
    """
    Runs targeted quick optimization (duplicates, orphans, consistency, or all)
    and returns immediately with suggestions loaded into staging.
    """
    try:
        fix_type = req.type if req else "all"
        res = await optimization_service.run_quick_fix(fix_type)
        return OptimizationActionResponse(
            status="success",
            message=res["message"],
            added_count=res["added_count"],
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.post("/deep-analysis", response_model=OptimizationActionResponse)
async def run_deep_analysis_endpoint(background_tasks: BackgroundTasks):
    """
    Schedules a deep analysis (analogy search, cross-topic contradictions) 
    to run asynchronously in the background.
    """
    try:
        current = optimization_service.get_deep_analysis_status()
        if current.get("running"):
            return OptimizationActionResponse(
                status="running",
                message="Deep analysis is already running.",
                added_count=0,
            )
        background_tasks.add_task(optimization_service.run_deep_analysis)
        return OptimizationActionResponse(
            status="success",
            message="Deep analysis started. Tracking progress...",
            added_count=0,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))

@router.get("/status", response_model=OptimizationStatusResponse)
async def get_optimization_status():
    """Returns real-time status and result count for background deep analysis."""
    return optimization_service.get_deep_analysis_status()
