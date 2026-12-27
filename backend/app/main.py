import os
import logging
from contextlib import asynccontextmanager
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.config import settings
from app.database.neo4j_driver import db_manager
from app.database.migrations import run_migrations
from app.routers import notes, graph, staging, query, consolidate, optimize, knowledge

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("kgms.main")

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Initialize Neo4j driver & run constraints migrations
    logger.info("Initializing Neo4j database...")
    db_manager.init_driver()
    
    # Try running migrations
    try:
        await run_migrations()
    except Exception as e:
        logger.error(f"Failed to run Neo4j startup migrations: {e}")
        
    # Ensure local upload directory exists
    os.makedirs(settings.UPLOAD_DIR, exist_ok=True)
    
    yield
    # Shutdown: Close database connections
    logger.info("Closing Neo4j database connection...")
    await db_manager.close()

app = FastAPI(
    title="KGMS Backend API",
    description="Hierarchical Cognitive Knowledge Graph Management System API",
    version="1.0.0",
    lifespan=lifespan
)

# CORS configuration to allow local frontend access
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount static uploads directory for note images
app.mount("/uploads", StaticFiles(directory=settings.UPLOAD_DIR), name="uploads")

# Mount Routers under /api
app.include_router(notes.router, prefix="/api")
app.include_router(graph.router, prefix="/api")
app.include_router(staging.router, prefix="/api")
app.include_router(query.router, prefix="/api")
app.include_router(consolidate.router, prefix="/api")
app.include_router(optimize.router, prefix="/api")
app.include_router(knowledge.router, prefix="/api")

from app.models.schemas import HealthResponse, HealthConfig

@app.get("/health", include_in_schema=False)
@app.get("/api/health", response_model=HealthResponse)
async def health_check():
    """Health check endpoint validating Neo4j and API keys configuration."""
    neo4j_status = "offline"
    driver = db_manager.get_driver()
    if driver:
        try:
            async with driver.session() as session:
                await session.run("RETURN 1")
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
        )
    )
