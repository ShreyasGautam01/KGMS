from neo4j import AsyncGraphDatabase
import logging
from app.config import settings

logger = logging.getLogger("kgms.database")

class Neo4jManager:
    def __init__(self):
        self._driver = None

    def init_driver(self):
        try:
            self._driver = AsyncGraphDatabase.driver(
                settings.NEO4J_URI,
                auth=(settings.NEO4J_USER, settings.NEO4J_PASSWORD)
            )
            logger.info("Neo4j driver initialized successfully.")
        except Exception as e:
            logger.error(f"Failed to initialize Neo4j driver: {e}")
            raise e

    async def close(self):
        if self._driver:
            await self._driver.close()
            logger.info("Neo4j driver closed.")

    def get_driver(self):
        return self._driver

db_manager = Neo4jManager()
