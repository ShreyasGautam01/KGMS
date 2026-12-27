import logging
import os
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database.migrations import run_migrations
from app.database.neo4j_driver import ConflictError, db_manager, db_session
from app.models.schemas import HealthConfig, HealthResponse
from app.routers import consolidate, graph, knowledge, notes, optimize, query, staging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("kgms.main")


@asynccontextmanager
async def lifespan(_: FastAPI):
    db_manager.init_driver()
    try:
        await run_migrations()
    except Exception as e:
        logger.error("Failed to run Neo4j startup migrations: %s", e)
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    yield
    await db_manager.close()


app = FastAPI(
    title="KGMS Backend API",
    description="Hierarchical Cognitive Knowledge Graph Management System API",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for status, exc_cls in (
    (503, ConnectionError),
    (409, ConflictError),
    (400, ValueError),
    (404, LookupError),
):
    app.add_exception_handler(
        exc_cls,
        lambda _, exc, s=status: JSONResponse(status_code=s, content={"detail": str(exc)}),
    )

app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR), name="uploads")

for r in (notes, graph, staging, query, consolidate, optimize, knowledge):
    app.include_router(r.router, prefix="/api")


@app.get("/health", include_in_schema=False)
@app.get("/api/health", response_model=HealthResponse)
async def health_check():
    neo4j_status = "offline"
    if db_manager.get_driver():
        try:
            async with db_session() as s:
                await s.run("RETURN 1")
                neo4j_status = "online"
        except Exception as e:
            neo4j_status = f"error: {e}"
    return HealthResponse(
        status="healthy" if neo4j_status == "online" else "degraded",
        neo4j=neo4j_status,
        config=HealthConfig(
            gemini_configured=bool(settings.GEMINI_API_KEY),
            groq_configured=bool(settings.GROQ_API_KEY),
            cohere_configured=bool(settings.COHERE_API_KEY),
        ),
    )
