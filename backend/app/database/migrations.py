import logging
from app.database.neo4j_driver import db_manager

logger = logging.getLogger("kgms.migrations")

# Neo4j migrations
MIGRATIONS = [
    "CREATE CONSTRAINT unique_topic IF NOT EXISTS FOR (t:Topic) REQUIRE t.name IS UNIQUE",
    "CREATE CONSTRAINT unique_micro IF NOT EXISTS FOR (b:MicroBlock) REQUIRE b.id IS UNIQUE",
    """
    CREATE VECTOR INDEX micro_embedding IF NOT EXISTS
    FOR (b:MicroBlock) ON (b.embedding)
    OPTIONS {indexConfig: {`vector.dimensions`: 1024, `vector.similarity_function`: 'cosine'}}
    """,
    "CREATE FULLTEXT INDEX topic_search IF NOT EXISTS FOR (t:Topic) ON EACH [t.name, t.rawContent]",
    "CREATE INDEX staging_status IF NOT EXISTS FOR (s:StagingItem) ON (s.status)",
    "CREATE INDEX staging_type IF NOT EXISTS FOR (s:StagingItem) ON (s.type)",
    "CREATE INDEX staging_data_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataId)",
    "CREATE INDEX staging_source_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataSourceId)",
    "CREATE INDEX staging_target_id IF NOT EXISTS FOR (s:StagingItem) ON (s.dataTargetId)"
]

async def run_migrations():
    driver = db_manager.get_driver()
    if not driver:
        logger.error("Neo4j driver not initialized. Cannot run migrations.")
        return

    async with driver.session() as session:
        for i, migration in enumerate(MIGRATIONS):
            try:
                logger.info(f"Running migration {i+1}/{len(MIGRATIONS)}")
                # We need to run migrations individually
                await session.run(migration)
            except Exception as e:
                logger.warning(f"Migration {i+1} might have run or failed: {e}. Moving on...")
