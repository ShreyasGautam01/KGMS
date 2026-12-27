from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Body
from app.models.schemas import OptimizationActionResponse, OptimizationStatusResponse, QuickFixRequest
from app.services import optimization_service

router = APIRouter(prefix="/optimize", tags=["Optimization"])


@router.post("/quick-fix", response_model=OptimizationActionResponse)
async def run_quick_fix_endpoint(req: Optional[QuickFixRequest] = Body(default=None)):
    res = await optimization_service.run_quick_fix(req.type if req else "all")
    return OptimizationActionResponse(status="success", message=res["message"], added_count=res["added_count"])


@router.post("/deep-analysis", response_model=OptimizationActionResponse)
async def run_deep_analysis_endpoint(background_tasks: BackgroundTasks):
    background_tasks.add_task(optimization_service.run_deep_analysis)
    return OptimizationActionResponse(status="success", message="Deep analysis started. Tracking progress...", added_count=0)


@router.get("/status", response_model=OptimizationStatusResponse)
async def get_optimization_status():
    return optimization_service.get_deep_analysis_status()
