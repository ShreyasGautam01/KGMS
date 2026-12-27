import logging
from fastapi import APIRouter, HTTPException
from app.models.schemas import HeadingKnowledgeRequest, HeadingKnowledgeResponse
from app.services import trusted_knowledge_service

logger = logging.getLogger("kgms.knowledge")

router = APIRouter(prefix="/knowledge", tags=["Trusted Knowledge"])


@router.post("/from-headings", response_model=HeadingKnowledgeResponse)
async def generate_from_headings(req: HeadingKnowledgeRequest):
    """
    Discovers valid, reputable sources (OpenAlex peer-reviewed papers, Wikipedia,
    arXiv, institutional/.edu/.gov sources, and SSRF-checked user URLs) for the
    requested headings, then synthesizes grounded study notes and MicroBlocks/edges
    using the attached AI.
    """
    try:
        return await trusted_knowledge_service.generate_knowledge_from_headings(
            topic_title=req.topic_title,
            headings=req.headings,
            existing_content=req.existing_content,
            strict_trusted_only=req.strict_trusted_only,
            include_wikipedia=req.include_wikipedia,
            custom_urls=req.custom_urls,
            queue_to_staging=req.queue_to_staging,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Trusted heading knowledge generation failed: {e}")
        raise HTTPException(status_code=500, detail=f"Knowledge generation failed: {str(e)}")
