import logging
from contextlib import asynccontextmanager
from neo4j import AsyncGraphDatabase
from app.config import settings

logger = logging.getLogger("kgms.database")


class ConflictError(ValueError):
    """State conflict mapped to HTTP 409 (duplicate title rename, blocked staging edge)."""


class Neo4jManager:
    def __init__(self):
        self._driver = None

    def init_driver(self):
        self._driver = AsyncGraphDatabase.driver(
            settings.NEO4J_URI, auth=(settings.NEO4J_USER, settings.NEO4J_PASSWORD)
        )
        logger.info("Neo4j driver initialized successfully.")

    async def close(self):
        if self._driver:
            await self._driver.close()
            logger.info("Neo4j driver closed.")

    def get_driver(self):
        return self._driver


db_manager = Neo4jManager()


@asynccontextmanager
async def db_session():
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is offline.")
    async with driver.session() as session:
        yield session
