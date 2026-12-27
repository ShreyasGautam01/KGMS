import logging
from app.database.neo4j_driver import db_manager, db_session

logger = logging.getLogger("kgms.migrations")

MIGRATIONS = [
    "CREATE CONSTRAINT unique_topic IF NOT EXISTS FOR (t:Topic) REQUIRE t.name IS UNIQUE",
    "CREATE CONSTRAINT unique_micro IF NOT EXISTS FOR (b:MicroBlock) REQUIRE b.id IS UNIQUE",
    "CREATE VECTOR INDEX micro_embedding IF NOT EXISTS FOR (b:MicroBlock) ON (b.embedding) "
    "OPTIONS {indexConfig: {`vector.dimensions`: 1024, `vector.similarity_function`: 'cosine'}}",
    "CREATE FULLTEXT INDEX topic_search IF NOT EXISTS FOR (t:Topic) ON EACH [t.name, t.rawContent]",
    "CREATE INDEX staging_status IF NOT EXISTS FOR (s:StagingItem) ON (s.status)",
    "CREATE INDEX staging_type IF NOT EXISTS FOR (s:StagingItem) ON (s.type)",
    "CREATE INDEX staging_data_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataId)",
    "CREATE INDEX staging_source_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataSourceId)",
    "CREATE INDEX staging_target_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataTargetId)",
]


async def run_migrations():
    if not db_manager.get_driver():
        logger.error("Neo4j driver not initialized. Cannot run migrations.")
        return
    async with db_session() as s:
        for i, q in enumerate(MIGRATIONS, 1):
            try:
                await s.run(q)
            except Exception as e:
                logger.warning("Migration %d/%d skipped: %s", i, len(MIGRATIONS), e)
