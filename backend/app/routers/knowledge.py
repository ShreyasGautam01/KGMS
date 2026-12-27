from fastapi import APIRouter
from app.models.schemas import HeadingKnowledgeRequest, HeadingKnowledgeResponse
from app.services import trusted_knowledge_service

router = APIRouter(prefix="/knowledge", tags=["Trusted Knowledge"])


@router.post("/from-headings", response_model=HeadingKnowledgeResponse)
async def generate_from_headings(req: HeadingKnowledgeRequest):
    return await trusted_knowledge_service.generate_knowledge_from_headings(
        topic_title=req.topic_title,
        headings=req.headings,
        existing_content=req.existing_content,
        strict_trusted_only=req.strict_trusted_only,
        include_wikipedia=req.include_wikipedia,
        custom_urls=req.custom_urls,
        queue_to_staging=req.queue_to_staging,
    )
