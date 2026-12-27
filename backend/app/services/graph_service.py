import logging
import json
import re
import uuid
from datetime import datetime, timedelta
from typing import List, Dict, Any, Optional
import neo4j
from neo4j.exceptions import ConstraintError, Neo4jError
from app.config import settings
from app.database.neo4j_driver import db_manager
from app.services.embedding_service import get_embedding
from app.services.predicate_registry import (
    ALLOWED_PREDICATES,
    PREDICATE_SPECS,
    CANONICAL_PREDICATE_ORDER,
    normalize_edge_semantics,
    get_default_verbal_label,
)
from app.utils.text_utils import to_plain_text
from app.utils.file_validation import extract_upload_filenames, safe_delete_upload

logger = logging.getLogger("kgms.graph_service")

def _parse_citations(raw_val: Any) -> List[Dict[str, Any]]:
    if isinstance(raw_val, list):
        return raw_val
    if isinstance(raw_val, str) and raw_val.strip():
        try:
            parsed = json.loads(raw_val)
            return parsed if isinstance(parsed, list) else []
        except Exception:
            return []
    return []

# --- NOTE / TOPIC CRUD ---

async def _resolve_unique_topic_title(session, desired_title: str) -> str:
    """
    Ensures Topic.name uniqueness when creating a new note by appending
    ' (2)', ' (3)', etc. if a Topic with desired_title already exists.
    """
    base = (desired_title or "Untitled Note").strip() or "Untitled Note"
    res = await session.run(
        "MATCH (t:Topic) WHERE t.name = $base OR t.name STARTS WITH $prefix RETURN t.name AS name",
        {"base": base, "prefix": f"{base} ("}
    )
    existing = {r["name"] async for r in res}
    if base not in existing:
        return base
    idx = 2
    while f"{base} ({idx})" in existing:
        idx += 1
    return f"{base} ({idx})"

async def create_note(title: str, content: str, images: List[str] = None) -> Dict[str, Any]:
    """
    Creates a new high-level Topic node in Neo4j corresponding to a note.
    Automatically disambiguates duplicate titles so note creation never fails.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    CREATE (t:Topic {
        id: $id, 
        name: $title, 
        rawContent: $content, 
        createdAt: $createdAt, 
        updatedAt: $updatedAt,
        images: $images
    })
    RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } as topic
    """
    
    now = datetime.utcnow().isoformat()
    async with driver.session() as session:
        unique_title = await _resolve_unique_topic_title(session, title)
        params = {
            "id": str(uuid.uuid4()),
            "title": unique_title,
            "content": content,
            "createdAt": now,
            "updatedAt": now,
            "images": images or []
        }
        result = await session.run(query, params)
        record = await result.single()
        return record["topic"] if record else {}

async def get_all_notes(skip: int = 0, limit: int = 50) -> List[Dict[str, Any]]:
    """
    Retrieves all high-level Topic/Note nodes with their counts of contained MicroBlocks.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    MATCH (t:Topic)
    OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } as topic, count(b) as subNodeCount
    ORDER BY coalesce(topic.updatedAt, topic.createdAt) DESC
    SKIP $skip LIMIT $limit
    """
    async with driver.session() as session:
        result = await session.run(query, {"skip": skip, "limit": limit})
        notes = []
        async for record in result:
            topic = record["topic"]
            topic["subNodeCount"] = record["subNodeCount"]
            notes.append(topic)
        return notes

async def get_note_by_id(note_id: str) -> Optional[Dict[str, Any]]:
    """
    Retrieves a single note and all its sub-nodes.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    MATCH (t:Topic {id: $note_id})
    OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } as topic, 
           collect(b { .id, .type, .title, .content }) as subNodes
    """
    async with driver.session() as session:
        result = await session.run(query, {"note_id": note_id})
        record = await result.single()
        if not record:
            return None
        topic = record["topic"]
        topic["subNodes"] = record["subNodes"]
        return topic

async def _cleanup_staging_for_deleted_entities(session, entity_ids: List[str]) -> int:
    """Deletes PENDING StagingItems referencing any removed Topic name or MicroBlock ID."""
    clean_ids = [str(eid) for eid in entity_ids if eid]
    if not clean_ids:
        return 0
    q = """
    MATCH (s:StagingItem {status: "PENDING"})
    WHERE s.dataId IN $ids OR s.dataSourceId IN $ids OR s.dataTargetId IN $ids
    DETACH DELETE s
    """
    res = await session.run(q, {"ids": clean_ids})
    summary = await res.consume()
    return summary.counters.nodes_deleted


async def _prune_unreferenced_uploads(session, candidate_filenames: set[str]) -> int:
    """Removes local upload files no longer referenced by any remaining Topic note."""
    if not candidate_filenames:
        return 0
    res = await session.run("MATCH (t:Topic) RETURN coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent")
    still_used: set[str] = set()
    async for rec in res:
        still_used.update(extract_upload_filenames(rec["rawContent"], rec["images"]))
    deleted_count = 0
    for fn in candidate_filenames - still_used:
        if safe_delete_upload(fn, settings.UPLOAD_DIR):
            deleted_count += 1
    return deleted_count


async def delete_note(note_id: str) -> bool:
    """
    Hard-delete a note. Detach deletes the Topic and all its contained MicroBlocks,
    cleans up orphaned PENDING StagingItems, and prunes unreferenced upload files.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    pre_query = """
    MATCH (t:Topic {id: $note_id})
    OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    RETURN t.name AS topic_name, coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent, collect(b.id) AS block_ids
    """
    del_query = """
    MATCH (t:Topic {id: $note_id})
    OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    DETACH DELETE t, b
    """
    async with driver.session() as session:
        pre_res = await session.run(pre_query, {"note_id": note_id})
        pre_rec = await pre_res.single()
        if not pre_rec:
            return False
        removed_ids = [pre_rec["topic_name"]] + list(pre_rec["block_ids"] or [])
        candidate_uploads = extract_upload_filenames(pre_rec["rawContent"], pre_rec["images"])

        result = await session.run(del_query, {"note_id": note_id})
        summary = await result.consume()
        deleted = summary.counters.nodes_deleted > 0
        if deleted:
            await _cleanup_staging_for_deleted_entities(session, removed_ids)
            await _prune_unreferenced_uploads(session, candidate_uploads)
        return deleted


async def update_note(
    note_id: str, title: str, content: str, images: Optional[List[str]] = None
) -> Optional[Dict[str, Any]]:
    """Update an existing note by ID, preserving true subNodeCount and pruning dropped uploads."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    now = datetime.utcnow().isoformat()
    if images is not None:
        query = """
        MATCH (t:Topic {id: $note_id})
        SET t.name = $title, t.rawContent = $content, t.images = $images, t.updatedAt = $updatedAt
        WITH t
        OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
        RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } as topic, count(b) as subNodeCount
        """
        params = {"note_id": note_id, "title": title, "content": content, "images": images, "updatedAt": now}
    else:
        query = """
        MATCH (t:Topic {id: $note_id})
        SET t.name = $title, t.rawContent = $content, t.updatedAt = $updatedAt
        WITH t
        OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
        RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } as topic, count(b) as subNodeCount
        """
        params = {"note_id": note_id, "title": title, "content": content, "updatedAt": now}

    async with driver.session() as session:
        try:
            old_res = await session.run(
                "MATCH (t:Topic {id: $note_id}) RETURN coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent",
                {"note_id": note_id},
            )
            old_rec = await old_res.single()
            old_uploads = extract_upload_filenames(old_rec["rawContent"], old_rec["images"]) if old_rec else set()

            result = await session.run(query, params)
            record = await result.single()
            if not record:
                return None
            topic = record["topic"]
            topic["subNodeCount"] = record["subNodeCount"] or 0

            new_uploads = extract_upload_filenames(topic.get("rawContent"), topic.get("images"))
            dropped_uploads = old_uploads - new_uploads
            if dropped_uploads:
                await _prune_unreferenced_uploads(session, dropped_uploads)
            return topic
        except ConstraintError:
            raise ValueError(f"A note titled '{title}' already exists. Please choose a different title.")


# --- FULL GRAPH RETRIEVAL ---

async def get_full_graph(skip: int = 0, limit: int = 50) -> Dict[str, Any]:
    """
    Fetches the entire approved graph: Topics (macro) and MicroBlocks (micro) + containment and relational edges.
    Pagination is applied to Topics.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    
    # 1. Fetch all nodes
    nodes_query = """
    MATCH (t:Topic)
    WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit
    RETURN t { .id, .name, .createdAt } as topic
    """
    
    micro_query = """
    MATCH (t:Topic)
    WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit
    MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    RETURN b { .id, .type, .title, .content, .citations, .heading,
               .reviewCount, .intervalDays, .easeFactor, .lastReviewedAt, .nextReviewAt } as micro,
           t.name as parentTopic
    """
    
    # 2. Fetch all relational edges across MicroBlocks and Topics
    edges_query = """
    MATCH (t:Topic)
    WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit
    OPTIONAL MATCH (t)-[:CONTAINS]->(m:MicroBlock)
    WITH collect(DISTINCT t) + collect(DISTINCT m) as valid_nodes
    MATCH (s)-[r]->(target)
    WHERE s IN valid_nodes AND target IN valid_nodes
      AND type(r) IN $allowed_predicates
    RETURN CASE WHEN s:Topic THEN s.name ELSE s.id END as source,
           CASE WHEN target:Topic THEN target.name ELSE target.id END as target,
           type(r) as predicate, r.confidence as confidence,
           r.verbalLabel as verbalLabel, r.rationale as rationale,
           r.certainty as certainty, coalesce(r.manual, false) as manual
    """
    
    async with driver.session() as session:
        params = {"skip": skip, "limit": limit, "allowed_predicates": list(ALLOWED_PREDICATES)}
        # Fetch Topics
        res = await session.run(nodes_query, params)
        cy_nodes = []
        async for r in res:
            t = r["topic"]
            # Macro compound node representing the Topic
            cy_nodes.append({
                "data": {
                    "id": t["name"], # we use topic name as ID for easy parent matching
                    "label": t["name"],
                    "type": "Topic",
                    "dbId": t["id"]
                }
            })
            
        # Fetch MicroBlocks
        res = await session.run(micro_query, params)
        async for r in res:
            m = r["micro"]
            parent = r["parentTopic"]
            cy_nodes.append({
                "data": {
                    "id": m["id"],
                    "label": m["title"] or m["id"],
                    "content": m["content"],
                    "type": m["type"],
                    "parent": parent, # Containment for compound layout
                    "heading": m.get("heading") or "",
                    "citations": _parse_citations(m.get("citations")),
                    "reviewCount": m.get("reviewCount") or 0,
                    "intervalDays": m.get("intervalDays") or 0,
                    "easeFactor": m.get("easeFactor") or 2.5,
                    "lastReviewedAt": m.get("lastReviewedAt"),
                    "nextReviewAt": m.get("nextReviewAt"),
                }
            })
            
        # Fetch Edges
        res = await session.run(edges_query, params)
        cy_edges = []
        async for r in res:
            pred = r["predicate"]
            vlabel = r.get("verbalLabel") or get_default_verbal_label(pred)
            cy_edges.append({
                "data": {
                    "id": f"{r['source']}-{pred}-{r['target']}",
                    "source": r["source"],
                    "target": r["target"],
                    "label": pred,
                    "predicate": pred,
                    "verbalLabel": vlabel,
                    "rationale": r.get("rationale") or "",
                    "certainty": r.get("certainty") or ("verified" if r.get("manual") else "inferred"),
                    "confidence": r["confidence"] or 1.0,
                    "manual": bool(r["manual"]),
                }
            })
            
        return {"nodes": cy_nodes, "edges": cy_edges}


# --- STAGING INBOX SERVICES ---

async def add_to_staging(
    items: List[Dict[str, Any]],
    source: str = "extraction",
    allow_update: bool = False,
) -> int:
    """
    Add items to the staging inbox in Neo4j.
    Checks if a matching item has been DISMISSED before. If so, skips it.
    Skips edges that already exist identically in the live graph.
    If allow_update=True on a node proposal whose previous StagingItem was APPROVED,
    updates and re-queues it as PENDING so updated drafts can be reviewed.
    Uses denormalized properties for dedup checks (no APOC dependency).
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    nodes_batch = []
    edges_batch = []
    
    for item in items:
        item_type = item["type"]
        data = item["data"]
        staging_id = str(uuid.uuid4())
        created_at = datetime.utcnow().isoformat()
        item_allow_update = bool(item.get("allow_update", allow_update))
        
        if item_type == "node":
            nodes_batch.append({
                "id": staging_id,
                "data_id": data.get("id", ""),
                "data_str": json.dumps(data),
                "source": source,
                "createdAt": created_at,
                "allow_update": item_allow_update,
            })
        else:
            norm = normalize_edge_semantics(
                raw_predicate=data.get("predicate", ""),
                source_id=data.get("source_id", ""),
                target_id=data.get("target_id", ""),
                verbal_label=data.get("verbalLabel"),
                flip_on_passive=False,
            )
            edge_data = dict(data)
            edge_data["predicate"] = norm["predicate"]
            edge_data["source_id"] = norm["source_id"]
            edge_data["target_id"] = norm["target_id"]
            edge_data["verbalLabel"] = norm["verbalLabel"]
            if norm["normalizedFrom"]:
                edge_data["normalizedFrom"] = norm["normalizedFrom"]
            if norm["needsDirectionReview"]:
                edge_data["needsDirectionReview"] = True
            edges_batch.append({
                "id": staging_id,
                "src_id": edge_data["source_id"],
                "tgt_id": edge_data["target_id"],
                "pred": edge_data["predicate"],
                "data_str": json.dumps(edge_data),
                "source": source,
                "createdAt": created_at,
            })

    added_count = 0
    async with driver.session() as session:
        if nodes_batch:
            nodes_query = """
            UNWIND $batch as item
            MERGE (s:StagingItem {type: "node", dataId: item.data_id})
            ON CREATE SET s.id = item.id, s.data = item.data_str, s.status = "PENDING",
                          s.source = item.source, s.createdAt = item.createdAt
            WITH s, item, (s.id = item.id) AS wasCreated
            WITH s, item, wasCreated,
                 (NOT wasCreated AND item.allow_update = true AND s.status IN ["APPROVED", "PENDING", "DISMISSED"]) AS shouldRequeue
            FOREACH (_ IN CASE WHEN shouldRequeue THEN [1] ELSE [] END |
                SET s.data = item.data_str,
                    s.status = "PENDING",
                    s.source = item.source,
                    s.createdAt = item.createdAt
            )
            RETURN sum(CASE WHEN wasCreated OR shouldRequeue THEN 1 ELSE 0 END) as added
            """
            res = await session.run(nodes_query, {"batch": nodes_batch})
            record = await res.single()
            if record and record["added"]:
                added_count += int(record["added"])

        if edges_batch:
            edges_query = """
            UNWIND $batch as item
            OPTIONAL MATCH (sLive:MicroBlock {id: item.src_id})
            OPTIONAL MATCH (sTopic:Topic)
              WHERE sTopic.name = item.src_id OR ('topic:' + sTopic.name) = item.src_id
            OPTIONAL MATCH (sPend:StagingItem {type: "node", dataId: item.src_id, status: "PENDING"})
            OPTIONAL MATCH (tLive:MicroBlock {id: item.tgt_id})
            OPTIONAL MATCH (tTopic:Topic)
              WHERE tTopic.name = item.tgt_id OR ('topic:' + tTopic.name) = item.tgt_id
            OPTIONAL MATCH (tPend:StagingItem {type: "node", dataId: item.tgt_id, status: "PENDING"})
            WITH item,
                 (sLive IS NOT NULL OR sTopic IS NOT NULL OR sPend IS NOT NULL) AS srcResolvable,
                 (tLive IS NOT NULL OR tTopic IS NOT NULL OR tPend IS NOT NULL) AS tgtResolvable
            WHERE srcResolvable AND tgtResolvable
            OPTIONAL MATCH (sNode:MicroBlock {id: item.src_id})-[existing]->(tNode:MicroBlock {id: item.tgt_id})
            WHERE type(existing) = item.pred
            WITH item, count(existing) AS liveCount
            WHERE liveCount = 0
            MERGE (s:StagingItem {type: "edge", dataSourceId: item.src_id, dataTargetId: item.tgt_id, dataPredicate: item.pred})
            ON CREATE SET s.id = item.id, s.data = item.data_str, s.status = "PENDING",
                          s.source = item.source, s.createdAt = item.createdAt
            WITH s, CASE WHEN s.id = item.id THEN 1 ELSE 0 END as wasCreated
            RETURN sum(wasCreated) as added
            """
            res = await session.run(edges_query, {"batch": edges_batch})
            record = await res.single()
            if record and record["added"]:
                added_count += int(record["added"])
            
    return added_count

def compute_staging_dependencies_and_order(
    items: List[Dict[str, Any]],
    live_node_lookup: Dict[str, Dict[str, Any]],
    pending_node_lookup: Dict[str, Dict[str, Any]],
    dismissed_node_lookup: Optional[Dict[str, Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """
    Annotates each staging item with exact prerequisite readiness and returns items
    topologically ordered so prerequisite concepts appear BEFORE dependent edges,
    and ready edges appear BEFORE waiting or orphaned edges.
    """
    dismissed_lookup = dismissed_node_lookup or {}
    unlocks_edges: Dict[str, List[str]] = {}

    for item in items:
        if item.get("type") != "edge":
            continue
        data = item.get("data") or {}
        src_id = data.get("source_id") or ""
        tgt_id = data.get("target_id") or ""

        missing_pending: List[Dict[str, Any]] = []
        missing_unrecoverable: List[Dict[str, Any]] = []

        for role, eid in (("source", src_id), ("target", tgt_id)):
            if not eid:
                continue
            if eid in live_node_lookup:
                continue
            if eid in pending_node_lookup:
                p_info = pending_node_lookup[eid]
                missing_pending.append({
                    "id": eid,
                    "role": role,
                    "title": p_info.get("title") or eid,
                    "topicName": p_info.get("topicName") or "General",
                    "stagingId": p_info.get("stagingId"),
                })
                unlocks_edges.setdefault(eid, []).append(item["id"])
            else:
                d_info = dismissed_lookup.get(eid)
                missing_unrecoverable.append({
                    "id": eid,
                    "role": role,
                    "title": (d_info.get("title") if d_info else None) or eid,
                    "topicName": (d_info.get("topicName") if d_info else None) or "General",
                    "wasDismissed": bool(d_info),
                    "dismissedStagingId": d_info.get("stagingId") if d_info else None,
                })

        if missing_unrecoverable:
            readiness = "blocked_missing"
            priority = 3
        elif missing_pending:
            readiness = "waiting_for_nodes"
            priority = 2
        else:
            readiness = "ready"
            priority = 1

        item["dependencyStatus"] = {
            "readiness": readiness,
            "priority": priority,
            "missingPendingNodes": missing_pending,
            "missingNodes": missing_unrecoverable,
        }

    for item in items:
        if item.get("type") == "node":
            nid = (item.get("data") or {}).get("id") or ""
            unlocked = unlocks_edges.get(nid, [])
            item["dependencyStatus"] = {
                "readiness": "ready",
                "priority": 0,
                "unlocksCount": len(unlocked),
                "unlocksEdgeIds": unlocked,
            }

    indexed = list(enumerate(items))
    indexed.sort(
        key=lambda pair: (
            pair[1].get("dependencyStatus", {}).get("priority", 9),
            -(pair[1].get("dependencyStatus", {}).get("unlocksCount", 0)) if pair[1].get("type") == "node" else 0,
            str(pair[1].get("createdAt") or ""),
            pair[0],
        )
    )
    return [pair[1] for pair in indexed]


async def get_staging_items(status: str = "PENDING") -> List[Dict[str, Any]]:
    """
    Retrieves staging items sorted in approvable dependency order:
    Nodes (unlocking dependents first) -> Ready Edges -> Waiting Edges -> Blocked Orphans.
    Enriches edge proposals with source/target context and prerequisite status metadata.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    MATCH (s:StagingItem)
    WHERE s.status = $status
    RETURN s { .id, .type, .status, .source, .createdAt } as item, s.data as data_str
    ORDER BY s.createdAt ASC
    """
    async with driver.session() as session:
        result = await session.run(query, {"status": status})
        items = []
        edge_ref_ids = set()
        pending_node_lookup: Dict[str, Dict[str, Any]] = {}

        repaired_items = []
        async for r in result:
            item = r["item"]
            data = json.loads(r["data_str"])
            if item["type"] == "edge":
                raw_pred = data.get("predicate", "")
                if raw_pred not in ALLOWED_PREDICATES or not data.get("verbalLabel"):
                    norm = normalize_edge_semantics(
                        raw_predicate=raw_pred,
                        source_id=data.get("source_id", ""),
                        target_id=data.get("target_id", ""),
                        verbal_label=data.get("verbalLabel"),
                        flip_on_passive=False,
                    )
                    data["predicate"] = norm["predicate"]
                    data["verbalLabel"] = norm["verbalLabel"]
                    if norm["normalizedFrom"]:
                        data["normalizedFrom"] = norm["normalizedFrom"]
                    if norm["needsDirectionReview"]:
                        data["needsDirectionReview"] = True
                    repaired_items.append({
                        "id": item["id"],
                        "pred": data["predicate"],
                        "src_id": data.get("source_id", ""),
                        "tgt_id": data.get("target_id", ""),
                        "data_str": json.dumps(data),
                    })
            item["data"] = data
            items.append(item)
            if item["type"] == "node" and data.get("id"):
                pending_node_lookup[data["id"]] = {
                    "id": data["id"],
                    "title": data.get("title") or data["id"],
                    "content": data.get("content", ""),
                    "topicName": data.get("parent_topic", "General"),
                    "stagingId": item["id"],
                }
            elif item["type"] == "edge":
                if data.get("source_id"):
                    edge_ref_ids.add(data["source_id"])
                if data.get("target_id"):
                    edge_ref_ids.add(data["target_id"])

        # Persist self-healed legacy invalid predicates (e.g. ENABLED_BY -> ENABLES) back to Neo4j
        if repaired_items and status == "PENDING":
            await session.run(
                """
                UNWIND $repairs AS rep
                MATCH (s:StagingItem {id: rep.id})
                SET s.data = rep.data_str,
                    s.dataPredicate = rep.pred,
                    s.dataSourceId = rep.src_id,
                    s.dataTargetId = rep.tgt_id
                """,
                {"repairs": repaired_items},
            )

        # Resolve any referenced MicroBlock or Topic details from live graph
        live_node_lookup: Dict[str, Dict[str, Any]] = {}
        missing_from_pending = [nid for nid in edge_ref_ids if nid not in pending_node_lookup]
        if missing_from_pending:
            lookup_q = """
            MATCH (b:MicroBlock)
            WHERE b.id IN $ids
            OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b)
            RETURN b.id AS id, b.title AS title, b.content AS content, t.name AS topicName
            """
            lookup_res = await session.run(lookup_q, {"ids": missing_from_pending})
            async for lr in lookup_res:
                live_node_lookup[lr["id"]] = {
                    "id": lr["id"],
                    "title": lr["title"] or lr["id"],
                    "content": lr["content"] or "",
                    "topicName": lr["topicName"] or "General",
                }

            topic_names = [nid[6:] if nid.startswith("topic:") else nid for nid in missing_from_pending]
            topic_q = """
            MATCH (t:Topic)
            WHERE t.name IN $names
            RETURN t.name AS name
            """
            topic_res = await session.run(topic_q, {"names": topic_names})
            async for tr in topic_res:
                tname = tr["name"]
                entry = {"id": tname, "title": tname, "content": f"Topic: {tname}", "topicName": tname}
                if tname in missing_from_pending:
                    live_node_lookup[tname] = entry
                if f"topic:{tname}" in missing_from_pending:
                    live_node_lookup[f"topic:{tname}"] = {**entry, "id": f"topic:{tname}"}

        # Check whether truly missing endpoints exist as DISMISSED node items in Staging history
        truly_missing_ids = [nid for nid in missing_from_pending if nid not in live_node_lookup]
        dismissed_node_lookup: Dict[str, Dict[str, Any]] = {}
        if truly_missing_ids:
            dis_q = """
            MATCH (s:StagingItem {type: "node", status: "DISMISSED"})
            WHERE s.dataId IN $ids
            RETURN s.id AS stagingId, s.dataId AS id, s.data AS data_str
            """
            dis_res = await session.run(dis_q, {"ids": truly_missing_ids})
            async for dr in dis_res:
                try:
                    ddata = json.loads(dr["data_str"] or "{}")
                except Exception:
                    ddata = {}
                dismissed_node_lookup[dr["id"]] = {
                    "id": dr["id"],
                    "title": ddata.get("title") or dr["id"],
                    "content": ddata.get("content", ""),
                    "topicName": ddata.get("parent_topic", "General"),
                    "stagingId": dr["stagingId"],
                }

        combined = {**dismissed_node_lookup, **live_node_lookup, **pending_node_lookup}
        for item in items:
            if item["type"] == "edge":
                data = item["data"]
                src_id = data.get("source_id")
                tgt_id = data.get("target_id")
                if src_id and src_id in combined and "source" not in data:
                    data["source"] = combined[src_id]
                if tgt_id and tgt_id in combined and "target" not in data:
                    data["target"] = combined[tgt_id]

        if status == "PENDING":
            return compute_staging_dependencies_and_order(
                items, live_node_lookup, pending_node_lookup, dismissed_node_lookup
            )
        return items

async def approve_staging_item(item_id: str) -> bool:
    """
    Approves an item in the staging inbox and atomically deploys it to the live graph.
    - Computes external embeddings before opening the DB write transaction.
    - Awaits session.begin_transaction() properly for Neo4j async driver compatibility.
    - Upgrades generic AI RELATES_TO links when a stronger semantic predicate is approved.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    fetch_query = """
    MATCH (s:StagingItem {id: $id, status: "PENDING"})
    RETURN s.type as type, s.data as data_str
    """

    # 1. Pre-read outside write tx to validate & compute external embeddings without holding DB locks
    async with driver.session() as session:
        pre_res = await session.run(fetch_query, {"id": item_id})
        pre_record = await pre_res.single()
        if not pre_record:
            return False

        pre_type = pre_record["type"]
        pre_data = json.loads(pre_record["data_str"])
        embedding = None

        if pre_type == "node":
            embedding = await get_embedding(pre_data["content"])
        elif pre_type == "edge":
            pre_norm = normalize_edge_semantics(
                raw_predicate=pre_data.get("predicate", ""),
                source_id=pre_data.get("source_id", ""),
                target_id=pre_data.get("target_id", ""),
                verbal_label=pre_data.get("verbalLabel"),
                flip_on_passive=False,
            )
            if pre_norm["predicate"] not in ALLOWED_PREDICATES:
                raise ValueError(f"Invalid predicate: {pre_data.get('predicate')}")
        else:
            raise ValueError(f"Unsupported staging item type: {pre_type}")

        # 2. Atomic write transaction (re-verifies PENDING state inside tx)
        tx = await session.begin_transaction()
        async with tx:
            res = await tx.run(fetch_query, {"id": item_id})
            record = await res.single()
            if not record:
                return False

            item_type = record["type"]
            data = json.loads(record["data_str"])

            if item_type == "node":
                node_id = data["id"]
                ntype = data["type"]
                title = data["title"]
                content = data["content"]
                parent_topic = data.get("parent_topic") or "General"
                citations_json = json.dumps(data.get("citations") or [])
                heading = data.get("heading") or ""

                deploy_query = """
                MERGE (t:Topic {name: $parent_topic})
                ON CREATE SET t.id = $new_topic_id, t.createdAt = $now, t.updatedAt = $now, t.rawContent = "", t.images = []
                
                MERGE (b:MicroBlock {id: $node_id})
                ON CREATE SET b.type = $type, b.title = $title, b.content = $content, b.embedding = $embedding,
                              b.citations = $citations, b.heading = $heading,
                              b.reviewCount = 0, b.intervalDays = 0, b.easeFactor = 2.5
                ON MATCH SET b.type = $type, b.title = $title, b.content = $content, b.embedding = $embedding,
                             b.citations = $citations, b.heading = $heading
                
                MERGE (t)-[:CONTAINS]->(b)
                RETURN b.id
                """
                params = {
                    "parent_topic": parent_topic,
                    "new_topic_id": str(uuid.uuid4()),
                    "node_id": node_id,
                    "type": ntype,
                    "title": title,
                    "content": content,
                    "embedding": embedding,
                    "citations": citations_json,
                    "heading": heading,
                    "now": datetime.utcnow().isoformat()
                }
                await tx.run(deploy_query, params)

            elif item_type == "edge":
                raw_pred = data.get("predicate", "")
                norm = normalize_edge_semantics(
                    raw_predicate=raw_pred,
                    source_id=data["source_id"],
                    target_id=data["target_id"],
                    verbal_label=data.get("verbalLabel"),
                    flip_on_passive=False,
                )
                src_id = norm["source_id"]
                tgt_id = norm["target_id"]
                predicate = norm["predicate"]
                verbal_label = norm["verbalLabel"]
                rationale = (data.get("rationale") or data.get("description") or "").strip()
                confidence = data.get("confidence") or 1.0
                certainty = data.get("certainty") or "inferred"

                if predicate not in ALLOWED_PREDICATES:
                    raise ValueError(f"Invalid predicate: {predicate}. Must be one of {ALLOWED_PREDICATES}")

                src_is_topic = isinstance(src_id, str) and src_id.startswith("topic:")
                tgt_is_topic = isinstance(tgt_id, str) and tgt_id.startswith("topic:")
                src_topic = src_id[6:] if src_is_topic else ""
                tgt_topic = tgt_id[6:] if tgt_is_topic else ""

                # If approving a stronger semantic predicate (or explicit upgrade), remove redundant AI RELATES_TO edge
                upgrades = data.get("upgrades_edge")
                if upgrades and upgrades.get("predicate") == "RELATES_TO":
                    await tx.run(
                        """
                        MATCH (us:MicroBlock {id: $u_src})-[old:RELATES_TO]->(ut:MicroBlock {id: $u_tgt})
                        DELETE old
                        """,
                        {"u_src": upgrades.get("source_id", src_id), "u_tgt": upgrades.get("target_id", tgt_id)},
                    )
                elif predicate != "RELATES_TO" and not src_is_topic and not tgt_is_topic:
                    await tx.run(
                        """
                        MATCH (s:MicroBlock {id: $src_id})-[old:RELATES_TO]-(t:MicroBlock {id: $tgt_id})
                        WHERE COALESCE(old.manual, false) = false
                        DELETE old
                        """,
                        {"src_id": src_id, "tgt_id": tgt_id},
                    )

                deploy_query = f"""
                MATCH (s)
                WHERE ($src_is_topic = true AND s:Topic AND s.name = $src_topic)
                   OR ($src_is_topic = false AND s:MicroBlock AND s.id = $src_id)
                MATCH (t)
                WHERE ($tgt_is_topic = true AND t:Topic AND t.name = $tgt_topic)
                   OR ($tgt_is_topic = false AND t:MicroBlock AND t.id = $tgt_id)
                MERGE (s)-[r:{predicate}]->(t)
                SET r.confidence = $confidence,
                    r.verbalLabel = $verbal_label,
                    r.rationale = $rationale,
                    r.certainty = $certainty
                RETURN type(r) as rel_type
                """
                edge_res = await tx.run(deploy_query, {
                    "src_id": src_id,
                    "tgt_id": tgt_id,
                    "src_is_topic": src_is_topic,
                    "tgt_is_topic": tgt_is_topic,
                    "src_topic": src_topic,
                    "tgt_topic": tgt_topic,
                    "confidence": confidence,
                    "verbal_label": verbal_label,
                    "rationale": rationale,
                    "certainty": certainty,
                })
                edge_rec = await edge_res.single()
                if not edge_rec:
                    diag = await tx.run(
                        """
                        OPTIONAL MATCH (sp:StagingItem {type: "node", dataId: $src_id, status: "PENDING"})
                        OPTIONAL MATCH (tp:StagingItem {type: "node", dataId: $tgt_id, status: "PENDING"})
                        OPTIONAL MATCH (sl:MicroBlock {id: $src_id})
                        OPTIONAL MATCH (tl:MicroBlock {id: $tgt_id})
                        RETURN sp IS NOT NULL AS src_pending, tp IS NOT NULL AS tgt_pending,
                               sl IS NOT NULL AS src_live, tl IS NOT NULL AS tgt_live
                        """,
                        {"src_id": src_id, "tgt_id": tgt_id},
                    )
                    drow = await diag.single()
                    if drow:
                        pending_names = []
                        missing_names = []
                        if not drow["src_live"] and not src_is_topic:
                            (pending_names if drow["src_pending"] else missing_names).append(src_id)
                        if not drow["tgt_live"] and not tgt_is_topic:
                            (pending_names if drow["tgt_pending"] else missing_names).append(tgt_id)
                        if missing_names:
                            raise ValueError(
                                f"Cannot approve edge because concept(s) {', '.join(missing_names)} were dismissed or removed from Staging."
                            )
                        if pending_names:
                            raise ValueError(
                                f"Concept(s) {', '.join(pending_names)} are still pending in Staging — approve them first or use 'Approve Concept & Link'."
                            )
                    raise ValueError(
                        f"Cannot approve edge '{src_id} -> {tgt_id}' before both connected concept nodes are approved into the graph."
                    )

            status_query = """
            MATCH (s:StagingItem {id: $id})
            SET s.status = "APPROVED"
            """
            await tx.run(status_query, {"id": item_id})
            await tx.commit()
            return True

async def approve_staging_with_dependencies(
    item_id: str, include_dependencies: bool = False
) -> Dict[str, Any]:
    """
    Approves a staging item, optionally approving its missing PENDING prerequisite
    concept node items first when include_dependencies=True.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    if not include_dependencies:
        ok = await approve_staging_item(item_id)
        return {"ok": ok, "approved_ids": [item_id] if ok else []}

    async with driver.session() as session:
        res = await session.run(
            'MATCH (s:StagingItem {id: $id, status: "PENDING"}) RETURN s.type AS type, s.data AS data_str',
            {"id": item_id},
        )
        rec = await res.single()
        if not rec:
            return {"ok": False, "approved_ids": []}
        if rec["type"] != "edge":
            ok = await approve_staging_item(item_id)
            return {"ok": ok, "approved_ids": [item_id] if ok else []}

        edata = json.loads(rec["data_str"] or "{}")
        endpoints = [e for e in (edata.get("source_id"), edata.get("target_id")) if e]
        dep_res = await session.run(
            """
            UNWIND $endpoints AS eid
            OPTIONAL MATCH (b:MicroBlock {id: eid})
            OPTIONAL MATCH (t:Topic) WHERE t.name = eid OR ('topic:' + t.name) = eid
            OPTIONAL MATCH (p:StagingItem {type: "node", dataId: eid, status: "PENDING"})
            RETURN eid AS eid, (b IS NOT NULL OR t IS NOT NULL) AS is_live, p.id AS pending_id
            """,
            {"endpoints": endpoints},
        )
        dep_rows = [r.data() async for r in dep_res]

    missing_dead = [r["eid"] for r in dep_rows if not r["is_live"] and not r["pending_id"]]
    if missing_dead:
        raise ValueError(
            f"Cannot approve edge because prerequisite concept(s) {', '.join(missing_dead)} were previously dismissed or removed."
        )

    approved_ids: List[str] = []
    seen_dep_ids = set()
    for r in dep_rows:
        pid = r.get("pending_id")
        if not r["is_live"] and pid and pid not in seen_dep_ids:
            seen_dep_ids.add(pid)
            dep_ok = await approve_staging_item(pid)
            if dep_ok:
                approved_ids.append(pid)

    edge_ok = await approve_staging_item(item_id)
    if edge_ok:
        approved_ids.append(item_id)
    return {"ok": edge_ok, "approved_ids": approved_ids}


async def dismiss_staging_item(item_id: str) -> bool:
    """Dismisses an item in the staging inbox."""
    res = await dismiss_staging_item_with_cascade(item_id)
    return bool(res.get("ok"))


async def dismiss_staging_item_with_cascade(item_id: str) -> Dict[str, Any]:
    """
    Dismisses a pending StagingItem and cascades dismissal to any PENDING edge items
    whose dismissed node endpoint does not already exist in the live graph.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    MATCH (s:StagingItem {id: $id, status: "PENDING"})
    SET s.status = "DISMISSED"
    RETURN s.id AS id, s.type AS type, s.dataId AS dataId
    """
    async with driver.session() as session:
        res = await session.run(query, {"id": item_id})
        record = await res.single()
        if not record:
            return {"ok": False, "dismissed_ids": []}

        dismissed_ids = [record["id"]]
        if record["type"] == "node" and record["dataId"]:
            cascade_q = """
            OPTIONAL MATCH (live:MicroBlock {id: $node_id})
            WITH live WHERE live IS NULL
            MATCH (e:StagingItem {type: "edge", status: "PENDING"})
            WHERE e.dataSourceId = $node_id OR e.dataTargetId = $node_id
            SET e.status = "DISMISSED"
            RETURN collect(e.id) AS cascaded
            """
            c_res = await session.run(cascade_q, {"node_id": record["dataId"]})
            c_rec = await c_res.single()
            if c_rec and c_rec["cascaded"]:
                dismissed_ids.extend([cid for cid in c_rec["cascaded"] if cid])

        return {"ok": True, "dismissed_ids": dismissed_ids}


async def restore_dismissed_staging_node(node_id: str) -> Optional[str]:
    """Restores a previously DISMISSED concept StagingItem back into PENDING Staging."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    now = datetime.utcnow().isoformat()
    async with driver.session() as session:
        res = await session.run(
            """
            MATCH (s:StagingItem {type: "node", dataId: $node_id, status: "DISMISSED"})
            SET s.status = "PENDING", s.createdAt = $now
            RETURN s.id AS id
            """,
            {"node_id": node_id, "now": now},
        )
        rec = await res.single()
        return rec["id"] if rec else None


async def dismiss_orphaned_staging_edges() -> List[str]:
    """Finds PENDING edges blocked on missing/dismissed nodes and marks them DISMISSED."""
    pending = await get_staging_items("PENDING")
    orphan_ids = [
        item["id"]
        for item in pending
        if item.get("type") == "edge"
        and (item.get("dependencyStatus") or {}).get("readiness") == "blocked_missing"
    ]
    if not orphan_ids:
        return []
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    async with driver.session() as session:
        await session.run(
            """
            MATCH (s:StagingItem {status: "PENDING"})
            WHERE s.id IN $ids
            SET s.status = "DISMISSED"
            """,
            {"ids": orphan_ids},
        )
    return orphan_ids


async def update_staging_item(item_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """
    Allows human-in-the-loop refinement of a pending StagingItem edge before approval:
    flip direction, switch canonical predicate, or customize verbalLabel / rationale.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        res = await session.run(
            'MATCH (s:StagingItem {id: $id, status: "PENDING"}) RETURN s { .id, .type, .status, .source, .createdAt } as item, s.data as data_str',
            {"id": item_id},
        )
        rec = await res.single()
        if not rec:
            return None

        item = rec["item"]
        data = json.loads(rec["data_str"])
        if item["type"] != "edge":
            raise ValueError("Only edge staging items support predicate and direction refinement.")

        if updates.get("flip_direction"):
            data["source_id"], data["target_id"] = data.get("target_id", ""), data.get("source_id", "")
            if "source" in data or "target" in data:
                old_src = data.get("source")
                old_tgt = data.get("target")
                if old_tgt is not None:
                    data["source"] = old_tgt
                else:
                    data.pop("source", None)
                if old_src is not None:
                    data["target"] = old_src
                else:
                    data.pop("target", None)
            data["needsDirectionReview"] = False

        next_pred = updates.get("predicate") or data.get("predicate", "RELATES_TO")
        explicit_verbal = updates.get("verbalLabel")
        if explicit_verbal is None and updates.get("predicate") and updates["predicate"] != data.get("predicate"):
            # Reset verbal label when switching canonical category unless caller also supplied a custom phrase
            explicit_verbal = ""

        norm = normalize_edge_semantics(
            raw_predicate=next_pred,
            source_id=data.get("source_id", ""),
            target_id=data.get("target_id", ""),
            verbal_label=explicit_verbal if explicit_verbal is not None else data.get("verbalLabel"),
            flip_on_passive=False,
        )
        data["predicate"] = norm["predicate"]
        data["verbalLabel"] = norm["verbalLabel"]
        if "rationale" in updates and updates["rationale"] is not None:
            data["rationale"] = updates["rationale"].strip()
        if updates.get("predicate"):
            data["needsDirectionReview"] = False

        await session.run(
            """
            MATCH (s:StagingItem {id: $id, status: "PENDING"})
            SET s.data = $data_str,
                s.dataSourceId = $src_id,
                s.dataTargetId = $tgt_id,
                s.dataPredicate = $pred
            """,
            {
                "id": item_id,
                "data_str": json.dumps(data),
                "src_id": data.get("source_id", ""),
                "tgt_id": data.get("target_id", ""),
                "pred": data["predicate"],
            },
        )
        ref_ids = [rid for rid in (data.get("source_id"), data.get("target_id")) if rid]
        if ref_ids:
            lookup_q = """
            MATCH (b:MicroBlock)
            WHERE b.id IN $ids
            OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b)
            RETURN b.id AS id, b.title AS title, b.content AS content, t.name AS topicName
            """
            lookup_res = await session.run(lookup_q, {"ids": ref_ids})
            node_map = {}
            async for lr in lookup_res:
                node_map[lr["id"]] = {
                    "id": lr["id"],
                    "title": lr["title"] or lr["id"],
                    "content": lr["content"] or "",
                    "topicName": lr["topicName"] or "General",
                }
            if data.get("source_id") in node_map:
                data["source"] = node_map[data["source_id"]]
            if data.get("target_id") in node_map:
                data["target"] = node_map[data["target_id"]]

        item["data"] = data
        return item


# --- SEMANTIC SEARCH SERVICE ---

async def semantic_search(query_text: str, top_k: int = 5) -> List[Dict[str, Any]]:
    """
    Hybrid vector + lexical similarity search across MicroBlocks.
    Uses input_type='search_query' and prioritizes exact title/content token hits cleanly.
    """
    cleaned = (query_text or "").strip()
    if not cleaned:
        return []
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query_emb = await get_embedding(cleaned, input_type="search_query")
    tokens = [tok for tok in re.findall(r"[a-z0-9]{2,}", cleaned.lower())]

    search_query = """
    CALL db.index.vector.queryNodes('micro_embedding', $cand_k, $query_emb)
    YIELD node, score
    MATCH (t:Topic)-[:CONTAINS]->(node)
    RETURN node { .id, .type, .title, .content } as micro, t.name as parentTopic, score
    """
    lexical_query = """
    MATCH (t:Topic)-[:CONTAINS]->(node:MicroBlock)
    WHERE any(tok IN $tokens WHERE toLower(coalesce(node.title, '')) CONTAINS tok OR toLower(coalesce(node.content, '')) CONTAINS tok)
    RETURN node { .id, .type, .title, .content } as micro, t.name as parentTopic
    """

    async with driver.session() as session:
        by_id: Dict[str, Dict[str, Any]] = {}
        try:
            result = await session.run(search_query, {"cand_k": max(top_k * 2, 12), "query_emb": query_emb})
            async for r in result:
                item = dict(r["micro"])
                item["parentTopic"] = r["parentTopic"]
                vec_score = float(r["score"] or 0.0)
                item["_vec"] = vec_score
                by_id[item["id"]] = item
        except Exception as e:
            logger.error(f"Semantic search vector query failed (index might not be ready yet): {e}")

        if tokens:
            lex_res = await session.run(lexical_query, {"tokens": tokens})
            async for r in lex_res:
                item = dict(r["micro"])
                mid = item["id"]
                if mid not in by_id:
                    item["parentTopic"] = r["parentTopic"]
                    item["_vec"] = 0.25
                    by_id[mid] = item

        ranked: List[Dict[str, Any]] = []
        for item in by_id.values():
            title_l = (item.get("title") or "").lower()
            content_l = (item.get("content") or "").lower()
            title_hits = sum(1 for tok in tokens if tok in title_l)
            content_hits = sum(1 for tok in tokens if tok in content_l)
            lex_boost = min(0.35, title_hits * 0.14 + content_hits * 0.05)
            final_score = round(min(1.0, item.pop("_vec", 0.0) + lex_boost), 4)
            # Filter noisy low-relevance vector hits that have zero lexical match
            if final_score < 0.20 and title_hits == 0 and content_hits == 0:
                continue
            item["score"] = final_score
            ranked.append(item)

        ranked.sort(key=lambda x: x["score"], reverse=True)
        return ranked[:top_k]


async def get_edges_between_nodes(node_ids: List[str]) -> List[Dict[str, Any]]:
    """Returns canonical edges whose endpoints are both inside node_ids."""
    clean_ids = [nid for nid in node_ids if nid]
    if len(clean_ids) < 2:
        return []
    driver = db_manager.get_driver()
    if not driver:
        return []
    q = """
    MATCH (s)-[r]->(t)
    WHERE type(r) IN $allowed
      AND ((s:MicroBlock AND s.id IN $ids) OR (s:Topic AND s.name IN $ids))
      AND ((t:MicroBlock AND t.id IN $ids) OR (t:Topic AND t.name IN $ids))
    RETURN r, coalesce(s.id, s.name) AS src, coalesce(t.id, t.name) AS tgt
    """
    edges: List[Dict[str, Any]] = []
    async with driver.session() as session:
        res = await session.run(q, {"ids": clean_ids, "allowed": list(ALLOWED_PREDICATES)})
        async for rec in res:
            rel = rec["r"]
            src = rec["src"]
            tgt = rec["tgt"]
            pred = rel.type
            edges.append({
                "data": {
                    "id": f"{src}-{pred}-{tgt}",
                    "source": src,
                    "target": tgt,
                    "label": pred,
                    "predicate": pred,
                    "verbalLabel": rel.get("verbalLabel") or get_default_verbal_label(pred),
                    "rationale": rel.get("rationale") or "",
                }
            })
    return edges

from neo4j.graph import Node, Relationship, Path

def parse_raw_elements(records) -> Dict[str, Any]:
    nodes = {}
    edges = {}
    
    def _node_cy_id(n: Node) -> Optional[str]:
        if "Topic" in n.labels:
            return n.get("name") or n.get("id")
        return n.get("id") or n.get("name")

    def add_node(n: Node):
        nid = _node_cy_id(n)
        if not nid:
            return
        label = n.get("title") or n.get("name") or nid
        ntype = "Topic" if "Topic" in n.labels else n.get("type", "Unknown")
        nodes[nid] = {
            "data": {
                "id": nid,
                "label": label,
                "type": ntype,
                "content": n.get("content", "")
            }
        }

    def add_rel(r: Relationship):
        start_id = _node_cy_id(r.start_node)
        end_id = _node_cy_id(r.end_node)
        pred = r.type
        if start_id and end_id and pred != "CONTAINS":
            eid = f"{start_id}-{pred}-{end_id}"
            edges[eid] = {
                "data": {
                    "id": eid,
                    "source": start_id,
                    "target": end_id,
                    "label": pred,
                    "predicate": pred,
                    "verbalLabel": r.get("verbalLabel") or get_default_verbal_label(pred),
                    "rationale": r.get("rationale") or "",
                    "confidence": r.get("confidence") or 1.0,
                    "manual": bool(r.get("manual")),
                }
            }

    for record in records:
        for val in record.values():
            if isinstance(val, Node):
                add_node(val)
            elif isinstance(val, Relationship):
                add_rel(val)
            elif isinstance(val, Path):
                for node in val.nodes:
                    add_node(node)
                for rel in val.relationships:
                    add_rel(rel)
            elif isinstance(val, list):
                for item in val:
                    if isinstance(item, Node):
                        add_node(item)
                    elif isinstance(item, Relationship):
                        add_rel(item)
                        
    return {"nodes": list(nodes.values()), "edges": list(edges.values())}

FORBIDDEN_CYPHER_CLAUSE_RE = re.compile(
    r"\b(CREATE|MERGE|SET|DELETE|DETACH|REMOVE|DROP|FOREACH|LOAD\s+CSV|ALTER|START|STOP|DEALLOCATE|GRANT|REVOKE|DENY|CALL\s+(?:dbms|apoc\.(?:export|import|periodic|trigger|cypher)))\b",
    re.IGNORECASE,
)


def validate_readonly_cypher(cypher_query: str) -> str:
    """
    Validates that an LLM-generated query is a single read-only Cypher statement
    (no write/admin clauses, no multi-statement semicolons, must include MATCH & RETURN).
    """
    cleaned = (cypher_query or "").strip()
    if cleaned.endswith(";"):
        cleaned = cleaned[:-1].strip()
    if not cleaned:
        raise ValueError("Generated query was empty. Please rephrase your question.")

    # Strip quoted/backtick literals before inspecting keywords/semicolons
    unquoted = re.sub(r"'([^'\\]|\\.)*'|\"([^\"\\]|\\.)*\"|`([^`\\]|\\.)*`", " ", cleaned)
    if ";" in unquoted:
        raise ValueError("Multiple Cypher statements are not permitted.")
    if FORBIDDEN_CYPHER_CLAUSE_RE.search(unquoted):
        raise ValueError("Only read-only graph queries are allowed. Mutating statements were blocked.")
    if not re.match(r"^\s*(OPTIONAL\s+MATCH|MATCH|WITH|UNWIND)\b", unquoted, re.IGNORECASE) or not re.search(r"\bRETURN\b", unquoted, re.IGNORECASE):
        raise ValueError("Could not translate your request into a valid read-only Cypher query.")
    if not re.search(r"\bLIMIT\s+\d+\b", unquoted, re.IGNORECASE):
        cleaned = f"{cleaned}\nLIMIT 25"
    return cleaned


async def execute_custom_query(cypher_query: str) -> Dict[str, Any]:
    """Runs a validated read-only Cypher query and returns Cytoscape nodes and edges."""
    safe_cypher = validate_readonly_cypher(cypher_query)
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    async with driver.session(default_access_mode=neo4j.READ_ACCESS) as session:
        try:
            result = await session.run(safe_cypher)
            records = [record async for record in result]
            return parse_raw_elements(records)
        except Neo4jError as e:
            logger.warning(f"Read-only Cypher syntax/execution error: {e}")
            raise ValueError("The generated Cypher query had a syntax issue. Try rephrasing with concept or relationship names.")
        except Exception as e:
            logger.error(f"Custom Cypher execution failed: {e}")
            raise e


# --- TOPIC EXPANSION ---

async def expand_topic_blocks(topic_name: str) -> List[Dict[str, Any]]:
    """Retrieves all MicroBlocks under a specific topic by name."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    query = """
    MATCH (t:Topic {name: $name})-[:CONTAINS]->(b:MicroBlock)
    RETURN b { .id, .type, .title, .content } as micro
    """
    async with driver.session() as session:
        result = await session.run(query, {"name": topic_name})
        blocks = []
        async for r in result:
            blocks.append(r["micro"])
        return blocks


# --- STRUCTURAL QUERY ---

async def structural_query(
    src_type: str, predicate: str, tgt_type: str
) -> Dict[str, Any]:
    """
    Executes a structural graph query: SourceType -[predicate]-> TargetType.
    Supports 'Any' or empty wildcards for src_type, predicate, and tgt_type.
    Validates non-wildcard predicates against ALLOWED_PREDICATES.
    Returns Cytoscape-formatted {nodes, edges, highlightedPath}.
    """
    src_filter = "" if not src_type or src_type == "Any" else src_type
    pred_raw = "" if not predicate or predicate == "Any" else predicate.strip()
    pred_filter = ""
    if pred_raw:
        pred_upper = re.sub(r"[^a-zA-Z0-9]+", "_", pred_raw).strip("_").upper()
        if pred_upper in ALLOWED_PREDICATES:
            pred_filter = pred_upper
        else:
            norm_q = normalize_edge_semantics(pred_raw, flip_on_passive=False)
            pred_filter = norm_q["predicate"]
    tgt_filter = "" if not tgt_type or tgt_type == "Any" else tgt_type

    if pred_filter and pred_filter not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {pred_filter}. Must be one of {ALLOWED_PREDICATES}")

    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    rel_pattern = f"[r:{pred_filter}]" if pred_filter else "[r]"
    where_clauses = ["(s:MicroBlock OR s:Topic)", "(t:MicroBlock OR t:Topic)"]
    if not pred_filter:
        where_clauses.append("type(r) IN $allowed_predicates")
    if src_filter:
        if src_filter == "Topic":
            where_clauses.append("s:Topic")
        else:
            where_clauses.append("s.type = $src_type")
    if tgt_filter:
        if tgt_filter == "Topic":
            where_clauses.append("t:Topic")
        else:
            where_clauses.append("t.type = $tgt_type")

    cypher = f"""
    MATCH p=(s)-{rel_pattern}->(t)
    WHERE {' AND '.join(where_clauses)}
    RETURN p LIMIT 25
    """
    params = {
        "src_type": src_filter,
        "tgt_type": tgt_filter,
        "allowed_predicates": list(ALLOWED_PREDICATES),
    }
    async with driver.session(default_access_mode=neo4j.READ_ACCESS) as session:
        res = await session.run(cypher, params)
        records = [r async for r in res]
        parsed = parse_raw_elements(records)

    return {
        "nodes": parsed["nodes"],
        "edges": parsed["edges"],
        "highlightedPath": [n["data"]["id"] for n in parsed["nodes"]]
    }


# --- MANUAL GRAPH CRUD & COMMANDS ---

def _slugify_id(text: str) -> str:
    """Generates a lowercase underscore identifier from human-readable title text."""
    slug = re.sub(r"[^a-z0-9]+", "_", (text or "").lower()).strip("_")
    return slug or f"concept_{uuid.uuid4().hex[:8]}"


async def _ensure_unique_block_id(session, base_id: str) -> str:
    res = await session.run(
        "MATCH (b:MicroBlock) WHERE b.id = $base OR b.id STARTS WITH $prefix RETURN b.id AS id",
        {"base": base_id, "prefix": f"{base_id}_"},
    )
    existing = {r["id"] async for r in res}
    if base_id not in existing:
        return base_id
    idx = 2
    while f"{base_id}_{idx}" in existing:
        idx += 1
    return f"{base_id}_{idx}"


async def create_manual_node(
    topic_name: str,
    node_type: str,
    title: str,
    content: str,
    node_id: Optional[str] = None,
    citations: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Manually creates a MicroBlock under a Topic (creating the Topic if needed)."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    clean_topic = (topic_name or "General").strip() or "General"
    clean_title = (title or "").strip()
    clean_content = (content or "").strip()
    if not clean_title or not clean_content:
        raise ValueError("Both title and content are required to create a concept node.")

    embedding = await get_embedding(f"{clean_title}: {clean_content}")
    citations_json = json.dumps(citations or [])
    now = datetime.utcnow().isoformat()

    async with driver.session() as session:
        final_id = node_id.strip() if node_id else await _ensure_unique_block_id(session, _slugify_id(clean_title))
        query = """
        MERGE (t:Topic {name: $topic_name})
        ON CREATE SET t.id = $new_topic_id, t.createdAt = $now, t.updatedAt = $now, t.rawContent = "", t.images = []
        CREATE (b:MicroBlock {
            id: $id,
            type: $type,
            title: $title,
            content: $content,
            embedding: $embedding,
            citations: $citations,
            heading: "",
            reviewCount: 0,
            intervalDays: 0,
            easeFactor: 2.5,
            manual: true
        })
        MERGE (t)-[:CONTAINS]->(b)
        RETURN b { .id, .type, .title, .content, .citations } as micro, t.name as parentTopic
        """
        try:
            res = await session.run(
                query,
                {
                    "topic_name": clean_topic,
                    "new_topic_id": str(uuid.uuid4()),
                    "now": now,
                    "id": final_id,
                    "type": node_type,
                    "title": clean_title,
                    "content": clean_content,
                    "embedding": embedding,
                    "citations": citations_json,
                },
            )
            rec = await res.single()
        except ConstraintError:
            raise ValueError(f"A concept node with id '{final_id}' already exists.")

    m = rec["micro"]
    try:
        parsed_cits = json.loads(m.get("citations") or "[]")
    except Exception:
        parsed_cits = []
    return {
        "data": {
            "id": m["id"],
            "label": m["title"] or m["id"],
            "content": m["content"],
            "type": m["type"],
            "parent": rec["parentTopic"],
            "citations": parsed_cits,
        }
    }


async def update_manual_node(
    node_id: str,
    title: Optional[str] = None,
    node_type: Optional[str] = None,
    content: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Updates an existing MicroBlock's title, type, or content (recomputing embedding)."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        existing_res = await session.run(
            "OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b:MicroBlock {id: $id}) RETURN b { .id, .type, .title, .content } as micro, t.name as parentTopic",
            {"id": node_id},
        )
        existing_rec = await existing_res.single()
        if not existing_rec or not existing_rec["micro"]:
            return None

        cur = existing_rec["micro"]
        new_title = title.strip() if title is not None else cur.get("title", "")
        new_type = node_type if node_type is not None else cur.get("type", "Definition")
        new_content = content.strip() if content is not None else cur.get("content", "")
        new_emb = await get_embedding(f"{new_title}: {new_content}")

        update_q = """
        MATCH (b:MicroBlock {id: $id})
        SET b.title = $title, b.type = $type, b.content = $content, b.embedding = $embedding
        RETURN b { .id, .type, .title, .content } as micro
        """
        res = await session.run(
            update_q,
            {
                "id": node_id,
                "title": new_title,
                "type": new_type,
                "content": new_content,
                "embedding": new_emb,
            },
        )
        rec = await res.single()
        m = rec["micro"]
        return {
            "data": {
                "id": m["id"],
                "label": m["title"] or m["id"],
                "content": m["content"],
                "type": m["type"],
                "parent": existing_rec["parentTopic"],
            }
        }


async def delete_manual_node(node_id: str) -> bool:
    """Deletes a MicroBlock, its relationships, and any PENDING StagingItems referencing it."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    async with driver.session() as session:
        res = await session.run(
            "MATCH (b:MicroBlock {id: $id}) DETACH DELETE b",
            {"id": node_id},
        )
        summary = await res.consume()
        deleted = summary.counters.nodes_deleted > 0
        if deleted:
            await _cleanup_staging_for_deleted_entities(session, [node_id])
        return deleted


async def _resolve_graph_entity(session, identifier: str) -> Optional[Dict[str, str]]:
    """
    Resolves a Topic or MicroBlock by id, Topic name, or case-insensitive title/name.
    Returns {'kind': 'Topic'|'MicroBlock', 'cy_id': ..., 'label': ...}.
    """
    raw = (identifier or "").strip().strip('"').strip("'")
    if not raw:
        return None

    prefer_topic = False
    if raw.lower().startswith("topic:"):
        prefer_topic = True
        raw = raw[6:].strip()

    if not prefer_topic:
        q_block = """
        MATCH (b:MicroBlock)
        WHERE b.id = $val OR toLower(coalesce(b.title, "")) = toLower($val)
        RETURN b.id AS id, coalesce(b.title, b.id) AS label
        LIMIT 2
        """
        res = await session.run(q_block, {"val": raw})
        rows = [r async for r in res]
        if len(rows) == 1:
            return {"kind": "MicroBlock", "cy_id": rows[0]["id"], "label": rows[0]["label"]}
        if len(rows) > 1:
            raise ValueError(f"Multiple concepts match '{raw}'. Use the exact concept ID.")

    q_topic = """
    MATCH (t:Topic)
    WHERE t.id = $val OR toLower(t.name) = toLower($val)
    RETURN t.name AS name
    LIMIT 1
    """
    t_res = await session.run(q_topic, {"val": raw})
    t_rec = await t_res.single()
    if t_rec:
        return {"kind": "Topic", "cy_id": t_rec["name"], "label": t_rec["name"]}

    return None


async def _resolve_and_prepare_edge(
    session,
    source_ref: str,
    target_ref: str,
    predicate: str,
    verbal_label: Optional[str] = None,
    rationale: Optional[str] = None,
    flip_on_passive: bool = True,
    force_flip: bool = False,
) -> Dict[str, Any]:
    """Resolves endpoints, validates containment, and canonicalizes predicate semantics."""
    src = await _resolve_graph_entity(session, source_ref)
    if not src:
        raise ValueError(f"Source topic or concept '{source_ref}' was not found.")
    tgt = await _resolve_graph_entity(session, target_ref)
    if not tgt:
        raise ValueError(f"Target topic or concept '{target_ref}' was not found.")

    if src["kind"] == tgt["kind"] and src["cy_id"] == tgt["cy_id"]:
        raise ValueError("Cannot connect a node or topic to itself.")

    if force_flip:
        src, tgt = tgt, src

    norm = normalize_edge_semantics(
        raw_predicate=predicate,
        source_id=src["cy_id"],
        target_id=tgt["cy_id"],
        verbal_label=verbal_label,
        flip_on_passive=flip_on_passive,
    )
    canonical_pred = norm["predicate"]
    resolved_verbal = norm["verbalLabel"]
    resolved_rationale = (rationale or "").strip()

    if norm["wasFlipped"]:
        src, tgt = tgt, src

    if canonical_pred not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {predicate}. Allowed: {sorted(ALLOWED_PREDICATES)}")

    # Guard against parent-to-child relational edges inside Cytoscape compound nodes
    if src["kind"] != tgt["kind"]:
        parent_name = src["cy_id"] if src["kind"] == "Topic" else tgt["cy_id"]
        child_id = tgt["cy_id"] if tgt["kind"] == "MicroBlock" else src["cy_id"]
        own_check = await session.run(
            "OPTIONAL MATCH (:Topic {name: $p})-[r:CONTAINS]->(:MicroBlock {id: $c}) RETURN r IS NOT NULL AS is_own",
            {"p": parent_name, "c": child_id},
        )
        own_rec = await own_check.single()
        if own_rec and own_rec["is_own"]:
            raise ValueError(
                f"'{child_id}' is already inside topic '{parent_name}'. Connect concepts across topics or connect two topics."
            )

    return {
        "src": src,
        "tgt": tgt,
        "canonical_pred": canonical_pred,
        "verbal_label": resolved_verbal,
        "rationale": resolved_rationale,
        "was_flipped": bool(force_flip) ^ bool(norm["wasFlipped"]),
    }


def _format_edge_payload(
    src: Dict[str, str],
    tgt: Dict[str, str],
    canonical_pred: str,
    verbal_label: str,
    rationale: str,
    confidence: float,
    was_flipped: bool,
) -> Dict[str, Any]:
    return {
        "data": {
            "id": f"{src['cy_id']}-{canonical_pred}-{tgt['cy_id']}",
            "source": src["cy_id"],
            "target": tgt["cy_id"],
            "label": canonical_pred,
            "predicate": canonical_pred,
            "verbalLabel": verbal_label,
            "rationale": rationale,
            "certainty": "verified",
            "confidence": float(confidence),
            "manual": True,
            "sourceLabel": src["label"],
            "targetLabel": tgt["label"],
            "wasFlipped": was_flipped,
        }
    }


async def create_manual_edge(
    source_ref: str,
    target_ref: str,
    predicate: str,
    confidence: float = 1.0,
    verbal_label: Optional[str] = None,
    rationale: Optional[str] = None,
    flip_on_passive: bool = True,
) -> Dict[str, Any]:
    """Manually connects two Topics or MicroBlocks with canonicalized + verbal proposition semantics."""
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        prep = await _resolve_and_prepare_edge(
            session, source_ref, target_ref, predicate, verbal_label, rationale, flip_on_passive
        )
        src, tgt = prep["src"], prep["tgt"]
        canonical_pred = prep["canonical_pred"]

        src_match = "(s:Topic {name: $src_id})" if src["kind"] == "Topic" else "(s:MicroBlock {id: $src_id})"
        tgt_match = "(t:Topic {name: $tgt_id})" if tgt["kind"] == "Topic" else "(t:MicroBlock {id: $tgt_id})"

        cypher = f"""
        MATCH {src_match}
        MATCH {tgt_match}
        MERGE (s)-[r:{canonical_pred}]->(t)
        SET r.confidence = $confidence,
            r.verbalLabel = $verbal_label,
            r.rationale = $rationale,
            r.certainty = "verified",
            r.manual = true
        RETURN type(r) AS predicate
        """
        res = await session.run(
            cypher,
            {
                "src_id": src["cy_id"],
                "tgt_id": tgt["cy_id"],
                "confidence": float(confidence),
                "verbal_label": prep["verbal_label"],
                "rationale": prep["rationale"],
            },
        )
        rec = await res.single()
        if not rec:
            raise ValueError("Failed to create connection between the specified nodes.")

        return _format_edge_payload(
            src, tgt, canonical_pred, prep["verbal_label"], prep["rationale"], confidence, prep["was_flipped"]
        )


async def update_manual_edge(
    source_ref: str,
    target_ref: str,
    old_predicate: str,
    new_predicate: str,
    verbal_label: Optional[str] = None,
    rationale: Optional[str] = None,
    flip_direction: bool = False,
) -> Dict[str, Any]:
    """Updates an existing edge's predicate, verbal label, rationale, or direction atomically."""
    old_norm = normalize_edge_semantics(old_predicate, flip_on_passive=False)
    old_canon = old_norm["predicate"]
    if old_canon not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid existing predicate: {old_predicate}")

    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        old_src = await _resolve_graph_entity(session, source_ref)
        old_tgt = await _resolve_graph_entity(session, target_ref)
        if not old_src or not old_tgt:
            raise ValueError("Original source or target node was not found.")

        prep = await _resolve_and_prepare_edge(
            session,
            source_ref,
            target_ref,
            new_predicate,
            verbal_label,
            rationale,
            flip_on_passive=not flip_direction,
            force_flip=flip_direction,
        )
        new_src, new_tgt = prep["src"], prep["tgt"]
        new_canon = prep["canonical_pred"]

        old_src_m = "(os:Topic {name: $os_id})" if old_src["kind"] == "Topic" else "(os:MicroBlock {id: $os_id})"
        old_tgt_m = "(ot:Topic {name: $ot_id})" if old_tgt["kind"] == "Topic" else "(ot:MicroBlock {id: $ot_id})"
        del_q = f"MATCH {old_src_m}-[r:{old_canon}]->{old_tgt_m} WITH r, coalesce(r.confidence, 1.0) AS conf DELETE r RETURN conf"
        del_res = await session.run(del_q, {"os_id": old_src["cy_id"], "ot_id": old_tgt["cy_id"]})
        del_rec = await del_res.single()
        if not del_rec:
            raise ValueError("Existing relationship not found.")
        conf = float(del_rec["conf"] or 1.0)

        new_src_m = "(s:Topic {name: $src_id})" if new_src["kind"] == "Topic" else "(s:MicroBlock {id: $src_id})"
        new_tgt_m = "(t:Topic {name: $tgt_id})" if new_tgt["kind"] == "Topic" else "(t:MicroBlock {id: $tgt_id})"
        set_q = f"""
        MATCH {new_src_m}
        MATCH {new_tgt_m}
        MERGE (s)-[r:{new_canon}]->(t)
        SET r.confidence = $confidence,
            r.verbalLabel = $verbal_label,
            r.rationale = $rationale,
            r.certainty = "verified",
            r.manual = true
        RETURN type(r) AS predicate
        """
        await session.run(
            set_q,
            {
                "src_id": new_src["cy_id"],
                "tgt_id": new_tgt["cy_id"],
                "confidence": conf,
                "verbal_label": prep["verbal_label"],
                "rationale": prep["rationale"],
            },
        )
        return _format_edge_payload(
            new_src, new_tgt, new_canon, prep["verbal_label"], prep["rationale"], conf, prep["was_flipped"]
        )


async def delete_manual_edge(source_ref: str, predicate: str, target_ref: str) -> bool:
    """Deletes a specific relational edge between two Topics or MicroBlocks."""
    norm = normalize_edge_semantics(predicate, flip_on_passive=False)
    canonical_pred = norm["predicate"]
    if canonical_pred not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {predicate}")
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        src = await _resolve_graph_entity(session, source_ref)
        tgt = await _resolve_graph_entity(session, target_ref)
        if not src or not tgt:
            return False
        src_match = "(s:Topic {name: $src_id})" if src["kind"] == "Topic" else "(s:MicroBlock {id: $src_id})"
        tgt_match = "(t:Topic {name: $tgt_id})" if tgt["kind"] == "Topic" else "(t:MicroBlock {id: $tgt_id})"
        cypher = f"MATCH {src_match}-[r:{canonical_pred}]->{tgt_match} DELETE r"
        res = await session.run(cypher, {"src_id": src["cy_id"], "tgt_id": tgt["cy_id"]})
        summary = await res.consume()
        return summary.counters.relationships_deleted > 0


def _parse_connect_command(text: str):
    """
    Parses connection commands such as:
    - Backpropagation -> ENABLES -> Gradient Descent
    - /link Topic A -[RELATES_TO]-> Topic B
    - SGD -> is enabled by -> Scalar Gradient
    - BatchNorm -> stabilizes training of -> Gradient Flow
    """
    cleaned = re.sub(r"^/(link|connect)\s+|^connect\s+", "", text.strip(), flags=re.IGNORECASE)
    arrow_bracket = re.match(r"^(.*?)\s*-\[\s*([^\]]+)\s*\]->\s*(.+)$", cleaned)
    if arrow_bracket:
        raw_p = arrow_bracket.group(2).strip()
        p_out = raw_p.upper() if "_" in raw_p or raw_p.upper() in ALLOWED_PREDICATES else raw_p
        return arrow_bracket.group(1).strip(), p_out, arrow_bracket.group(3).strip()

    parts = [p.strip() for p in cleaned.split("->")]
    if len(parts) == 3 and all(parts):
        raw_p = parts[1]
        p_out = raw_p.upper() if "_" in raw_p or raw_p.upper() in ALLOWED_PREDICATES else raw_p
        return parts[0], p_out, parts[2]
    return None


def _parse_node_command(text: str):
    """
    Parses node creation commands such as:
    - /node Neural Networks | Example | CNN Classifier | Applies convolutions to image grids
    """
    cleaned = re.sub(r"^/(node|add)\s+|^node:\s*", "", text.strip(), flags=re.IGNORECASE)
    parts = [p.strip() for p in cleaned.split("|")]
    if len(parts) == 4 and all(parts):
        return parts[0], parts[1], parts[2], parts[3]
    return None


async def execute_graph_command(command_text: str) -> Dict[str, Any]:
    """
    Parses and executes a typed graph creation or linking command.
    Supports:
    - '<Source> -> <PREDICATE> -> <Target>' or '<Source> -[<PREDICATE>]-> <Target>'
    - '/node <Topic> | <Type> | <Title> | <Content>'
    """
    cmd = (command_text or "").strip()
    if not cmd:
        raise ValueError("Command cannot be empty.")

    if re.match(r"^/(node|add)\b|^node:", cmd, re.IGNORECASE):
        parsed_node = _parse_node_command(cmd)
        if not parsed_node:
            raise ValueError(
                "Invalid node syntax. Use: /node <Topic> | <Definition|Feature|Pro|Con|Example> | <Title> | <Content>"
            )
        topic_name, raw_type, title, content = parsed_node
        valid_types = {"definition": "Definition", "feature": "Feature", "pro": "Pro", "con": "Con", "example": "Example"}
        norm_type = valid_types.get(raw_type.lower())
        if not norm_type:
            raise ValueError("Type must be one of: Definition, Feature, Pro, Con, Example.")
        created = await create_manual_node(topic_name, norm_type, title, content)
        return {
            "status": "success",
            "action": "create_node",
            "message": f"Created {norm_type} '{title}' under '{topic_name}'.",
            "node": created,
        }

    parsed_edge = _parse_connect_command(cmd)
    if parsed_edge:
        src_ref, pred, tgt_ref = parsed_edge
        created_edge = await create_manual_edge(src_ref, tgt_ref, pred, flip_on_passive=True)
        ed = created_edge["data"]
        flip_note = " (normalized passive direction)" if ed.get("wasFlipped") else ""
        return {
            "status": "success",
            "action": "create_edge",
            "message": (
                f"Connected '{ed.get('sourceLabel', ed['source'])}' "
                f"-[{ed['label']} · \"{ed.get('verbalLabel', ed['label'].lower())}\"]-> "
                f"'{ed.get('targetLabel', ed['target'])}'{flip_note}."
            ),
            "edge": created_edge,
        }

    raise ValueError(
        "Unrecognized command. Examples: 'Concept A -> ENABLES -> Concept B' or '/node Topic | Example | Title | Content'"
    )


# --- SPACED REPETITION & KNOWLEDGE EXPORT ---

async def record_node_review(node_id: str, recalled: bool) -> Optional[Dict[str, Any]]:
    """
    Updates SM-2 spaced repetition scheduling properties on a MicroBlock node.
    Missed concepts reset intervalDays to 0 (immediately due); recalled concepts
    progress 1d -> 3d -> round(interval * easeFactor).
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    async with driver.session() as session:
        res = await session.run(
            "MATCH (b:MicroBlock {id: $id}) RETURN b.reviewCount AS rc, b.intervalDays AS iv, b.easeFactor AS ef",
            {"id": node_id},
        )
        rec = await res.single()
        if not rec:
            return None

        prev_count = rec["rc"] or 0
        prev_interval = rec["iv"] or 0
        prev_ease = float(rec["ef"] or 2.5)

        if recalled:
            new_count = prev_count + 1
            if new_count == 1:
                new_interval = 1
            elif new_count == 2:
                new_interval = 3
            else:
                new_interval = max(1, round(max(1, prev_interval) * prev_ease))
            new_ease = round(min(3.0, prev_ease + 0.05), 2)
        else:
            new_count = 0
            new_interval = 0
            new_ease = round(max(1.3, prev_ease - 0.2), 2)

        now = datetime.utcnow()
        last_reviewed = now.isoformat()
        next_review = (now + timedelta(days=new_interval)).isoformat()

        upd = """
        MATCH (b:MicroBlock {id: $id})
        SET b.reviewCount = $rc, b.intervalDays = $iv, b.easeFactor = $ef,
            b.lastReviewedAt = $last, b.nextReviewAt = $next
        RETURN b.id AS id
        """
        await session.run(
            upd,
            {
                "id": node_id,
                "rc": new_count,
                "iv": new_interval,
                "ef": new_ease,
                "last": last_reviewed,
                "next": next_review,
            },
        )
        return {
            "id": node_id,
            "reviewCount": new_count,
            "intervalDays": new_interval,
            "easeFactor": new_ease,
            "lastReviewedAt": last_reviewed,
            "nextReviewAt": next_review,
        }


async def export_knowledge_base(fmt: str = "json") -> Dict[str, Any]:
    """
    Exports all Topics/Notes, MicroBlocks (with citations & review metadata), and
    relational edges as either structured JSON or a Markdown study guide.
    """
    notes = await get_all_notes(skip=0, limit=500)
    graph = await get_full_graph(skip=0, limit=500)
    exported_at = datetime.utcnow().isoformat()

    if (fmt or "json").lower() == "markdown":
        lines = [
            "# KGMS Knowledge Graph Study Guide",
            f"_Exported: {exported_at}_",
            "",
        ]
        nodes = graph.get("nodes", [])
        edges = graph.get("edges", [])
        blocks_by_topic: Dict[str, List[Dict[str, Any]]] = {}
        node_label_map: Dict[str, str] = {}

        for n in nodes:
            d = n["data"]
            node_label_map[d["id"]] = d.get("label") or d["id"]
            if d.get("type") != "Topic":
                parent = d.get("parent") or "General"
                blocks_by_topic.setdefault(parent, []).append(d)

        note_map = {n["name"]: n for n in notes}
        all_topics = list(dict.fromkeys([n["name"] for n in notes] + list(blocks_by_topic.keys())))

        for topic_name in all_topics:
            lines.append(f"## {topic_name}")
            note_obj = note_map.get(topic_name)
            if note_obj and note_obj.get("rawContent"):
                plain = to_plain_text(note_obj["rawContent"])
                if plain:
                    lines.append("")
                    lines.append(plain)
            t_blocks = blocks_by_topic.get(topic_name, [])
            if t_blocks:
                lines.append("")
                lines.append("### Concept MicroBlocks")
                for b in t_blocks:
                    lines.append(f"- **[{b.get('type', 'Concept')}] {b.get('label', b['id'])}**: {b.get('content', '')}")
                    for cit in b.get("citations") or []:
                        lines.append(f"  - Source ({cit.get('trustTier', 'REF')}): [{cit.get('title')}]({cit.get('url')})")
            lines.append("")

        if edges:
            lines.append("## Concept & Topic Relationships")
            for e in edges:
                ed = e["data"]
                s_lbl = node_label_map.get(ed["source"], ed["source"])
                t_lbl = node_label_map.get(ed["target"], ed["target"])
                v_lbl = ed.get("verbalLabel") or get_default_verbal_label(ed["label"])
                rat = f" — _{ed['rationale']}_" if ed.get("rationale") else ""
                lines.append(f"- **{s_lbl}** *{v_lbl}* (`{ed['label']}`) **{t_lbl}**{rat}")
            lines.append("")

        return {"format": "markdown", "content": "\n".join(lines)}

    return {
        "format": "json",
        "exportedAt": exported_at,
        "notes": notes,
        "graph": graph,
    }
