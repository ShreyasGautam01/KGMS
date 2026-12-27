import json
import logging
import re
import uuid
from datetime import datetime, timedelta
from typing import Any, Dict, List, Optional

import neo4j
from neo4j.exceptions import ConstraintError, Neo4jError
from neo4j.graph import Node, Path, Relationship

from app.config import settings
from app.database.neo4j_driver import ConflictError, db_manager, db_session
from app.services.embedding_service import get_embedding
from app.services.predicate_registry import (
    ALLOWED_PREDICATES,
    get_default_verbal_label,
    normalize_edge_semantics,
)
from app.utils.file_validation import extract_upload_filenames, safe_delete_upload
from app.utils.text_utils import to_plain_text

logger = logging.getLogger("kgms.graph_service")

FORBIDDEN_CYPHER_CLAUSE_RE = re.compile(
    r"\b(CREATE|MERGE|SET|DELETE|DETACH|REMOVE|DROP|FOREACH|LOAD\s+CSV|ALTER|START|STOP|DEALLOCATE|GRANT|REVOKE|DENY|CALL\s+(?:dbms|apoc\.(?:export|import|periodic|trigger|cypher)))\b",
    re.IGNORECASE,
)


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


def _format_micro_payload(m: Dict[str, Any], parent: Optional[str] = None, full_meta: bool = False) -> Dict[str, Any]:
    data: Dict[str, Any] = {
        "id": m["id"],
        "label": m.get("title") or m["id"],
        "content": m.get("content", ""),
        "type": m.get("type", "Definition"),
    }
    if parent is not None:
        data["parent"] = parent
    if "citations" in m or full_meta:
        data["citations"] = _parse_citations(m.get("citations"))
    if full_meta:
        data.update(
            {
                "heading": m.get("heading") or "",
                "reviewCount": m.get("reviewCount") or 0,
                "intervalDays": m.get("intervalDays") or 0,
                "easeFactor": m.get("easeFactor") or 2.5,
                "lastReviewedAt": m.get("lastReviewedAt"),
                "nextReviewAt": m.get("nextReviewAt"),
            }
        )
    return {"data": data}


def _format_edge_payload(
    src_id: str,
    tgt_id: str,
    predicate: str,
    verbal_label: Optional[str] = None,
    rationale: Optional[str] = None,
    confidence: Any = 1.0,
    manual: bool = False,
    certainty: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    data: Dict[str, Any] = {
        "id": f"{src_id}-{predicate}-{tgt_id}",
        "source": src_id,
        "target": tgt_id,
        "label": predicate,
        "predicate": predicate,
        "verbalLabel": verbal_label or get_default_verbal_label(predicate),
        "rationale": rationale or "",
        "certainty": certainty or ("verified" if manual else "inferred"),
        "confidence": float(confidence or 1.0),
        "manual": bool(manual),
    }
    if extra:
        data.update(extra)
    return {"data": data}


def _entity_match(var: str, param: str, kind: str) -> str:
    return f"({var}:Topic {{name: ${param}}})" if kind == "Topic" else f"({var}:MicroBlock {{id: ${param}}})"


async def _lookup_ref_nodes(session, ids: List[str]) -> Dict[str, Dict[str, Any]]:
    if not ids:
        return {}
    lookup: Dict[str, Dict[str, Any]] = {}
    res = await session.run(
        "MATCH (b:MicroBlock) WHERE b.id IN $ids OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b) "
        "RETURN b.id AS id, b.title AS title, b.content AS content, t.name AS topicName",
        {"ids": ids},
    )
    async for r in res:
        lookup[r["id"]] = {
            "id": r["id"],
            "title": r["title"] or r["id"],
            "content": r["content"] or "",
            "topicName": r["topicName"] or "General",
        }

    names = [nid[6:] if nid.startswith("topic:") else nid for nid in ids]
    t_res = await session.run("MATCH (t:Topic) WHERE t.name IN $names RETURN t.name AS name", {"names": names})
    async for tr in t_res:
        tname = tr["name"]
        entry = {"id": tname, "title": tname, "content": f"Topic: {tname}", "topicName": tname}
        if tname in ids:
            lookup[tname] = entry
        if f"topic:{tname}" in ids:
            lookup[f"topic:{tname}"] = {**entry, "id": f"topic:{tname}"}
    return lookup


# --- NOTE / TOPIC CRUD ---

async def _resolve_unique_topic_title(session, desired_title: str) -> str:
    base = (desired_title or "Untitled Note").strip() or "Untitled Note"
    res = await session.run(
        "MATCH (t:Topic) WHERE t.name = $base OR t.name STARTS WITH $prefix RETURN t.name AS name",
        {"base": base, "prefix": f"{base} ("},
    )
    existing = {r["name"] async for r in res}
    if base not in existing:
        return base
    idx = 2
    while f"{base} ({idx})" in existing:
        idx += 1
    return f"{base} ({idx})"


async def create_note(title: str, content: str, images: List[str] = None) -> Dict[str, Any]:
    now = datetime.utcnow().isoformat()
    q = (
        "CREATE (t:Topic {id: $id, name: $title, rawContent: $content, createdAt: $now, updatedAt: $now, images: $images}) "
        "RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } AS topic"
    )
    async with db_session() as s:
        unique_title = await _resolve_unique_topic_title(s, title)
        res = await s.run(q, {"id": str(uuid.uuid4()), "title": unique_title, "content": content, "now": now, "images": images or []})
        rec = await res.single()
        return rec["topic"] if rec else {}


async def get_all_notes(skip: int = 0, limit: int = 50) -> List[Dict[str, Any]]:
    q = (
        "MATCH (t:Topic) OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
        "RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } AS topic, count(b) AS subNodeCount "
        "ORDER BY coalesce(topic.updatedAt, topic.createdAt) DESC SKIP $skip LIMIT $limit"
    )
    async with db_session() as s:
        res = await s.run(q, {"skip": skip, "limit": limit})
        return [{**r["topic"], "subNodeCount": r["subNodeCount"]} async for r in res]


async def get_note_by_id(note_id: str) -> Optional[Dict[str, Any]]:
    q = (
        "MATCH (t:Topic {id: $note_id}) OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
        "RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } AS topic, "
        "collect(b { .id, .type, .title, .content }) AS subNodes"
    )
    async with db_session() as s:
        rec = await (await s.run(q, {"note_id": note_id})).single()
        return {**rec["topic"], "subNodes": rec["subNodes"]} if rec else None


async def _cleanup_staging_for_deleted_entities(session, entity_ids: List[str]) -> int:
    clean_ids = [str(eid) for eid in entity_ids if eid]
    if not clean_ids:
        return 0
    res = await session.run(
        'MATCH (s:StagingItem {status: "PENDING"}) WHERE s.dataId IN $ids OR s.dataSourceId IN $ids OR s.dataTargetId IN $ids DETACH DELETE s',
        {"ids": clean_ids},
    )
    return (await res.consume()).counters.nodes_deleted


async def _prune_unreferenced_uploads(session, candidate_filenames: set[str]) -> int:
    if not candidate_filenames:
        return 0
    res = await session.run("MATCH (t:Topic) RETURN coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent")
    used = {fn async for rec in res for fn in extract_upload_filenames(rec["rawContent"], rec["images"])}
    return sum(1 for fn in candidate_filenames - used if safe_delete_upload(fn, settings.UPLOAD_DIR))


async def delete_note(note_id: str) -> bool:
    async with db_session() as s:
        pre = await (
            await s.run(
                "MATCH (t:Topic {id: $id}) OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
                "RETURN t.name AS topic_name, coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent, collect(b.id) AS block_ids",
                {"id": note_id},
            )
        ).single()
        if not pre:
            return False
        res = await s.run("MATCH (t:Topic {id: $id}) OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) DETACH DELETE t, b", {"id": note_id})
        deleted = (await res.consume()).counters.nodes_deleted > 0
        if deleted:
            await _cleanup_staging_for_deleted_entities(s, [pre["topic_name"]] + list(pre["block_ids"] or []))
            await _prune_unreferenced_uploads(s, extract_upload_filenames(pre["rawContent"], pre["images"]))
        return deleted


async def update_note(note_id: str, title: str, content: str, images: Optional[List[str]] = None) -> Optional[Dict[str, Any]]:
    now = datetime.utcnow().isoformat()
    img_set = ", t.images = $images" if images is not None else ""
    q = (
        f"MATCH (t:Topic {{id: $note_id}}) SET t.name = $title, t.rawContent = $content, t.updatedAt = $now{img_set} "
        "WITH t OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
        "RETURN t { .id, .name, .rawContent, .createdAt, .updatedAt, .images } AS topic, count(b) AS subNodeCount"
    )
    params: Dict[str, Any] = {"note_id": note_id, "title": title, "content": content, "now": now}
    if images is not None:
        params["images"] = images

    async with db_session() as s:
        try:
            old_rec = await (await s.run("MATCH (t:Topic {id: $id}) RETURN coalesce(t.images, []) AS images, coalesce(t.rawContent, '') AS rawContent", {"id": note_id})).single()
            old_uploads = extract_upload_filenames(old_rec["rawContent"], old_rec["images"]) if old_rec else set()
            rec = await (await s.run(q, params)).single()
            if not rec:
                return None
            topic = {**rec["topic"], "subNodeCount": rec["subNodeCount"] or 0}
            dropped = old_uploads - extract_upload_filenames(topic.get("rawContent"), topic.get("images"))
            if dropped:
                await _prune_unreferenced_uploads(s, dropped)
            return topic
        except ConstraintError:
            raise ConflictError(f"A note titled '{title}' already exists. Please choose a different title.")


# --- FULL GRAPH RETRIEVAL ---

async def get_full_graph(skip: int = 0, limit: int = 50) -> Dict[str, Any]:
    params = {"skip": skip, "limit": limit, "allowed_predicates": list(ALLOWED_PREDICATES)}
    async with db_session() as s:
        t_res = await s.run("MATCH (t:Topic) WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit RETURN t { .id, .name } AS t", params)
        nodes = [{"data": {"id": r["t"]["name"], "label": r["t"]["name"], "type": "Topic", "dbId": r["t"]["id"]}} async for r in t_res]

        m_res = await s.run(
            "MATCH (t:Topic) WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit "
            "MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
            "RETURN b { .id, .type, .title, .content, .citations, .heading, .reviewCount, .intervalDays, .easeFactor, .lastReviewedAt, .nextReviewAt } AS micro, t.name AS parent",
            params,
        )
        nodes += [_format_micro_payload(r["micro"], parent=r["parent"], full_meta=True) async for r in m_res]

        e_res = await s.run(
            "MATCH (t:Topic) WITH t ORDER BY t.createdAt DESC SKIP $skip LIMIT $limit "
            "OPTIONAL MATCH (t)-[:CONTAINS]->(m:MicroBlock) WITH collect(DISTINCT t) + collect(DISTINCT m) AS valid "
            "MATCH (src)-[r]->(tgt) WHERE src IN valid AND tgt IN valid AND type(r) IN $allowed_predicates "
            "RETURN coalesce(src.name, src.id) AS src, coalesce(tgt.name, tgt.id) AS tgt, "
            "type(r) AS pred, r.confidence AS conf, r.verbalLabel AS verbalLabel, r.rationale AS rationale, "
            "r.certainty AS certainty, coalesce(r.manual, false) AS manual",
            params,
        )
        edges = [
            _format_edge_payload(
                r["src"], r["tgt"], r["pred"],
                verbal_label=r.get("verbalLabel"), rationale=r.get("rationale"),
                confidence=r["conf"], manual=bool(r["manual"]), certainty=r.get("certainty"),
            )
            async for r in e_res
        ]
        return {"nodes": nodes, "edges": edges}


# --- STAGING INBOX SERVICES ---

async def add_to_staging(items: List[Dict[str, Any]], source: str = "extraction", allow_update: bool = False) -> int:
    nodes_batch, edges_batch = [], []
    now = datetime.utcnow().isoformat()
    for item in items:
        data = dict(item["data"])
        sid = str(uuid.uuid4())
        if item["type"] == "node":
            nodes_batch.append({"id": sid, "data_id": data.get("id", ""), "data_str": json.dumps(data), "source": source, "createdAt": now, "allow_update": bool(item.get("allow_update", allow_update))})
        else:
            norm = normalize_edge_semantics(data.get("predicate", ""), data.get("source_id", ""), data.get("target_id", ""), data.get("verbalLabel"), flip_on_passive=False)
            data.update({"predicate": norm["predicate"], "source_id": norm["source_id"], "target_id": norm["target_id"], "verbalLabel": norm["verbalLabel"]})
            if norm["normalizedFrom"]:
                data["normalizedFrom"] = norm["normalizedFrom"]
            if norm["needsDirectionReview"]:
                data["needsDirectionReview"] = True
            edges_batch.append({"id": sid, "src_id": data["source_id"], "tgt_id": data["target_id"], "pred": data["predicate"], "data_str": json.dumps(data), "source": source, "createdAt": now})

    added = 0
    async with db_session() as s:
        if nodes_batch:
            rec = await (
                await s.run(
                    """
                    UNWIND $batch AS item
                    MERGE (st:StagingItem {type: "node", dataId: item.data_id})
                    ON CREATE SET st.id = item.id, st.data = item.data_str, st.status = "PENDING", st.source = item.source, st.createdAt = item.createdAt
                    WITH st, item, (st.id = item.id) AS created,
                         (st.id <> item.id AND item.allow_update = true AND st.status IN ["APPROVED", "PENDING", "DISMISSED"]) AS requeue
                    FOREACH (_ IN CASE WHEN requeue THEN [1] ELSE [] END |
                        SET st.data = item.data_str, st.status = "PENDING", st.source = item.source, st.createdAt = item.createdAt
                    )
                    RETURN sum(CASE WHEN created OR requeue THEN 1 ELSE 0 END) AS added
                    """,
                    {"batch": nodes_batch},
                )
            ).single()
            added += int(rec["added"] or 0) if rec else 0

        if edges_batch:
            rec = await (
                await s.run(
                    """
                    UNWIND $batch AS item
                    OPTIONAL MATCH (sL:MicroBlock {id: item.src_id})
                    OPTIONAL MATCH (sT:Topic) WHERE sT.name = item.src_id OR ('topic:' + sT.name) = item.src_id
                    OPTIONAL MATCH (sP:StagingItem {type: "node", dataId: item.src_id, status: "PENDING"})
                    OPTIONAL MATCH (tL:MicroBlock {id: item.tgt_id})
                    OPTIONAL MATCH (tT:Topic) WHERE tT.name = item.tgt_id OR ('topic:' + tT.name) = item.tgt_id
                    OPTIONAL MATCH (tP:StagingItem {type: "node", dataId: item.tgt_id, status: "PENDING"})
                    WITH item WHERE (sL IS NOT NULL OR sT IS NOT NULL OR sP IS NOT NULL) AND (tL IS NOT NULL OR tT IS NOT NULL OR tP IS NOT NULL)
                    OPTIONAL MATCH (:MicroBlock {id: item.src_id})-[ex]->(:MicroBlock {id: item.tgt_id}) WHERE type(ex) = item.pred
                    WITH item, count(ex) AS liveCount WHERE liveCount = 0
                    MERGE (st:StagingItem {type: "edge", dataSourceId: item.src_id, dataTargetId: item.tgt_id, dataPredicate: item.pred})
                    ON CREATE SET st.id = item.id, st.data = item.data_str, st.status = "PENDING", st.source = item.source, st.createdAt = item.createdAt
                    RETURN sum(CASE WHEN st.id = item.id THEN 1 ELSE 0 END) AS added
                    """,
                    {"batch": edges_batch},
                )
            ).single()
            added += int(rec["added"] or 0) if rec else 0
    return added


def compute_staging_dependencies_and_order(
    items: List[Dict[str, Any]],
    live_node_lookup: Dict[str, Dict[str, Any]],
    pending_node_lookup: Dict[str, Dict[str, Any]],
    dismissed_node_lookup: Optional[Dict[str, Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    dismissed = dismissed_node_lookup or {}
    unlocks: Dict[str, List[str]] = {}

    for item in items:
        if item.get("type") != "edge":
            continue
        data = item.get("data") or {}
        pending_deps, missing_deps = [], []
        for role, eid in (("source", data.get("source_id") or ""), ("target", data.get("target_id") or "")):
            if not eid or eid in live_node_lookup:
                continue
            if eid in pending_node_lookup:
                p = pending_node_lookup[eid]
                pending_deps.append({"id": eid, "role": role, "title": p.get("title") or eid, "topicName": p.get("topicName") or "General", "stagingId": p.get("stagingId")})
                unlocks.setdefault(eid, []).append(item["id"])
            else:
                d = dismissed.get(eid)
                missing_deps.append({"id": eid, "role": role, "title": (d.get("title") if d else None) or eid, "topicName": (d.get("topicName") if d else None) or "General", "wasDismissed": bool(d), "dismissedStagingId": d.get("stagingId") if d else None})

        readiness, prio = ("blocked_missing", 3) if missing_deps else (("waiting_for_nodes", 2) if pending_deps else ("ready", 1))
        item["dependencyStatus"] = {"readiness": readiness, "priority": prio, "missingPendingNodes": pending_deps, "missingNodes": missing_deps}

    for item in items:
        if item.get("type") == "node":
            unlocked = unlocks.get((item.get("data") or {}).get("id") or "", [])
            item["dependencyStatus"] = {"readiness": "ready", "priority": 0, "unlocksCount": len(unlocked), "unlocksEdgeIds": unlocked}

    return [pair[1] for pair in sorted(enumerate(items), key=lambda p: (
        p[1].get("dependencyStatus", {}).get("priority", 9),
        -(p[1].get("dependencyStatus", {}).get("unlocksCount", 0)) if p[1].get("type") == "node" else 0,
        str(p[1].get("createdAt") or ""),
        p[0],
    ))]


async def get_staging_items(status: str = "PENDING") -> List[Dict[str, Any]]:
    async with db_session() as s:
        res = await s.run(
            "MATCH (st:StagingItem) WHERE st.status = $status RETURN st { .id, .type, .status, .source, .createdAt } AS item, st.data AS data_str ORDER BY st.createdAt ASC",
            {"status": status},
        )
        items, edge_refs, pending_lookup, repairs = [], set(), {}, []
        async for r in res:
            item, data = r["item"], json.loads(r["data_str"])
            if item["type"] == "edge":
                raw_p = data.get("predicate", "")
                if raw_p not in ALLOWED_PREDICATES or not data.get("verbalLabel"):
                    norm = normalize_edge_semantics(raw_p, data.get("source_id", ""), data.get("target_id", ""), data.get("verbalLabel"), flip_on_passive=False)
                    data.update({"predicate": norm["predicate"], "verbalLabel": norm["verbalLabel"]})
                    if norm["normalizedFrom"]:
                        data["normalizedFrom"] = norm["normalizedFrom"]
                    if norm["needsDirectionReview"]:
                        data["needsDirectionReview"] = True
                    repairs.append({"id": item["id"], "pred": data["predicate"], "src_id": data.get("source_id", ""), "tgt_id": data.get("target_id", ""), "data_str": json.dumps(data)})
                for k in ("source_id", "target_id"):
                    if data.get(k):
                        edge_refs.add(data[k])
            elif item["type"] == "node" and data.get("id"):
                pending_lookup[data["id"]] = {"id": data["id"], "title": data.get("title") or data["id"], "content": data.get("content", ""), "topicName": data.get("parent_topic", "General"), "stagingId": item["id"]}
            item["data"] = data
            items.append(item)

        if repairs and status == "PENDING":
            await s.run("UNWIND $rep AS rep MATCH (st:StagingItem {id: rep.id}) SET st.data = rep.data_str, st.dataPredicate = rep.pred, st.dataSourceId = rep.src_id, st.dataTargetId = rep.tgt_id", {"rep": repairs})

        missing = [nid for nid in edge_refs if nid not in pending_lookup]
        live_lookup = await _lookup_ref_nodes(s, missing)
        truly_missing = [nid for nid in missing if nid not in live_lookup]
        dismissed_lookup: Dict[str, Dict[str, Any]] = {}
        if truly_missing:
            d_res = await s.run('MATCH (st:StagingItem {type: "node", status: "DISMISSED"}) WHERE st.dataId IN $ids RETURN st.id AS stagingId, st.dataId AS id, st.data AS data_str', {"ids": truly_missing})
            async for dr in d_res:
                dd = json.loads(dr["data_str"] or "{}") if dr["data_str"] else {}
                dismissed_lookup[dr["id"]] = {"id": dr["id"], "title": dd.get("title") or dr["id"], "content": dd.get("content", ""), "topicName": dd.get("parent_topic", "General"), "stagingId": dr["stagingId"]}

        combined = {**dismissed_lookup, **live_lookup, **pending_lookup}
        for item in items:
            if item["type"] == "edge":
                d = item["data"]
                if d.get("source_id") in combined and "source" not in d:
                    d["source"] = combined[d["source_id"]]
                if d.get("target_id") in combined and "target" not in d:
                    d["target"] = combined[d["target_id"]]

        return compute_staging_dependencies_and_order(items, live_lookup, pending_lookup, dismissed_lookup) if status == "PENDING" else items


async def approve_staging_item(item_id: str) -> bool:
    fetch_q = 'MATCH (s:StagingItem {id: $id, status: "PENDING"}) RETURN s.type AS type, s.data AS data_str'
    async with db_session() as s:
        pre = await (await s.run(fetch_q, {"id": item_id})).single()
        if not pre:
            return False
        pre_type, pre_data = pre["type"], json.loads(pre["data_str"])
        embedding = None
        if pre_type == "node":
            embedding = await get_embedding(pre_data["content"])
        elif pre_type == "edge":
            if normalize_edge_semantics(pre_data.get("predicate", ""), pre_data.get("source_id", ""), pre_data.get("target_id", ""), pre_data.get("verbalLabel"), False)["predicate"] not in ALLOWED_PREDICATES:
                raise ValueError(f"Invalid predicate: {pre_data.get('predicate')}")
        else:
            raise ValueError(f"Unsupported staging item type: {pre_type}")

        tx = await s.begin_transaction()
        async with tx:
            rec = await (await tx.run(fetch_q, {"id": item_id})).single()
            if not rec:
                return False
            data = json.loads(rec["data_str"])

            if rec["type"] == "node":
                await tx.run(
                    """
                    MERGE (t:Topic {name: $parent_topic})
                    ON CREATE SET t.id = $new_topic_id, t.createdAt = $now, t.updatedAt = $now, t.rawContent = "", t.images = []
                    MERGE (b:MicroBlock {id: $node_id})
                    ON CREATE SET b.type = $type, b.title = $title, b.content = $content, b.embedding = $embedding,
                                  b.citations = $citations, b.heading = $heading, b.reviewCount = 0, b.intervalDays = 0, b.easeFactor = 2.5
                    ON MATCH SET b.type = $type, b.title = $title, b.content = $content, b.embedding = $embedding,
                                 b.citations = $citations, b.heading = $heading
                    MERGE (t)-[:CONTAINS]->(b)
                    """,
                    {
                        "parent_topic": data.get("parent_topic") or "General",
                        "new_topic_id": str(uuid.uuid4()),
                        "node_id": data["id"],
                        "type": data["type"],
                        "title": data["title"],
                        "content": data["content"],
                        "embedding": embedding,
                        "citations": json.dumps(data.get("citations") or []),
                        "heading": data.get("heading") or "",
                        "now": datetime.utcnow().isoformat(),
                    },
                )
            else:
                norm = normalize_edge_semantics(data.get("predicate", ""), data["source_id"], data["target_id"], data.get("verbalLabel"), False)
                src_id, tgt_id, pred = norm["source_id"], norm["target_id"], norm["predicate"]
                if pred not in ALLOWED_PREDICATES:
                    raise ValueError(f"Invalid predicate: {pred}")
                src_t, tgt_t = isinstance(src_id, str) and src_id.startswith("topic:"), isinstance(tgt_id, str) and tgt_id.startswith("topic:")
                src_topic, tgt_topic = (src_id[6:] if src_t else ""), (tgt_id[6:] if tgt_t else "")

                upgrades = data.get("upgrades_edge")
                if upgrades and upgrades.get("predicate") == "RELATES_TO":
                    await tx.run("MATCH (:MicroBlock {id: $u_s})-[old:RELATES_TO]->(:MicroBlock {id: $u_t}) DELETE old",
                                 {"u_s": upgrades.get("source_id", src_id), "u_t": upgrades.get("target_id", tgt_id)})
                elif pred != "RELATES_TO" and not src_t and not tgt_t:
                    await tx.run("MATCH (:MicroBlock {id: $s})-[old:RELATES_TO]-(:MicroBlock {id: $t}) WHERE COALESCE(old.manual, false) = false DELETE old",
                                 {"s": src_id, "t": tgt_id})

                edge_rec = await (
                    await tx.run(
                        f"""
                        MATCH (s) WHERE ($src_t = true AND s:Topic AND s.name = $src_topic) OR ($src_t = false AND s:MicroBlock AND s.id = $src_id)
                        MATCH (t) WHERE ($tgt_t = true AND t:Topic AND t.name = $tgt_topic) OR ($tgt_t = false AND t:MicroBlock AND t.id = $tgt_id)
                        MERGE (s)-[r:{pred}]->(t)
                        SET r.confidence = $conf, r.verbalLabel = $vl, r.rationale = $rat, r.certainty = $cert
                        RETURN type(r) as rel_type
                        """,
                        {
                            "src_id": src_id, "tgt_id": tgt_id, "src_t": src_t, "tgt_t": tgt_t,
                            "src_topic": src_topic, "tgt_topic": tgt_topic, "conf": data.get("confidence") or 1.0,
                            "vl": norm["verbalLabel"], "rat": (data.get("rationale") or data.get("description") or "").strip(),
                            "cert": data.get("certainty") or "inferred",
                        },
                    )
                ).single()
                if not edge_rec:
                    drow = await (
                        await tx.run(
                            'OPTIONAL MATCH (sp:StagingItem {type: "node", dataId: $s, status: "PENDING"}) '
                            'OPTIONAL MATCH (tp:StagingItem {type: "node", dataId: $t, status: "PENDING"}) '
                            'OPTIONAL MATCH (sl:MicroBlock {id: $s}) OPTIONAL MATCH (tl:MicroBlock {id: $t}) '
                            "RETURN sp IS NOT NULL AS sp, tp IS NOT NULL AS tp, sl IS NOT NULL AS sl, tl IS NOT NULL AS tl",
                            {"s": src_id, "t": tgt_id},
                        )
                    ).single()
                    if drow:
                        pend = [eid for live, p, is_t, eid in ((drow["sl"], drow["sp"], src_t, src_id), (drow["tl"], drow["tp"], tgt_t, tgt_id)) if not live and not is_t and p]
                        miss = [eid for live, p, is_t, eid in ((drow["sl"], drow["sp"], src_t, src_id), (drow["tl"], drow["tp"], tgt_t, tgt_id)) if not live and not is_t and not p]
                        if miss:
                            raise ConflictError(f"Cannot approve edge because concept(s) {', '.join(miss)} were dismissed or removed from Staging.")
                        if pend:
                            raise ConflictError(f"Concept(s) {', '.join(pend)} are still pending in Staging — approve them first or use 'Approve Concept & Link'.")
                    raise ConflictError(f"Cannot approve edge '{src_id} -> {tgt_id}' before both connected concept nodes are approved into the graph.")

            await tx.run('MATCH (s:StagingItem {id: $id}) SET s.status = "APPROVED"', {"id": item_id})
            await tx.commit()
            return True


async def approve_staging_with_dependencies(item_id: str, include_dependencies: bool = False) -> Dict[str, Any]:
    if not include_dependencies:
        ok = await approve_staging_item(item_id)
        return {"ok": ok, "approved_ids": [item_id] if ok else []}

    async with db_session() as s:
        rec = await (await s.run('MATCH (st:StagingItem {id: $id, status: "PENDING"}) RETURN st.type AS type, st.data AS data_str', {"id": item_id})).single()
        if not rec:
            return {"ok": False, "approved_ids": []}
        if rec["type"] != "edge":
            ok = await approve_staging_item(item_id)
            return {"ok": ok, "approved_ids": [item_id] if ok else []}
        edata = json.loads(rec["data_str"] or "{}")
        endpoints = [e for e in (edata.get("source_id"), edata.get("target_id")) if e]
        dep_rows = [r.data() async for r in await s.run(
            'UNWIND $eps AS eid OPTIONAL MATCH (b:MicroBlock {id: eid}) OPTIONAL MATCH (t:Topic) WHERE t.name = eid OR ("topic:" + t.name) = eid '
            'OPTIONAL MATCH (p:StagingItem {type: "node", dataId: eid, status: "PENDING"}) '
            "RETURN eid AS eid, (b IS NOT NULL OR t IS NOT NULL) AS is_live, p.id AS pending_id",
            {"eps": endpoints},
        )]

    missing_dead = [r["eid"] for r in dep_rows if not r["is_live"] and not r["pending_id"]]
    if missing_dead:
        raise ConflictError(f"Cannot approve edge because prerequisite concept(s) {', '.join(missing_dead)} were previously dismissed or removed.")

    approved_ids, seen = [], set()
    for r in dep_rows:
        pid = r.get("pending_id")
        if not r["is_live"] and pid and pid not in seen:
            seen.add(pid)
            if await approve_staging_item(pid):
                approved_ids.append(pid)
    if await approve_staging_item(item_id):
        approved_ids.append(item_id)
    return {"ok": bool(approved_ids and item_id in approved_ids), "approved_ids": approved_ids}


async def dismiss_staging_item(item_id: str) -> bool:
    return bool((await dismiss_staging_item_with_cascade(item_id)).get("ok"))


async def dismiss_staging_item_with_cascade(item_id: str) -> Dict[str, Any]:
    async with db_session() as s:
        rec = await (await s.run('MATCH (st:StagingItem {id: $id, status: "PENDING"}) SET st.status = "DISMISSED" RETURN st.id AS id, st.type AS type, st.dataId AS dataId', {"id": item_id})).single()
        if not rec:
            return {"ok": False, "dismissed_ids": []}
        dismissed_ids = [rec["id"]]
        if rec["type"] == "node" and rec["dataId"]:
            c_rec = await (await s.run(
                'OPTIONAL MATCH (live:MicroBlock {id: $nid}) WITH live WHERE live IS NULL '
                'MATCH (e:StagingItem {type: "edge", status: "PENDING"}) WHERE e.dataSourceId = $nid OR e.dataTargetId = $nid '
                'SET e.status = "DISMISSED" RETURN collect(e.id) AS cascaded',
                {"nid": rec["dataId"]},
            )).single()
            if c_rec and c_rec["cascaded"]:
                dismissed_ids.extend(cid for cid in c_rec["cascaded"] if cid)
        return {"ok": True, "dismissed_ids": dismissed_ids}


async def restore_dismissed_staging_node(node_id: str) -> Optional[str]:
    async with db_session() as s:
        rec = await (await s.run(
            'MATCH (st:StagingItem {type: "node", dataId: $nid, status: "DISMISSED"}) SET st.status = "PENDING", st.createdAt = $now RETURN st.id AS id',
            {"nid": node_id, "now": datetime.utcnow().isoformat()},
        )).single()
        return rec["id"] if rec else None


async def dismiss_orphaned_staging_edges() -> List[str]:
    orphan_ids = [
        item["id"] for item in await get_staging_items("PENDING")
        if item.get("type") == "edge" and (item.get("dependencyStatus") or {}).get("readiness") == "blocked_missing"
    ]
    if not orphan_ids:
        return []
    async with db_session() as s:
        await s.run('MATCH (st:StagingItem {status: "PENDING"}) WHERE st.id IN $ids SET st.status = "DISMISSED"', {"ids": orphan_ids})
    return orphan_ids


async def update_staging_item(item_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    async with db_session() as s:
        rec = await (await s.run('MATCH (st:StagingItem {id: $id, status: "PENDING"}) RETURN st { .id, .type, .status, .source, .createdAt } AS item, st.data AS data_str', {"id": item_id})).single()
        if not rec:
            return None
        item, data = rec["item"], json.loads(rec["data_str"])
        if item["type"] != "edge":
            raise ValueError("Only edge staging items support predicate and direction refinement.")

        if updates.get("flip_direction"):
            data["source_id"], data["target_id"] = data.get("target_id", ""), data.get("source_id", "")
            old_src, old_tgt = data.pop("source", None), data.pop("target", None)
            if old_tgt is not None:
                data["source"] = old_tgt
            if old_src is not None:
                data["target"] = old_src
            data["needsDirectionReview"] = False

        next_pred = updates.get("predicate") or data.get("predicate", "RELATES_TO")
        exp_verbal = updates.get("verbalLabel")
        if exp_verbal is None and updates.get("predicate") and updates["predicate"] != data.get("predicate"):
            exp_verbal = ""
        norm = normalize_edge_semantics(next_pred, data.get("source_id", ""), data.get("target_id", ""), exp_verbal if exp_verbal is not None else data.get("verbalLabel"), False)
        data.update({"predicate": norm["predicate"], "verbalLabel": norm["verbalLabel"]})
        if updates.get("rationale") is not None:
            data["rationale"] = updates["rationale"].strip()
        if updates.get("predicate"):
            data["needsDirectionReview"] = False

        await s.run(
            'MATCH (st:StagingItem {id: $id, status: "PENDING"}) SET st.data = $d, st.dataSourceId = $src, st.dataTargetId = $tgt, st.dataPredicate = $pred',
            {"id": item_id, "d": json.dumps(data), "src": data.get("source_id", ""), "tgt": data.get("target_id", ""), "pred": data["predicate"]},
        )
        node_map = await _lookup_ref_nodes(s, [rid for rid in (data.get("source_id"), data.get("target_id")) if rid])
        for k, ek in (("source_id", "source"), ("target_id", "target")):
            if data.get(k) in node_map:
                data[ek] = node_map[data[k]]
        item["data"] = data
        return item


# --- SEARCH, CYPHER VALIDATION & STRUCTURAL QUERIES ---

async def semantic_search(query_text: str, top_k: int = 5) -> List[Dict[str, Any]]:
    cleaned = (query_text or "").strip()
    if not cleaned:
        return []
    query_emb = await get_embedding(cleaned, input_type="search_query")
    tokens = re.findall(r"[a-z0-9]{2,}", cleaned.lower())

    async with db_session() as s:
        by_id: Dict[str, Dict[str, Any]] = {}
        try:
            res = await s.run(
                "CALL db.index.vector.queryNodes('micro_embedding', $k, $emb) YIELD node, score MATCH (t:Topic)-[:CONTAINS]->(node) "
                "RETURN node { .id, .type, .title, .content } AS micro, t.name AS parentTopic, score",
                {"k": max(top_k * 2, 12), "emb": query_emb},
            )
            async for r in res:
                item = {**r["micro"], "parentTopic": r["parentTopic"], "_vec": float(r["score"] or 0.0)}
                by_id[item["id"]] = item
        except Exception as e:
            logger.error("Semantic vector query failed: %s", e)

        if tokens:
            lex_res = await s.run(
                "MATCH (t:Topic)-[:CONTAINS]->(n:MicroBlock) WHERE any(tok IN $tokens WHERE toLower(coalesce(n.title, '')) CONTAINS tok OR toLower(coalesce(n.content, '')) CONTAINS tok) "
                "RETURN n { .id, .type, .title, .content } AS micro, t.name AS parentTopic",
                {"tokens": tokens},
            )
            async for r in lex_res:
                mid = r["micro"]["id"]
                if mid not in by_id:
                    by_id[mid] = {**r["micro"], "parentTopic": r["parentTopic"], "_vec": 0.25}

        ranked = []
        for item in by_id.values():
            tl, cl = (item.get("title") or "").lower(), (item.get("content") or "").lower()
            th = sum(1 for tok in tokens if tok in tl)
            ch = sum(1 for tok in tokens if tok in cl)
            score = round(min(1.0, item.pop("_vec", 0.0) + min(0.35, th * 0.14 + ch * 0.05)), 4)
            if score < 0.20 and th == 0 and ch == 0:
                continue
            item["score"] = score
            ranked.append(item)
        return sorted(ranked, key=lambda x: x["score"], reverse=True)[:top_k]


async def get_edges_between_nodes(node_ids: List[str]) -> List[Dict[str, Any]]:
    clean_ids = [nid for nid in node_ids if nid]
    if len(clean_ids) < 2 or not db_manager.get_driver():
        return []
    async with db_session() as s:
        res = await s.run(
            "MATCH (src)-[r]->(tgt) WHERE type(r) IN $allowed "
            "AND ((src:MicroBlock AND src.id IN $ids) OR (src:Topic AND src.name IN $ids)) "
            "AND ((tgt:MicroBlock AND tgt.id IN $ids) OR (tgt:Topic AND tgt.name IN $ids)) "
            "RETURN r, coalesce(src.id, src.name) AS src, coalesce(tgt.id, tgt.name) AS tgt",
            {"ids": clean_ids, "allowed": list(ALLOWED_PREDICATES)},
        )
        return [
            _format_edge_payload(rec["src"], rec["tgt"], rec["r"].type, verbal_label=rec["r"].get("verbalLabel"), rationale=rec["r"].get("rationale"))
            async for rec in res
        ]


def parse_raw_elements(records) -> Dict[str, Any]:
    nodes, edges = {}, {}
    nid_of = lambda n: (n.get("name") or n.get("id")) if "Topic" in n.labels else (n.get("id") or n.get("name"))

    def add_node(n: Node):
        nid = nid_of(n)
        if nid:
            nodes[nid] = {"data": {"id": nid, "label": n.get("title") or n.get("name") or nid, "type": "Topic" if "Topic" in n.labels else n.get("type", "Unknown"), "content": n.get("content", "")}}

    def add_rel(r: Relationship):
        s_id, e_id, pred = nid_of(r.start_node), nid_of(r.end_node), r.type
        if s_id and e_id and pred != "CONTAINS":
            eid = f"{s_id}-{pred}-{e_id}"
            edges[eid] = _format_edge_payload(s_id, e_id, pred, verbal_label=r.get("verbalLabel"), rationale=r.get("rationale"), confidence=r.get("confidence"), manual=bool(r.get("manual")))

    for rec in records:
        for val in rec.values():
            items = list(val.nodes) + list(val.relationships) if isinstance(val, Path) else (val if isinstance(val, list) else [val])
            for x in items:
                if isinstance(x, Node):
                    add_node(x)
                elif isinstance(x, Relationship):
                    add_rel(x)
    return {"nodes": list(nodes.values()), "edges": list(edges.values())}


def validate_readonly_cypher(cypher_query: str) -> str:
    cleaned = (cypher_query or "").strip().rstrip(";").strip()
    if not cleaned:
        raise ValueError("Generated query was empty. Please rephrase your question.")
    unquoted = re.sub(r"'([^'\\]|\\.)*'|\"([^\"\\]|\\.)*\"|`([^`\\]|\\.)*`", " ", cleaned)
    if ";" in unquoted:
        raise ValueError("Multiple Cypher statements are not permitted.")
    if FORBIDDEN_CYPHER_CLAUSE_RE.search(unquoted):
        raise ValueError("Only read-only graph queries are allowed. Mutating statements were blocked.")
    if not re.match(r"^\s*(OPTIONAL\s+MATCH|MATCH|WITH|UNWIND)\b", unquoted, re.IGNORECASE) or not re.search(r"\bRETURN\b", unquoted, re.IGNORECASE):
        raise ValueError("Could not translate your request into a valid read-only Cypher query.")
    return cleaned if re.search(r"\bLIMIT\s+\d+\b", unquoted, re.IGNORECASE) else f"{cleaned}\nLIMIT 25"


async def execute_custom_query(cypher_query: str) -> Dict[str, Any]:
    safe_cypher = validate_readonly_cypher(cypher_query)
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    async with driver.session(default_access_mode=neo4j.READ_ACCESS) as s:
        try:
            return parse_raw_elements([r async for r in await s.run(safe_cypher)])
        except Neo4jError as e:
            logger.warning("Read-only Cypher error: %s", e)
            raise ValueError("The generated Cypher query had a syntax issue. Try rephrasing with concept or relationship names.")


async def expand_topic_blocks(topic_name: str) -> List[Dict[str, Any]]:
    async with db_session() as s:
        res = await s.run("MATCH (:Topic {name: $name})-[:CONTAINS]->(b:MicroBlock) RETURN b { .id, .type, .title, .content } AS micro", {"name": topic_name})
        return [r["micro"] async for r in res]


async def structural_query(src_type: str, predicate: str, tgt_type: str) -> Dict[str, Any]:
    src_f = "" if not src_type or src_type == "Any" else src_type
    tgt_f = "" if not tgt_type or tgt_type == "Any" else tgt_type
    pred_f = ""
    if predicate and predicate != "Any":
        up = re.sub(r"[^a-zA-Z0-9]+", "_", predicate.strip()).strip("_").upper()
        pred_f = up if up in ALLOWED_PREDICATES else normalize_edge_semantics(predicate.strip(), flip_on_passive=False)["predicate"]
    if pred_f and pred_f not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {pred_f}. Must be one of {ALLOWED_PREDICATES}")

    where = ["(s:MicroBlock OR s:Topic)", "(t:MicroBlock OR t:Topic)"]
    if not pred_f:
        where.append("type(r) IN $allowed")
    for fval, alias in ((src_f, "s"), (tgt_f, "t")):
        if fval:
            where.append(f"{alias}:Topic" if fval == "Topic" else f"{alias}.type = ${alias}_type")

    cypher = f"MATCH p=(s)-[r{f':{pred_f}' if pred_f else ''}]->(t) WHERE {' AND '.join(where)} RETURN p LIMIT 25"
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")
    async with driver.session(default_access_mode=neo4j.READ_ACCESS) as s:
        parsed = parse_raw_elements([r async for r in await s.run(cypher, {"s_type": src_f, "t_type": tgt_f, "allowed": list(ALLOWED_PREDICATES)})])
    return {**parsed, "highlightedPath": [n["data"]["id"] for n in parsed["nodes"]]}


# --- MANUAL GRAPH CRUD & COMMANDS ---

def _slugify_id(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", (text or "").lower()).strip("_") or f"concept_{uuid.uuid4().hex[:8]}"


async def _ensure_unique_block_id(session, base_id: str) -> str:
    res = await session.run("MATCH (b:MicroBlock) WHERE b.id = $base OR b.id STARTS WITH $prefix RETURN b.id AS id", {"base": base_id, "prefix": f"{base_id}_"})
    existing = {r["id"] async for r in res}
    if base_id not in existing:
        return base_id
    idx = 2
    while f"{base_id}_{idx}" in existing:
        idx += 1
    return f"{base_id}_{idx}"


async def create_manual_node(
    topic_name: str, node_type: str, title: str, content: str, node_id: Optional[str] = None, citations: Optional[List[Dict[str, Any]]] = None
) -> Dict[str, Any]:
    clean_topic = (topic_name or "General").strip() or "General"
    clean_title, clean_content = (title or "").strip(), (content or "").strip()
    if not clean_title or not clean_content:
        raise ValueError("Both title and content are required to create a concept node.")

    emb = await get_embedding(f"{clean_title}: {clean_content}")
    now = datetime.utcnow().isoformat()
    async with db_session() as s:
        final_id = node_id.strip() if node_id else await _ensure_unique_block_id(s, _slugify_id(clean_title))
        try:
            rec = await (
                await s.run(
                    """
                    MERGE (t:Topic {name: $topic_name})
                    ON CREATE SET t.id = $tid, t.createdAt = $now, t.updatedAt = $now, t.rawContent = "", t.images = []
                    CREATE (b:MicroBlock {
                        id: $id, type: $type, title: $title, content: $content, embedding: $emb,
                        citations: $cit, heading: "", reviewCount: 0, intervalDays: 0, easeFactor: 2.5, manual: true
                    })
                    MERGE (t)-[:CONTAINS]->(b)
                    RETURN b { .id, .type, .title, .content, .citations } AS micro, t.name AS parent
                    """,
                    {"topic_name": clean_topic, "tid": str(uuid.uuid4()), "now": now, "id": final_id, "type": node_type, "title": clean_title, "content": clean_content, "emb": emb, "cit": json.dumps(citations or [])},
                )
            ).single()
            return _format_micro_payload(rec["micro"], parent=rec["parent"])
        except ConstraintError:
            raise ValueError(f"A concept node with id '{final_id}' already exists.")


async def update_manual_node(node_id: str, title: Optional[str] = None, node_type: Optional[str] = None, content: Optional[str] = None) -> Optional[Dict[str, Any]]:
    async with db_session() as s:
        rec = await (await s.run("OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b:MicroBlock {id: $id}) RETURN b { .id, .type, .title, .content } AS micro, t.name AS parent", {"id": node_id})).single()
        if not rec or not rec["micro"]:
            return None
        cur = rec["micro"]
        nt = title.strip() if title is not None else cur.get("title", "")
        ny = node_type if node_type is not None else cur.get("type", "Definition")
        nc = content.strip() if content is not None else cur.get("content", "")
        upd = await (await s.run("MATCH (b:MicroBlock {id: $id}) SET b.title = $t, b.type = $ty, b.content = $c, b.embedding = $e RETURN b { .id, .type, .title, .content } AS micro",
                                 {"id": node_id, "t": nt, "ty": ny, "c": nc, "e": await get_embedding(f"{nt}: {nc}")})).single()
        return _format_micro_payload(upd["micro"], parent=rec["parent"])


async def delete_manual_node(node_id: str) -> bool:
    async with db_session() as s:
        deleted = (await (await s.run("MATCH (b:MicroBlock {id: $id}) DETACH DELETE b", {"id": node_id})).consume()).counters.nodes_deleted > 0
        if deleted:
            await _cleanup_staging_for_deleted_entities(s, [node_id])
        return deleted


async def _resolve_graph_entity(session, identifier: str) -> Optional[Dict[str, str]]:
    raw = (identifier or "").strip().strip('"').strip("'")
    if not raw:
        return None
    prefer_topic = raw.lower().startswith("topic:")
    if prefer_topic:
        raw = raw[6:].strip()
    else:
        rows = [r async for r in await session.run('MATCH (b:MicroBlock) WHERE b.id = $v OR toLower(coalesce(b.title, "")) = toLower($v) RETURN b.id AS id, coalesce(b.title, b.id) AS label LIMIT 2', {"v": raw})]
        if len(rows) == 1:
            return {"kind": "MicroBlock", "cy_id": rows[0]["id"], "label": rows[0]["label"]}
        if len(rows) > 1:
            raise ValueError(f"Multiple concepts match '{raw}'. Use the exact concept ID.")

    t_rec = await (await session.run("MATCH (t:Topic) WHERE t.id = $v OR toLower(t.name) = toLower($v) RETURN t.name AS name LIMIT 1", {"v": raw})).single()
    return {"kind": "Topic", "cy_id": t_rec["name"], "label": t_rec["name"]} if t_rec else None


async def _resolve_and_prepare_edge(
    session, source_ref: str, target_ref: str, predicate: str, verbal_label: Optional[str] = None,
    rationale: Optional[str] = None, flip_on_passive: bool = True, force_flip: bool = False,
) -> Dict[str, Any]:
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

    norm = normalize_edge_semantics(predicate, src["cy_id"], tgt["cy_id"], verbal_label, flip_on_passive)
    if norm["wasFlipped"]:
        src, tgt = tgt, src
    if norm["predicate"] not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {predicate}. Allowed: {sorted(ALLOWED_PREDICATES)}")

    if src["kind"] != tgt["kind"]:
        p_name = src["cy_id"] if src["kind"] == "Topic" else tgt["cy_id"]
        c_id = tgt["cy_id"] if tgt["kind"] == "MicroBlock" else src["cy_id"]
        own = await (await session.run("OPTIONAL MATCH (:Topic {name: $p})-[r:CONTAINS]->(:MicroBlock {id: $c}) RETURN r IS NOT NULL AS is_own", {"p": p_name, "c": c_id})).single()
        if own and own["is_own"]:
            raise ValueError(f"'{c_id}' is already inside topic '{p_name}'. Connect concepts across topics or connect two topics.")

    return {"src": src, "tgt": tgt, "canonical_pred": norm["predicate"], "verbal_label": norm["verbalLabel"], "rationale": (rationale or "").strip(), "was_flipped": bool(force_flip) ^ bool(norm["wasFlipped"])}


async def _merge_manual_edge(session, src: Dict[str, str], tgt: Dict[str, str], pred: str, vl: str, rat: str, conf: float) -> Optional[str]:
    cypher = (
        f"MATCH {_entity_match('s', 'src', src['kind'])} MATCH {_entity_match('t', 'tgt', tgt['kind'])} "
        f"MERGE (s)-[r:{pred}]->(t) SET r.confidence = $conf, r.verbalLabel = $vl, r.rationale = $rat, r.certainty = 'verified', r.manual = true RETURN type(r) AS predicate"
    )
    rec = await (await session.run(cypher, {"src": src["cy_id"], "tgt": tgt["cy_id"], "conf": float(conf), "vl": vl, "rat": rat})).single()
    return rec["predicate"] if rec else None


async def create_manual_edge(source_ref: str, target_ref: str, predicate: str, confidence: float = 1.0, verbal_label: Optional[str] = None, rationale: Optional[str] = None, flip_on_passive: bool = True) -> Dict[str, Any]:
    async with db_session() as s:
        p = await _resolve_and_prepare_edge(s, source_ref, target_ref, predicate, verbal_label, rationale, flip_on_passive)
        if not await _merge_manual_edge(s, p["src"], p["tgt"], p["canonical_pred"], p["verbal_label"], p["rationale"], confidence):
            raise ValueError("Failed to create connection between the specified nodes.")
        return _format_edge_payload(p["src"]["cy_id"], p["tgt"]["cy_id"], p["canonical_pred"], p["verbal_label"], p["rationale"], confidence, True, "verified",
                                    {"sourceLabel": p["src"]["label"], "targetLabel": p["tgt"]["label"], "wasFlipped": p["was_flipped"]})


async def update_manual_edge(source_ref: str, target_ref: str, old_predicate: str, new_predicate: str, verbal_label: Optional[str] = None, rationale: Optional[str] = None, flip_direction: bool = False) -> Dict[str, Any]:
    old_canon = normalize_edge_semantics(old_predicate, flip_on_passive=False)["predicate"]
    if old_canon not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid existing predicate: {old_predicate}")
    async with db_session() as s:
        old_src, old_tgt = await _resolve_graph_entity(s, source_ref), await _resolve_graph_entity(s, target_ref)
        if not old_src or not old_tgt:
            raise ValueError("Original source or target node was not found.")
        p = await _resolve_and_prepare_edge(s, source_ref, target_ref, new_predicate, verbal_label, rationale, not flip_direction, flip_direction)
        del_rec = await (await s.run(f"MATCH {_entity_match('os', 'os_id', old_src['kind'])}-[r:{old_canon}]->{_entity_match('ot', 'ot_id', old_tgt['kind'])} WITH r, coalesce(r.confidence, 1.0) AS conf DELETE r RETURN conf", {"os_id": old_src["cy_id"], "ot_id": old_tgt["cy_id"]})).single()
        if not del_rec:
            raise ValueError("Existing relationship not found.")
        conf = float(del_rec["conf"] or 1.0)
        await _merge_manual_edge(s, p["src"], p["tgt"], p["canonical_pred"], p["verbal_label"], p["rationale"], conf)
        return _format_edge_payload(p["src"]["cy_id"], p["tgt"]["cy_id"], p["canonical_pred"], p["verbal_label"], p["rationale"], conf, True, "verified",
                                    {"sourceLabel": p["src"]["label"], "targetLabel": p["tgt"]["label"], "wasFlipped": p["was_flipped"]})


async def delete_manual_edge(source_ref: str, predicate: str, target_ref: str) -> bool:
    canon = normalize_edge_semantics(predicate, flip_on_passive=False)["predicate"]
    if canon not in ALLOWED_PREDICATES:
        raise ValueError(f"Invalid predicate: {predicate}")
    async with db_session() as s:
        src, tgt = await _resolve_graph_entity(s, source_ref), await _resolve_graph_entity(s, target_ref)
        if not src or not tgt:
            return False
        res = await s.run(f"MATCH {_entity_match('s', 's', src['kind'])}-[r:{canon}]->{_entity_match('t', 't', tgt['kind'])} DELETE r", {"s": src["cy_id"], "t": tgt["cy_id"]})
        return (await res.consume()).counters.relationships_deleted > 0


def _parse_connect_command(text: str):
    cleaned = re.sub(r"^/(link|connect)\s+|^connect\s+", "", text.strip(), flags=re.IGNORECASE)
    m = re.match(r"^(.*?)\s*-\[\s*([^\]]+)\s*\]->\s*(.+)$", cleaned)
    parts = [m.group(1).strip(), m.group(2).strip(), m.group(3).strip()] if m else [p.strip() for p in cleaned.split("->")]
    if len(parts) == 3 and all(parts):
        p = parts[1].upper() if "_" in parts[1] or parts[1].upper() in ALLOWED_PREDICATES else parts[1]
        return parts[0], p, parts[2]
    return None


def _parse_node_command(text: str):
    parts = [p.strip() for p in re.sub(r"^/(node|add)\s+|^node:\s*", "", text.strip(), flags=re.IGNORECASE).split("|")]
    return tuple(parts) if len(parts) == 4 and all(parts) else None


async def execute_graph_command(command_text: str) -> Dict[str, Any]:
    cmd = (command_text or "").strip()
    if not cmd:
        raise ValueError("Command cannot be empty.")
    if re.match(r"^/(node|add)\b|^node:", cmd, re.IGNORECASE):
        parsed = _parse_node_command(cmd)
        if not parsed:
            raise ValueError("Invalid node syntax. Use: /node <Topic> | <Definition|Feature|Pro|Con|Example> | <Title> | <Content>")
        norm_type = {"definition": "Definition", "feature": "Feature", "pro": "Pro", "con": "Con", "example": "Example"}.get(parsed[1].lower())
        if not norm_type:
            raise ValueError("Type must be one of: Definition, Feature, Pro, Con, Example.")
        return {"status": "success", "action": "create_node", "message": f"Created {norm_type} '{parsed[2]}' under '{parsed[0]}'.", "node": await create_manual_node(parsed[0], norm_type, parsed[2], parsed[3])}

    parsed_edge = _parse_connect_command(cmd)
    if parsed_edge:
        edge = await create_manual_edge(parsed_edge[0], parsed_edge[2], parsed_edge[1], flip_on_passive=True)
        ed = edge["data"]
        flip = " (normalized passive direction)" if ed.get("wasFlipped") else ""
        return {"status": "success", "action": "create_edge", "message": f"Connected '{ed.get('sourceLabel', ed['source'])}' -[{ed['label']} · \"{ed.get('verbalLabel', ed['label'].lower())}\"]-> '{ed.get('targetLabel', ed['target'])}'{flip}.", "edge": edge}
    raise ValueError("Unrecognized command. Examples: 'Concept A -> ENABLES -> Concept B' or '/node Topic | Example | Title | Content'")


# --- SPACED REPETITION & EXPORT ---

async def record_node_review(node_id: str, recalled: bool) -> Optional[Dict[str, Any]]:
    async with db_session() as s:
        rec = await (await s.run("MATCH (b:MicroBlock {id: $id}) RETURN b.reviewCount AS rc, b.intervalDays AS iv, b.easeFactor AS ef", {"id": node_id})).single()
        if not rec:
            return None
        rc, iv, ef = rec["rc"] or 0, rec["iv"] or 0, float(rec["ef"] or 2.5)
        if recalled:
            new_c = rc + 1
            new_iv = 1 if new_c == 1 else (3 if new_c == 2 else max(1, round(max(1, iv) * ef)))
            new_ef = round(min(3.0, ef + 0.05), 2)
        else:
            new_c, new_iv, new_ef = 0, 0, round(max(1.3, ef - 0.2), 2)

        now = datetime.utcnow()
        last_iso, next_iso = now.isoformat(), (now + timedelta(days=new_iv)).isoformat()
        await s.run("MATCH (b:MicroBlock {id: $id}) SET b.reviewCount = $rc, b.intervalDays = $iv, b.easeFactor = $ef, b.lastReviewedAt = $last, b.nextReviewAt = $next",
                    {"id": node_id, "rc": new_c, "iv": new_iv, "ef": new_ef, "last": last_iso, "next": next_iso})
        return {"id": node_id, "reviewCount": new_c, "intervalDays": new_iv, "easeFactor": new_ef, "lastReviewedAt": last_iso, "nextReviewAt": next_iso}


async def export_knowledge_base(fmt: str = "json") -> Dict[str, Any]:
    notes, graph, now = await get_all_notes(0, 500), await get_full_graph(0, 500), datetime.utcnow().isoformat()
    if (fmt or "json").lower() != "markdown":
        return {"format": "json", "exportedAt": now, "notes": notes, "graph": graph}

    lines = ["# KGMS Knowledge Graph Study Guide", f"_Exported: {now}_", ""]
    blocks_by_topic, labels = {}, {}
    for n in graph.get("nodes", []):
        d = n["data"]
        labels[d["id"]] = d.get("label") or d["id"]
        if d.get("type") != "Topic":
            blocks_by_topic.setdefault(d.get("parent") or "General", []).append(d)

    note_map = {n["name"]: n for n in notes}
    for tname in dict.fromkeys([n["name"] for n in notes] + list(blocks_by_topic)):
        lines.append(f"## {tname}")
        plain = to_plain_text((note_map.get(tname) or {}).get("rawContent") or "")
        if plain:
            lines.extend(["", plain])
        if blocks_by_topic.get(tname):
            lines.extend(["", "### Concept MicroBlocks"])
            for b in blocks_by_topic[tname]:
                lines.append(f"- **[{b.get('type', 'Concept')}] {b.get('label', b['id'])}**: {b.get('content', '')}")
                for cit in b.get("citations") or []:
                    lines.append(f"  - Source ({cit.get('trustTier', 'REF')}): [{cit.get('title')}]({cit.get('url')})")
        lines.append("")

    if graph.get("edges"):
        lines.append("## Concept & Topic Relationships")
        for e in graph["edges"]:
            ed = e["data"]
            v = ed.get("verbalLabel") or get_default_verbal_label(ed["label"])
            rat = f" — _{ed['rationale']}_" if ed.get("rationale") else ""
            lines.append(f"- **{labels.get(ed['source'], ed['source'])}** *{v}* (`{ed['label']}`) **{labels.get(ed['target'], ed['target'])}**{rat}")
        lines.append("")
    return {"format": "markdown", "content": "\n".join(lines)}
