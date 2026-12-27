import base64
import json
import logging
import os
from typing import Any, Dict, List, Optional, Set
from app.models.schemas import EdgePredicate, EdgeProposal, ExtractionResult, MicroBlockSchema, NodeType
from app.services.llm_router import run_llm_task
from app.services.predicate_registry import normalize_edge_semantics
from app.utils.text_utils import strip_llm_code_fences

logger = logging.getLogger("kgms.extraction")

CANONICAL_PREDICATE_GUIDE = """Use ONLY these 7 canonical active-voice predicates (source acts on target; NEVER emit passive *_BY suffixes):
- ENABLES: Source is a prerequisite for, enables, causes, drives, or unlocks Target.
- EXTENDS: Source builds on, specializes, generalizes, improves upon, or is a subtype of Target.
- PART_OF: Source is a structural component, property, or sub-step belonging to Target.
- EXEMPLIFIES: Source is a concrete example, proof, or instance illustrating Target.
- CONTRADICTS: Source conflicts with, limits, inhibits, refutes, or trades off against Target.
- ANALOGOUS_TO: Source shares a structural analogy with Target across domains.
- RELATES_TO: General conceptual association (use only when none of the 6 above fit)."""

SYSTEM_PROMPT = f"""You are an expert cognitive pedagogical assistant (Justin Sung note-taking pedagogy).
Parse note text (and optional uploaded diagram images) into atomic concept blocks called "MicroBlocks" and directed edges between them.

MicroBlock types:
- Definition: Core definitions, explanations, or foundational concepts.
- Feature: Characteristics, properties, mechanisms, components, or attributes.
- Pro: Advantages, benefits, strengths, or arguments in favor.
- Con: Disadvantages, limitations, weaknesses, or arguments against.
- Example: Concrete use cases, code samples, instances, or illustrations.

For each block output: `id` (lowercase underscore slug), `title` (2-4 words), `type`, `content`.
{CANONICAL_PREDICATE_GUIDE}
For each edge include `verbalLabel` (1-4 lowercase words: "[source] <verbalLabel> [target]") and `rationale` (1 short sentence).

Respond ONLY with raw JSON (no markdown fences):
{{
  "nodes": [{{"id": "node_id", "type": "Definition", "title": "Node Title", "content": "..."}}],
  "edges": [{{"source_id": "id_1", "target_id": "id_2", "predicate": "ENABLES", "verbalLabel": "enables", "rationale": "...", "confidence": 0.9}}]
}}"""


def coerce_node_type(raw_type: Any) -> NodeType:
    try:
        return NodeType(raw_type)
    except ValueError:
        return NodeType.DEFINITION


def normalize_raw_edges(
    raw_edges: Any,
    valid_ids: Optional[Set[str]] = None,
    default_confidence: float = 0.8,
) -> List[Dict[str, Any]]:
    """Validates and canonicalizes raw LLM edge dicts into active-voice payloads."""
    if not isinstance(raw_edges, list):
        return []
    out: List[Dict[str, Any]] = []
    for e in raw_edges:
        if not isinstance(e, dict):
            continue
        src_id, tgt_id = e.get("source_id"), e.get("target_id")
        if not src_id or not tgt_id or src_id == tgt_id:
            continue
        if valid_ids is not None and (src_id not in valid_ids or tgt_id not in valid_ids):
            continue
        norm = normalize_edge_semantics(
            raw_predicate=e.get("predicate", ""),
            source_id=src_id,
            target_id=tgt_id,
            verbal_label=e.get("verbalLabel"),
            flip_on_passive=True,
        )
        out.append({
            "source_id": norm["source_id"],
            "target_id": norm["target_id"],
            "predicate": norm["predicate"],
            "verbalLabel": norm["verbalLabel"],
            "rationale": (e.get("rationale") or "").strip(),
            "confidence": float(e.get("confidence") or default_confidence),
        })
    return out


def encode_image(image_path: str) -> str:
    try:
        with open(image_path, "rb") as image_file:
            return base64.b64encode(image_file.read()).decode("utf-8")
    except Exception as e:
        logger.error("Failed to encode image %s: %s", image_path, e)
        return ""


async def extract_components(
    note_title: str, note_content: str, image_paths: Optional[List[str]] = None
) -> ExtractionResult:
    """Extracts MicroBlocks and active-voice edges from note content and optional images."""
    prompt = f"Note Title: {note_title}\n\nNote Content:\n{note_content}\n"
    messages: List[Dict[str, Any]] = [{"role": "system", "content": SYSTEM_PROMPT}]

    if image_paths:
        content_list: List[Dict[str, Any]] = [{"type": "text", "text": prompt}]
        for path in image_paths:
            if os.path.exists(path):
                b64 = encode_image(path)
                if b64:
                    ext = os.path.splitext(path)[1].lower().lstrip(".")
                    mime = f"image/{ext}" if ext in {"png", "jpg", "jpeg", "webp"} else "image/jpeg"
                    content_list.append({"type": "image_url", "image_url": {"url": f"data:{mime};base64,{b64}"}})
        messages.append({"role": "user", "content": content_list})
        task_name = "parse_image"
    else:
        messages.append({"role": "user", "content": prompt})
        task_name = "extract_components"

    try:
        raw = await run_llm_task(task_name=task_name, messages=messages, response_format={"type": "json_object"})
        data = json.loads(strip_llm_code_fences(raw))
        nodes = [
            MicroBlockSchema(
                id=n.get("id"),
                type=coerce_node_type(n.get("type")),
                title=n.get("title") or (n.get("id") or "").replace("_", " ").title(),
                content=n.get("content", ""),
            )
            for n in data.get("nodes", [])
            if isinstance(n, dict) and n.get("id")
        ]
        edges = [
            EdgeProposal(
                source_id=e["source_id"],
                target_id=e["target_id"],
                predicate=EdgePredicate(e["predicate"]),
                confidence=e["confidence"],
                verbalLabel=e["verbalLabel"],
                rationale=e["rationale"] or None,
            )
            for e in normalize_raw_edges(data.get("edges", []), default_confidence=1.0)
        ]
        return ExtractionResult(nodes=nodes, edges=edges)
    except Exception as e:
        logger.error("Consolidation extraction failed: %s", e)
        return ExtractionResult(nodes=[], edges=[])


async def propose_global_connections(
    new_node: Dict[str, Any], candidate_nodes: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """Proposes active-voice cross-topic connections between a new concept and semantic neighbors."""
    if not candidate_nodes:
        return []

    candidates_txt = "\n".join(
        f"Candidate [{i}]:\n  ID: {c['id']}\n  Type: {c['type']}\n  Title: {c.get('title')}\n  Content: {c['content']}\n"
        for i, c in enumerate(candidate_nodes)
    )
    prompt = (
        f"New Concept to Connect:\nID: {new_node['id']}\nType: {new_node['type']}\n"
        f"Title: {new_node.get('title')}\nContent: {new_node['content']}\n\n"
        f"Existing Concepts in the Graph:\n{candidates_txt}\n"
        f"Analyze if the new concept connects to any existing candidates.\n{CANONICAL_PREDICATE_GUIDE}\n\n"
        'Respond ONLY with raw JSON: {"edges": [{"source_id": "...", "target_id": "...", "predicate": "ENABLES", "verbalLabel": "...", "rationale": "...", "confidence": 0.85}]}'
    )
    messages = [
        {"role": "system", "content": "You are a logical knowledge graph editor. Output valid active-voice JSON edge arrays using only allowed canonical predicates."},
        {"role": "user", "content": prompt},
    ]
    try:
        raw = await run_llm_task(task_name="classify_node", messages=messages, response_format={"type": "json_object"})
        parsed = json.loads(strip_llm_code_fences(raw))
        raw_edges = parsed.get("edges") or parsed.get("connections") or [] if isinstance(parsed, dict) else parsed
        valid_ids = {new_node["id"]} | {c["id"] for c in candidate_nodes if c.get("id")}
        return normalize_raw_edges(raw_edges, valid_ids=valid_ids, default_confidence=0.8)
    except Exception as e:
        logger.error("Global connection proposal failed: %s", e)
        return []
