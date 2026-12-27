import logging
import json
from datetime import datetime
from typing import List, Dict, Any, Tuple
from app.database.neo4j_driver import db_manager
from app.services.llm_router import run_llm_task
from app.services.graph_service import add_to_staging, ALLOWED_PREDICATES
from app.services.predicate_registry import normalize_edge_semantics
from app.utils.text_utils import strip_llm_code_fences, is_stub_or_directive

logger = logging.getLogger("kgms.optimization")

# Shared status state for background deep analysis polling
_deep_analysis_state: Dict[str, Any] = {
    "running": False,
    "status": "idle",
    "progress": 0,
    "added_count": 0,
    "message": "",
    "last_run": None,
}


def get_deep_analysis_status() -> Dict[str, Any]:
    """Returns a snapshot of the latest deep-analysis execution state."""
    return dict(_deep_analysis_state)


async def _scan_duplicates(session) -> List[Dict[str, Any]]:
    """Finds semantically near-identical MicroBlocks using Neo4j vector index."""
    proposals = []
    dup_query = """
    MATCH (a:MicroBlock)
    WHERE a.embedding IS NOT NULL
    CALL db.index.vector.queryNodes('micro_embedding', 5, a.embedding) YIELD node AS b, score AS similarity
    WHERE a.id < b.id AND similarity > 0.92
    RETURN a { .id, .title, .type, .content } as nodeA,
           b { .id, .title, .type, .content } as nodeB, similarity
    """
    res = await session.run(dup_query)
    async for record in res:
        nA = record["nodeA"]
        nB = record["nodeB"]
        sim = record["similarity"]
        proposals.append({
            "type": "edge",
            "data": {
                "source_id": nA["id"],
                "target_id": nB["id"],
                "predicate": "RELATES_TO",
                "confidence": float(sim),
                "description": (
                    f"Potential duplicate detected (similarity {sim:.2f}). "
                    f"Consider merging '{nA.get('title') or nA['id']}' and '{nB.get('title') or nB['id']}'."
                ),
            },
        })
    return proposals


async def _scan_orphans(session) -> List[Dict[str, Any]]:
    """
    Finds MicroBlocks with no relational edges and proposes candidate connections
    to their closest semantic neighbor via the Neo4j vector index.
    """
    proposals = []
    orphan_query = """
    MATCH (b:MicroBlock)
    WHERE NOT EXISTS {
        (b)-[r]-()
        WHERE type(r) IN ["ENABLES", "EXTENDS", "PART_OF", "EXEMPLIFIES", "CONTRADICTS", "ANALOGOUS_TO", "RELATES_TO"]
    }
    OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b)
    RETURN b { .id, .title, .type, .content, .embedding } as orphan, t.name as parentTopic
    """
    res = await session.run(orphan_query)
    orphans = [r async for r in res]

    for record in orphans:
        o = record["orphan"]
        parent = record["parentTopic"] or "General"
        logger.info(f"Orphan node found: {o['id']} in Topic {parent}")
        emb = o.get("embedding")
        if not emb:
            continue
        neighbor_q = """
        CALL db.index.vector.queryNodes('micro_embedding', 3, $emb) YIELD node AS cand, score
        WHERE cand.id <> $orphan_id
        RETURN cand.id as cand_id, cand.title as cand_title, score
        ORDER BY score DESC LIMIT 1
        """
        n_res = await session.run(neighbor_q, {"emb": emb, "orphan_id": o["id"]})
        n_rec = await n_res.single()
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
    """
    Audits knowledge graph integrity across MicroBlock schemas, stub directives,
    Topic Definition coverage, and canonical 7-primitive edge predicates.
    Returns { 'proposals': [...], 'issues': [...] }.
    """
    valid_types = {"Definition", "Feature", "Pro", "Con", "Example"}
    issues: List[str] = []
    proposals: List[Dict[str, Any]] = []

    block_query = """
    MATCH (b:MicroBlock)
    OPTIONAL MATCH (t:Topic)-[:CONTAINS]->(b)
    RETURN b.id AS id, b.title AS title, b.type AS type, b.content AS content, t.name AS topic
    """
    res = await session.run(block_query)
    invalid_type_titles: List[str] = []
    stub_titles: List[str] = []
    async for rec in res:
        label = rec["title"] or rec["id"]
        b_type = rec["type"]
        content = (rec["content"] or "").strip()
        if not b_type or b_type not in valid_types:
            invalid_type_titles.append(label)
        if not content or len(content) < 12 or is_stub_or_directive(content):
            stub_titles.append(label)

    if invalid_type_titles:
        issues.append(f"{len(invalid_type_titles)} malformed type block(s): {', '.join(invalid_type_titles[:3])}")
    if stub_titles:
        issues.append(f"{len(stub_titles)} stub/placeholder concept(s) needing elaboration: {', '.join(stub_titles[:3])}")

    # Check Topics that have blocks (or content) yet lack a Definition block
    topic_q = """
    MATCH (t:Topic)
    OPTIONAL MATCH (t)-[:CONTAINS]->(b:MicroBlock)
    WITH t, collect(b.type) AS types, count(b) AS cnt
    WHERE cnt > 0 AND NOT 'Definition' IN types
    RETURN t.name AS name
    """
    t_res = await session.run(topic_q)
    missing_def_topics = [r["name"] async for r in t_res if r.get("name")]
    if missing_def_topics:
        issues.append(f"{len(missing_def_topics)} topic(s) without a Definition: {', '.join(missing_def_topics[:3])}")

    # Detect non-canonical legacy edge predicates and queue normalized replacements
    rel_q = """
    MATCH (s:MicroBlock)-[r]->(t:MicroBlock)
    WHERE NOT type(r) IN $allowed
    RETURN s.id AS src, t.id AS tgt, type(r) AS pred LIMIT 10
    """
    r_res = await session.run(rel_q, {"allowed": list(ALLOWED_PREDICATES)})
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
    """
    Runs targeted graph scans ('duplicates', 'orphans', 'consistency', or 'all').
    Proposes corrections directly to the staging inbox and returns count + message.
    """
    driver = db_manager.get_driver()
    if not driver:
        raise ConnectionError("Neo4j driver is not initialized")

    staging_proposals: List[Dict[str, Any]] = []
    consistency_issues: List[str] = []
    fix_mode = (fix_type or "all").lower()

    async with driver.session() as session:
        if fix_mode in ("duplicates", "all"):
            staging_proposals.extend(await _scan_duplicates(session))
        if fix_mode in ("orphans", "all"):
            staging_proposals.extend(await _scan_orphans(session))
        if fix_mode in ("consistency", "all"):
            cons = await _scan_consistency(session)
            staging_proposals.extend(cons["proposals"])
            consistency_issues.extend(cons["issues"])

    added = 0
    if staging_proposals:
        added = await add_to_staging(staging_proposals, source="quick_fix")

    if fix_mode == "consistency":
        if not consistency_issues and added == 0:
            msg = "Consistency check passed — all MicroBlocks, topics, and predicates look healthy."
        else:
            parts = []
            if consistency_issues:
                parts.append("Flagged " + "; ".join(consistency_issues))
            if added:
                parts.append(f"added {added} canonical predicate upgrade suggestion(s) to Staging")
            msg = " · ".join(parts) + "."
    elif fix_mode == "orphans":
        msg = "No disconnected orphan concepts needing suggestions." if added == 0 else f"Added {added} orphan connection suggestion(s) to Staging Inbox."
    elif fix_mode == "duplicates":
        msg = "No near-duplicate concepts found." if added == 0 else f"Added {added} potential duplicate suggestion(s) to Staging Inbox."
    else:
        msg = f"Quick Fix scan finished. Added {added} item(s) to the staging inbox."
        if consistency_issues:
            msg += " Notes: " + "; ".join(consistency_issues)

    return {"added_count": added, "message": msg}


def _safe_confidence(val: Any, default: float = 0.8) -> float:
    """Coerces LLM confidence values safely into [0.0, 1.0]."""
    try:
        num = float(val)
        return round(min(max(num, 0.0), 1.0), 3)
    except (TypeError, ValueError):
        return default


def _resolve_proposal_endpoint(raw_ref: Any, valid_ids: set[str], lookup: Dict[str, str]) -> str:
    """Resolves a proposal source/target reference by exact ID or case-insensitive title/ID fallback."""
    if not isinstance(raw_ref, str):
        return ""
    cleaned = raw_ref.strip()
    if not cleaned:
        return ""
    if cleaned in valid_ids:
        return cleaned
    return lookup.get(cleaned.lower(), "")


def _parse_and_filter_deep_proposals(
    response_text: str,
    nodes: List[Dict[str, Any]],
    edges: List[Dict[str, Any]],
) -> Tuple[List[Dict[str, Any]], Dict[str, int]]:
    """
    Parses Deep Analysis LLM JSON output and normalizes, validates, deduplicates,
    and annotates candidate edges (including RELATES_TO upgrades).
    """
    cleaned_text = strip_llm_code_fences(response_text)
    parsed = json.loads(cleaned_text)
    if isinstance(parsed, list):
        raw_proposals = parsed
    elif isinstance(parsed, dict):
        raw_proposals = (
            parsed.get("proposals")
            or parsed.get("edges")
            or parsed.get("suggestions")
            or []
        )
    else:
        raw_proposals = []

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
    strong_typed_pairs = {
        (e["source"], e["target"])
        for e in edges
        if e.get("predicate") and e["predicate"] != "RELATES_TO"
    }
    relates_to_pairs: Dict[Tuple[str, str], Dict[str, str]] = {}
    for e in edges:
        if e.get("predicate") == "RELATES_TO":
            meta = {"source_id": e["source"], "target_id": e["target"], "predicate": "RELATES_TO"}
            relates_to_pairs[(e["source"], e["target"])] = meta
            relates_to_pairs[(e["target"], e["source"])] = meta

    filtered_proposals: List[Dict[str, Any]] = []
    seen_in_batch: set[Tuple[str, str, str]] = set()
    stats = {"invalid": 0, "existing": 0, "upgrades": 0}

    for p in raw_proposals:
        if not isinstance(p, dict):
            stats["invalid"] += 1
            continue
        # Support either {"type": "edge", "data": {...}} or flat edge dict from LLM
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
        src_id = norm["source_id"]
        tgt_id = norm["target_id"]
        pred = norm["predicate"]
        if (
            not src_id
            or not tgt_id
            or src_id == tgt_id
            or src_id not in valid_ids
            or tgt_id not in valid_ids
            or pred not in ALLOWED_PREDICATES
        ):
            stats["invalid"] += 1
            continue

        if (src_id, tgt_id, pred) in existing_exact or (src_id, tgt_id, pred) in seen_in_batch:
            stats["existing"] += 1
            continue
        # Skip adding a weak RELATES_TO edge when a stronger semantic relation already exists
        if pred == "RELATES_TO" and (
            (src_id, tgt_id) in strong_typed_pairs or (tgt_id, src_id) in strong_typed_pairs
        ):
            stats["existing"] += 1
            continue

        seen_in_batch.add((src_id, tgt_id, pred))
        pd["source_id"] = src_id
        pd["target_id"] = tgt_id
        pd["predicate"] = pred
        pd["verbalLabel"] = norm["verbalLabel"]
        pd["confidence"] = _safe_confidence(pd.get("confidence"), default=0.8)
        rationale_val = (pd.get("rationale") or pd.get("description") or "").strip()
        if rationale_val:
            pd["rationale"] = rationale_val

        if pred != "RELATES_TO" and (src_id, tgt_id) in relates_to_pairs:
            pd["upgrades_edge"] = relates_to_pairs[(src_id, tgt_id)]
            pd["description"] = f"Refines existing generic RELATES_TO connection into {pred} ({norm['verbalLabel']})."
            stats["upgrades"] += 1

        filtered_proposals.append({"type": "edge", "data": pd})

    return filtered_proposals, stats


async def run_deep_analysis() -> int:
    """
    Scans the entire graph structure using Gemini 2.5 Flash to discover:
    - Structural analogies (cross-domain)
    - Global contradictions
    - Missing relationships and RELATES_TO refinements
    Places suggestions in the staging inbox and updates live status.
    """
    global _deep_analysis_state
    _deep_analysis_state = {
        "running": True,
        "status": "running",
        "progress": 15,
        "added_count": 0,
        "message": "Loading knowledge graph nodes and edges...",
        "last_run": _deep_analysis_state.get("last_run"),
    }

    driver = db_manager.get_driver()
    if not driver:
        _deep_analysis_state.update({
            "running": False,
            "status": "failed",
            "progress": 0,
            "message": "Neo4j driver is not initialized",
        })
        raise ConnectionError("Neo4j driver is not initialized")

    try:
        nodes_query = """
        MATCH (t:Topic)-[:CONTAINS]->(b:MicroBlock)
        RETURN b.id as id, b.type as type, b.title as title, b.content as content, t.name as topic
        """
        edges_query = """
        MATCH (s:MicroBlock)-[r]->(t:MicroBlock)
        WHERE type(r) IN ["ENABLES", "EXTENDS", "PART_OF", "EXEMPLIFIES", "CONTRADICTS", "ANALOGOUS_TO", "RELATES_TO"]
        RETURN s.id as source, t.id as target, type(r) as predicate
        """

        nodes: List[Dict[str, Any]] = []
        edges: List[Dict[str, Any]] = []

        async with driver.session() as session:
            res = await session.run(nodes_query)
            async for r in res:
                raw_content = (r["content"] or "").strip()
                nodes.append({
                    "id": r["id"],
                    "type": r["type"],
                    "title": r["title"],
                    "content": raw_content[:220] + ("…" if len(raw_content) > 220 else ""),
                    "topic": r["topic"],
                })

            res = await session.run(edges_query)
            async for r in res:
                edges.append({
                    "source": r["source"],
                    "target": r["target"],
                    "predicate": r["predicate"],
                })

        if len(nodes) < 2:
            logger.info("Not enough nodes in the graph to run deep analysis.")
            _deep_analysis_state.update({
                "running": False,
                "status": "completed",
                "progress": 100,
                "added_count": 0,
                "message": "Add at least 2 concept nodes before running Deep Analysis.",
                "last_run": datetime.utcnow().isoformat(),
            })
            return 0

        _deep_analysis_state.update({
            "progress": 45,
            "message": f"Analyzing {len(nodes)} concepts across topics with AI...",
        })

        prompt = f"Graph Context:\n\nNodes:\n{json.dumps(nodes, indent=2)}\n\nEdges:\n{json.dumps(edges, indent=2)}\n\n"
        prompt += """Analyze this knowledge graph and identify high-value structural analogies, contradictions, compositional parts, extensions, prerequisite links, or specific refinements to generic RELATES_TO edges.
Rules:
- Use ONLY exact `id` values from Nodes above for `source_id` and `target_id`.
- Propose 3-8 insightful new connections or RELATES_TO upgrades (avoid repeating already-existing edges).
- Prioritize cross-topic analogies and stronger typed relationships over generic RELATES_TO.
- Use ONLY these 7 canonical active-voice predicates (source_id acts on target_id; NEVER emit passive *_BY forms):
1. ANALOGOUS_TO: Cross-topic structural analogies.
2. CONTRADICTS: Direct conflicts, limitations, trade-offs, or refutations.
3. ENABLES: Prerequisites, causes, or mechanisms enabling the target.
4. EXTENDS: Specializations, refinements, or conceptual evolutions building on target.
5. PART_OF: Compositional part or internal mechanism belonging to target.
6. EXEMPLIFIES: Concrete examples or proofs demonstrating target.
7. RELATES_TO: General fallback association.

Respond ONLY with a JSON object matching this structure:
{
  "proposals": [
    {
      "type": "edge",
      "data": {
        "source_id": "exact_source_node_id",
        "target_id": "exact_target_node_id",
        "predicate": "ANALOGOUS_TO",
        "verbalLabel": "works like",
        "rationale": "Concise 1-sentence reason why.",
        "confidence": 0.85
      }
    }
  ]
}
Do not include any explanation or markdown formatting. Output raw JSON.
"""

        messages = [
            {
                "role": "system",
                "content": "You are a professional research scientist and knowledge engineer. You identify deep connections and structural analogies in knowledge graphs.",
            },
            {"role": "user", "content": prompt},
        ]

        response_text = await run_llm_task(
            task_name="deep_analysis",
            messages=messages,
            response_format={"type": "json_object"},
        )

        _deep_analysis_state.update({
            "progress": 80,
            "message": "Validating & saving suggestions to Staging Inbox...",
        })

        filtered_proposals, stats = _parse_and_filter_deep_proposals(response_text, nodes, edges)

        added = 0
        if filtered_proposals:
            added = await add_to_staging(filtered_proposals, source="deep_optimization")

        if added > 0:
            upgrade_note = f" ({stats['upgrades']} RELATES_TO upgrade(s))" if stats["upgrades"] else ""
            done_msg = f"Deep analysis complete. Added {added} suggestion(s){upgrade_note} to Staging Inbox."
        elif stats["existing"] > 0:
            done_msg = "Deep analysis complete — all proposed links already exist in your graph."
        else:
            done_msg = "Deep analysis complete — no new edges needed beyond existing connections."

        _deep_analysis_state.update({
            "running": False,
            "status": "completed",
            "progress": 100,
            "added_count": added,
            "message": done_msg,
            "last_run": datetime.utcnow().isoformat(),
        })
        return added

    except Exception as e:
        logger.exception("Deep optimization analysis failed: %s", e)
        _deep_analysis_state.update({
            "running": False,
            "status": "failed",
            "progress": 0,
            "added_count": 0,
            "message": f"Deep analysis failed: {str(e)}",
            "last_run": datetime.utcnow().isoformat(),
        })
        return 0
