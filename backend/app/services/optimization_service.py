import json
import logging
from datetime import datetime
from typing import Any, Dict, List, Tuple
from app.database.neo4j_driver import db_manager, db_session
from app.services.graph_service import ALLOWED_PREDICATES, add_to_staging
from app.services.llm_router import run_llm_task
from app.services.predicate_registry import normalize_edge_semantics
from app.utils.text_utils import is_stub_or_directive, strip_llm_code_fences

logger = logging.getLogger("kgms.optimization")

_ALLOWED_LIST = sorted(ALLOWED_PREDICATES)
_VALID_NODE_TYPES = {"Definition", "Feature", "Pro", "Con", "Example"}

_deep_analysis_state: Dict[str, Any] = {
    "running": False,
    "status": "idle",
    "progress": 0,
    "added_count": 0,
    "message": "",
    "last_run": None,
}


def get_deep_analysis_status() -> Dict[str, Any]:
    return dict(_deep_analysis_state)


def _set_deep_state(**updates: Any) -> None:
    _deep_analysis_state.update(updates)


def _safe_confidence(val: Any, default: float = 0.8) -> float:
    try:
        return round(min(max(float(val), 0.0), 1.0), 3)
    except (TypeError, ValueError):
        return default


def _resolve_proposal_endpoint(raw_ref: Any, valid_ids: set[str], lookup: Dict[str, str]) -> str:
    cleaned = raw_ref.strip() if isinstance(raw_ref, str) else ""
    if not cleaned:
        return ""
    return cleaned if cleaned in valid_ids else lookup.get(cleaned.lower(), "")


async def _scan_duplicates(session) -> List[Dict[str, Any]]:
    res = await session.run(
        """
        MATCH (a:MicroBlock) WHERE a.embedding IS NOT NULL
        CALL db.index.vector.queryNodes('micro_embedding', 5, a.embedding) YIELD node AS b, score AS similarity
        WHERE a.id < b.id AND similarity > 0.92
        RETURN a { .id, .title, .type, .content } AS nodeA,
               b { .id, .title, .type, .content } AS nodeB, similarity
        """
    )
    proposals = []
    async for rec in res:
        a, b, sim = rec["nodeA"], rec["nodeB"], rec["similarity"]
        proposals.append({
            "type": "edge",
            "data": {
                "source_id": a["id"],
                "target_id": b["id"],
                "predicate": "RELATES_TO",
                "confidence": float(sim),
                "description": (
                    f"Potential duplicate detected (similarity {sim:.2f}). "
                    f"Consider merging '{a.get('title') or a['id']}' and '{b.get('title') or b['id']}'."
                ),
            },
        })
    return proposals


async def _scan_orphans(session) -> List[Dict[str, Any]]:
    res = await session.run(
        """
        MATCH (b:MicroBlock)
        WHERE NOT EXISTS { (b)-[r]-() WHERE type(r) IN $allowed }
        OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b)
        RETURN b { .id, .title, .type, .content, .embedding } AS orphan, t.name AS parentTopic
        """,
        {"allowed": _ALLOWED_LIST},
    )
    orphans = [r async for r in res]
    proposals = []
    for rec in orphans:
        o, parent = rec["orphan"], rec["parentTopic"] or "General"
        logger.info("Orphan node found: %s in Topic %s", o["id"], parent)
        if not o.get("embedding"):
            continue
        n_rec = await (
            await session.run(
                """
                CALL db.index.vector.queryNodes('micro_embedding', 3, $emb) YIELD node AS cand, score
                WHERE cand.id <> $orphan_id
                RETURN cand.id AS cand_id, cand.title AS cand_title, score
                ORDER BY score DESC LIMIT 1
                """,
                {"emb": o["embedding"], "orphan_id": o["id"]},
            )
        ).single()
        if n_rec:
            proposals.append({
                "type": "edge",
                "data": {
                    "source_id": o["id"],
                    "target_id": n_rec["cand_id"],
                    "predicate": "RELATES_TO",
                    "confidence": float(min(max(n_rec["score"], 0.5), 0.95)),
                    "description": (
                        f"Orphan concept '{o.get('title') or o['id']}' (in {parent}) "
                        f"can connect to '{n_rec['cand_title'] or n_rec['cand_id']}'."
                    ),
                },
            })
    return proposals


async def _scan_consistency(session) -> Dict[str, Any]:
    issues: List[str] = []
    invalid_titles: List[str] = []
    stub_titles: List[str] = []

    res = await session.run(
        "MATCH (b:MicroBlock) OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b) "
        "RETURN b.id AS id, b.title AS title, b.type AS type, b.content AS content"
    )
    async for rec in res:
        label = rec["title"] or rec["id"]
        content = (rec["content"] or "").strip()
        if not rec["type"] or rec["type"] not in _VALID_NODE_TYPES:
            invalid_titles.append(label)
        if not content or len(content) < 12 or is_stub_or_directive(content):
            stub_titles.append(label)

    if invalid_titles:
        issues.append(f"{len(invalid_titles)} malformed type block(s): {', '.join(invalid_titles[:3])}")
    if stub_titles:
        issues.append(f"{len(stub_titles)} stub/placeholder concept(s) needing elaboration: {', '.join(stub_titles[:3])}")

    t_res = await session.run(
        "MATCH (t:Topic) OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock) "
        "WITH t, collect(b.type) AS types, count(b) AS cnt "
        "WHERE cnt > 0 AND NOT 'Definition' IN types RETURN t.name AS name"
    )
    missing_defs = [r["name"] async for r in t_res if r.get("name")]
    if missing_defs:
        issues.append(f"{len(missing_defs)} topic(s) without a Definition: {', '.join(missing_defs[:3])}")

    proposals: List[Dict[str, Any]] = []
    r_res = await session.run(
        "MATCH (s:MicroBlock)-[r]->(t:MicroBlock) WHERE NOT type(r) IN $allowed "
        "RETURN s.id AS src, t.id AS tgt, type(r) AS pred LIMIT 10",
        {"allowed": _ALLOWED_LIST},
    )
    async for rec in r_res:
        norm = normalize_edge_semantics(rec["pred"], source_id=rec["src"], target_id=rec["tgt"], flip_on_passive=True)
        proposals.append({
            "type": "edge",
            "data": {
                "source_id": norm["source_id"],
                "target_id": norm["target_id"],
                "predicate": norm["predicate"],
                "verbalLabel": norm["verbalLabel"],
                "confidence": 0.9,
                "description": f"Upgrade legacy edge '{rec['pred']}' to canonical '{norm['predicate']} ({norm['verbalLabel']})'.",
            },
        })

    if issues:
        logger.warning("Consistency check flagged: %s", "; ".join(issues))
    return {"proposals": proposals, "issues": issues}


async def run_quick_fix(fix_type: str = "all") -> Dict[str, Any]:
    proposals: List[Dict[str, Any]] = []
    issues: List[str] = []
    mode = (fix_type or "all").lower()

    async with db_session() as session:
        if mode in ("duplicates", "all"):
            proposals.extend(await _scan_duplicates(session))
        if mode in ("orphans", "all"):
            proposals.extend(await _scan_orphans(session))
        if mode in ("consistency", "all"):
            cons = await _scan_consistency(session)
            proposals.extend(cons["proposals"])
            issues.extend(cons["issues"])

    added = await add_to_staging(proposals, source="quick_fix") if proposals else 0

    if mode == "consistency":
        if not issues and added == 0:
            msg = "Consistency check passed — all MicroBlocks, topics, and predicates look healthy."
        else:
            parts = ([f"Flagged {'; '.join(issues)}"] if issues else []) + (
                [f"added {added} canonical predicate upgrade suggestion(s) to Staging"] if added else []
            )
            msg = " · ".join(parts) + "."
    elif mode == "orphans":
        msg = "No disconnected orphan concepts needing suggestions." if added == 0 else f"Added {added} orphan connection suggestion(s) to Staging Inbox."
    elif mode == "duplicates":
        msg = "No near-duplicate concepts found." if added == 0 else f"Added {added} potential duplicate suggestion(s) to Staging Inbox."
    else:
        msg = f"Quick Fix scan finished. Added {added} item(s) to the staging inbox."
        if issues:
            msg += " Notes: " + "; ".join(issues)

    return {"added_count": added, "message": msg}


def _parse_and_filter_deep_proposals(
    response_text: str, nodes: List[Dict[str, Any]], edges: List[Dict[str, Any]]
) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    parsed = json.loads(strip_llm_code_fences(response_text))
    if isinstance(parsed, list):
        raw = parsed
    elif isinstance(parsed, dict):
        raw = parsed.get("proposals") or parsed.get("edges") or parsed.get("suggestions") or []
    else:
        raw = []

    valid_ids = {n["id"] for n in nodes if n.get("id")}
    id_lookup: Dict[str, str] = {}
    for n in nodes:
        nid = (n.get("id") or "").strip()
        if not nid:
            continue
        id_lookup[nid.lower()] = nid
        title = (n.get("title") or "").strip().lower()
        if title and title not in id_lookup:
            id_lookup[title] = nid

    existing_exact = {(e["source"], e["target"], e["predicate"]) for e in edges}
    strong_pairs = {(e["source"], e["target"]) for e in edges if e.get("predicate") and e["predicate"] != "RELATES_TO"}
    relates_pairs: Dict[Tuple[str, str], Dict[str, str]] = {}
    for e in edges:
        if e.get("predicate") == "RELATES_TO":
            meta = {"source_id": e["source"], "target_id": e["target"], "predicate": "RELATES_TO"}
            relates_pairs[(e["source"], e["target"])] = meta
            relates_pairs[(e["target"], e["source"])] = meta

    filtered: List[Dict[str, Any]] = []
    seen: set[Tuple[str, str, str]] = set()
    stats = {"invalid": 0, "existing": 0, "upgrades": 0}

    for p in raw:
        if not isinstance(p, dict):
            stats["invalid"] += 1
            continue
        if "data" in p and isinstance(p["data"], dict):
            if p.get("type") and p.get("type") != "edge":
                continue
            pd = dict(p["data"])
        elif "predicate" in p and ("source_id" in p or "source" in p):
            pd = dict(p)
        else:
            stats["invalid"] += 1
            continue

        raw_src = _resolve_proposal_endpoint(pd.get("source_id") or pd.get("source"), valid_ids, id_lookup)
        raw_tgt = _resolve_proposal_endpoint(pd.get("target_id") or pd.get("target"), valid_ids, id_lookup)
        if not raw_src or not raw_tgt or raw_src == raw_tgt:
            stats["invalid"] += 1
            continue

        norm = normalize_edge_semantics(
            raw_predicate=pd.get("predicate", ""),
            source_id=raw_src,
            target_id=raw_tgt,
            verbal_label=pd.get("verbalLabel"),
            flip_on_passive=True,
        )
        src_id, tgt_id, pred = norm["source_id"], norm["target_id"], norm["predicate"]
        if not src_id or not tgt_id or src_id == tgt_id or src_id not in valid_ids or tgt_id not in valid_ids or pred not in ALLOWED_PREDICATES:
            stats["invalid"] += 1
            continue

        key = (src_id, tgt_id, pred)
        if key in existing_exact or key in seen or (pred == "RELATES_TO" and ((src_id, tgt_id) in strong_pairs or (tgt_id, src_id) in strong_pairs)):
            stats["existing"] += 1
            continue

        seen.add(key)
        pd.update({
            "source_id": src_id,
            "target_id": tgt_id,
            "predicate": pred,
            "verbalLabel": norm["verbalLabel"],
            "confidence": _safe_confidence(pd.get("confidence"), default=0.8),
        })
        rationale = (pd.get("rationale") or pd.get("description") or "").strip()
        if rationale:
            pd["rationale"] = rationale
        if pred != "RELATES_TO" and (src_id, tgt_id) in relates_pairs:
            pd["upgrades_edge"] = relates_pairs[(src_id, tgt_id)]
            pd["description"] = f"Refines existing generic RELATES_TO connection into {pred} ({norm['verbalLabel']})."
            stats["upgrades"] += 1

        filtered.append({"type": "edge", "data": pd})

    return filtered, stats


async def run_deep_analysis() -> int:
    _set_deep_state(running=True, status="running", progress=15, added_count=0, message="Loading knowledge graph nodes and edges...")
    try:
        async with db_session() as session:
            n_res = await session.run(
                "MATCH (t:Topic)-[:CONTAINS]->(b:MicroBlock) "
                "RETURN b.id AS id, b.type AS type, b.title AS title, b.content AS content, t.name AS topic"
            )
            nodes = []
            async for r in n_res:
                c = (r["content"] or "").strip()
                nodes.append({
                    "id": r["id"],
                    "type": r["type"],
                    "title": r["title"],
                    "content": c[:220] + ("…" if len(c) > 220 else ""),
                    "topic": r["topic"],
                })
            e_res = await session.run(
                "MATCH (s:MicroBlock)-[r]->(t:MicroBlock) WHERE type(r) IN $allowed "
                "RETURN s.id AS source, t.id AS target, type(r) AS predicate",
                {"allowed": _ALLOWED_LIST},
            )
            edges = [{"source": r["source"], "target": r["target"], "predicate": r["predicate"]} async for r in e_res]

        if len(nodes) < 2:
            _set_deep_state(
                running=False, status="completed", progress=100, added_count=0,
                message="Add at least 2 concept nodes before running Deep Analysis.",
                last_run=datetime.utcnow().isoformat(),
            )
            return 0

        _set_deep_state(progress=45, message=f"Analyzing {len(nodes)} concepts across topics with AI...")
        prompt = (
            f"Graph Context:\n\nNodes:\n{json.dumps(nodes, indent=2)}\n\nEdges:\n{json.dumps(edges, indent=2)}\n\n"
            "Analyze this knowledge graph and identify 3-8 insightful new connections or RELATES_TO upgrades (avoid repeating existing edges).\n"
            "Use ONLY exact `id` values from Nodes for `source_id` and `target_id`. Prioritize cross-topic analogies and strong typed predicates.\n"
            "Allowed active-voice predicates (NEVER emit *_BY): ANALOGOUS_TO, CONTRADICTS, ENABLES, EXTENDS, PART_OF, EXEMPLIFIES, RELATES_TO.\n"
            'Respond ONLY with raw JSON: {"proposals": [{"type": "edge", "data": {"source_id": "...", "target_id": "...", "predicate": "ANALOGOUS_TO", "verbalLabel": "works like", "rationale": "...", "confidence": 0.85}}]}'
        )
        raw = await run_llm_task(
            task_name="deep_analysis",
            messages=[
                {"role": "system", "content": "You are a professional research scientist and knowledge engineer. You identify deep connections and structural analogies in knowledge graphs."},
                {"role": "user", "content": prompt},
            ],
            response_format={"type": "json_object"},
        )
        _set_deep_state(progress=80, message="Validating & saving suggestions to Staging Inbox...")
        filtered, stats = _parse_and_filter_deep_proposals(raw, nodes, edges)
        added = await add_to_staging(filtered, source="deep_optimization") if filtered else 0

        if added > 0:
            up = f" ({stats['upgrades']} RELATES_TO upgrade(s))" if stats["upgrades"] else ""
            msg = f"Deep analysis complete. Added {added} suggestion(s){up} to Staging Inbox."
        elif stats["existing"] > 0:
            msg = "Deep analysis complete — all proposed links already exist in your graph."
        else:
            msg = "Deep analysis complete — no new edges needed beyond existing connections."

        _set_deep_state(running=False, status="completed", progress=100, added_count=added, message=msg, last_run=datetime.utcnow().isoformat())
        return added
    except ConnectionError:
        _set_deep_state(running=False, status="failed", progress=0, message="Neo4j driver is not initialized")
        raise
    except Exception as e:
        logger.exception("Deep optimization analysis failed: %s", e)
        _set_deep_state(running=False, status="failed", progress=0, added_count=0, message=f"Deep analysis failed: {e}", last_run=datetime.utcnow().isoformat())
        return 0
