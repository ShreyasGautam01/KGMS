import os
import re
import asyncio
import logging
from typing import List, Dict, Any
from app.services import graph_service, extraction_service
from app.models.schemas import ExtractionResult, MicroBlockSchema, NodeType
from app.utils.text_utils import (
    to_plain_text,
    is_stub_or_directive,
    extract_html_headings,
    is_heading_only_outline,
)

logger = logging.getLogger("kgms.consolidation")

_UNTITLED_RE = re.compile(r"^untitled\s+note(?:\s*\(\d+\))?$", re.IGNORECASE)


def _is_meaningful_topic(title: str) -> bool:
    clean = (title or "").strip()
    return bool(clean) and not _UNTITLED_RE.match(clean)


def _sanitize_image_paths(images: List[str]) -> List[str]:
    """
    Validates and sanitizes image paths, filtering out path traversal attacks.
    Returns a list of safe, existing file paths.
    """
    safe_paths = []
    for img in images:
        clean_path = img.lstrip("/")
        resolved = os.path.normpath(clean_path)
        if resolved.startswith('..') or os.path.isabs(resolved):
            logger.warning(f"Skipping suspicious image path: {img}")
            continue
        if os.path.exists(resolved):
            safe_paths.append(resolved)
    return safe_paths


def _package_staging_items(extracted, note_title: str) -> List[Dict[str, Any]]:
    """
    Converts an ExtractionResult into a flat list of staging item dicts
    ready for add_to_staging.
    """
    staging_items = []

    # Package sub-nodes for staging (use .value to serialize enums properly)
    for node in extracted.nodes:
        staging_items.append({
            "type": "node",
            "data": {
                "id": node.id,
                "type": node.type.value,
                "title": node.title,
                "content": node.content,
                "parent_topic": note_title
            }
        })

    # Package internal edges for staging (use .value to serialize enums properly)
    for edge in extracted.edges:
        edge_data = {
            "source_id": edge.source_id,
            "target_id": edge.target_id,
            "predicate": edge.predicate.value,
            "confidence": edge.confidence,
        }
        if edge.verbalLabel:
            edge_data["verbalLabel"] = edge.verbalLabel
        if edge.rationale:
            edge_data["rationale"] = edge.rationale
        staging_items.append({"type": "edge", "data": edge_data})

    return staging_items


async def _propose_cross_topic_edges(
    extracted, note_title: str
) -> List[Dict[str, Any]]:
    """
    For each newly extracted node, concurrently finds semantically similar nodes
    in other topics and asks the LLM to propose cross-topic connections.
    """
    async def _edges_for_node(node) -> List[Dict[str, Any]]:
        new_node_dict = {
            "id": node.id,
            "type": node.type.value,
            "title": node.title,
            "content": node.content,
        }
        candidates = await graph_service.semantic_search(node.content, top_k=4)
        cross_candidates = [
            c for c in candidates
            if c["parentTopic"] != note_title and c["id"] != node.id
        ]
        if not cross_candidates:
            return []
        global_edges = await extraction_service.propose_global_connections(
            new_node_dict, cross_candidates
        )
        out = []
        for g_edge in global_edges:
            edge_data = {
                "source_id": g_edge.get("source_id"),
                "target_id": g_edge.get("target_id"),
                "predicate": g_edge.get("predicate"),
                "confidence": float(g_edge.get("confidence") or 0.8),
            }
            if g_edge.get("verbalLabel"):
                edge_data["verbalLabel"] = g_edge["verbalLabel"]
            if g_edge.get("rationale"):
                edge_data["rationale"] = g_edge["rationale"]
            out.append({"type": "edge", "data": edge_data})
        return out

    if not extracted.nodes:
        return []
    results = await asyncio.gather(
        *(_edges_for_node(node) for node in extracted.nodes),
        return_exceptions=True,
    )
    cross_edges: List[Dict[str, Any]] = []
    for res in results:
        if isinstance(res, list):
            cross_edges.extend(res)
        elif isinstance(res, Exception):
            logger.warning(f"Cross-topic edge proposal skipped for node: {res}")
    return cross_edges


async def _run_trusted_elaboration(
    note_title: str,
    target_headings: List[str],
    note_content: str,
    stub_sub_nodes: List[Dict[str, Any]],
) -> Dict[str, Any] | None:
    """
    Escalates stub concepts, directive requests, or heading-only outlines to the
    trusted-source researcher and queues grounded proposals to Staging Inbox.
    Maps generated definitions back to existing stub MicroBlock IDs so approval updates in place.
    """
    from app.services import trusted_knowledge_service

    search_topic = note_title if _is_meaningful_topic(note_title) else (target_headings[0] if target_headings else note_title)
    res = await trusted_knowledge_service.generate_knowledge_from_headings(
        topic_title=search_topic,
        headings=target_headings,
        existing_content=note_content,
        strict_trusted_only=True,
        include_wikipedia=True,
        queue_to_staging=False,
    )

    sources = res.get("sources") or []
    sections = res.get("sections") or []
    gen_nodes = [dict(n) for n in (res.get("nodes") or [])]
    gen_edges = [dict(e) for e in (res.get("edges") or [])]

    if not gen_nodes and not sections:
        return None

    # Map generated primary nodes back onto existing stub MicroBlock IDs (e.g. 'gradients')
    id_remap: Dict[str, str] = {}
    claimed_gen_indices = set()
    for stub in stub_sub_nodes:
        stub_title = (stub.get("title") or "").strip().lower()
        stub_id = stub.get("id")
        if not stub_id or not stub_title:
            continue
        best_idx = None
        for idx, gn in enumerate(gen_nodes):
            if idx in claimed_gen_indices:
                continue
            gn_title = (gn.get("title") or "").strip().lower()
            if gn_title == stub_title or stub_title in gn_title or gn_title in stub_title:
                best_idx = idx
                if gn.get("type") == stub.get("type"):
                    break
        if best_idx is not None:
            claimed_gen_indices.add(best_idx)
            old_id = gen_nodes[best_idx]["id"]
            id_remap[old_id] = stub_id
            gen_nodes[best_idx]["id"] = stub_id
            # Keep the stub's current type/parent topic unless untyped
            gen_nodes[best_idx]["parent_topic"] = note_title

    for gn in gen_nodes:
        gn["parent_topic"] = note_title

    for ge in gen_edges:
        if ge.get("source_id") in id_remap:
            ge["source_id"] = id_remap[ge["source_id"]]
        if ge.get("target_id") in id_remap:
            ge["target_id"] = id_remap[ge["target_id"]]

    staging_items: List[Dict[str, Any]] = [
        {"type": "node", "data": n, "allow_update": True}
        for n in gen_nodes
    ]
    staging_items.extend({"type": "edge", "data": e} for e in gen_edges)

    micro_schemas = []
    for n in gen_nodes:
        try:
            nt = NodeType(n.get("type"))
        except ValueError:
            nt = NodeType.DEFINITION
        micro_schemas.append(MicroBlockSchema(id=n["id"], type=nt, title=n["title"], content=n["content"]))

    if micro_schemas:
        extraction = ExtractionResult(nodes=micro_schemas, edges=[])
        cross_edges = await _propose_cross_topic_edges(extraction, note_title)
        staging_items.extend(cross_edges)

    added_count = 0
    if staging_items:
        added_count = await graph_service.add_to_staging(
            staging_items, source="trusted_source", allow_update=True
        )

    headings_label = ", ".join(f"'{h}'" for h in target_headings[:3])
    return {
        "status": "trusted_generated",
        "message": (
            f"Detected generation request / outline for {headings_label}. "
            f"Researched {len(sources)} reputable source(s) and queued {added_count} grounded suggestion(s) to Staging Inbox."
        ),
        "total_extracted": len(staging_items),
        "added_to_staging": added_count,
        "suggested_headings": target_headings,
        "generated_sections": sections,
        "generated_sources": sources,
    }


async def consolidate_note(note_id: str) -> Dict[str, Any]:
    """
    Intent-aware consolidation pipeline for a single note:
    1. Fetches the note AND its existing child MicroBlocks from Neo4j.
    2. Detects stub concepts ('Generate the definition'), directive prompts, or heading-only outlines
       and automatically escalates them to reputable-source generation.
    3. Connects existing manually-created MicroBlocks across topics when note body is empty.
    4. Otherwise runs multimodal extraction + vector cross-topic linking, always returning diagnostics.
    """
    note = await graph_service.get_note_by_id(note_id)
    if not note:
        raise ValueError(f"Note not found: {note_id}")

    note_title = note["name"]
    note_content = note.get("rawContent") or ""
    sub_nodes = [b for b in (note.get("subNodes") or []) if b and b.get("id")]
    images = note.get("images") or []
    image_paths = _sanitize_image_paths(images)

    plain_body = to_plain_text(note_content).strip()
    headings = extract_html_headings(note_content)
    stub_sub_nodes = [b for b in sub_nodes if is_stub_or_directive(b.get("content") or "")]

    # Branch 1: Child MicroBlocks ask to generate/elaborate concepts while note prose is empty/outline/directive
    if stub_sub_nodes and (not plain_body or is_stub_or_directive(plain_body) or is_heading_only_outline(note_content, headings)):
        target_headings = []
        seen = set()
        for b in stub_sub_nodes:
            t = (b.get("title") or "").strip()
            if t and t.lower() not in seen:
                seen.add(t.lower())
                target_headings.append(t)
        for h in headings:
            if h.lower() not in seen:
                seen.add(h.lower())
                target_headings.append(h)

        if target_headings:
            try:
                trusted_res = await _run_trusted_elaboration(note_title, target_headings, note_content, stub_sub_nodes)
                if trusted_res:
                    return trusted_res
            except Exception as e:
                logger.warning(f"Trusted elaboration fallback failed: {e}")
            return {
                "status": "elaboration_suggested",
                "message": (
                    f"Found unelaborated concept(s) ({', '.join(target_headings)}) with empty note prose. "
                    "Use 'Research & Generate' to pull grounded definitions from reputable sources."
                ),
                "total_extracted": 0,
                "added_to_staging": 0,
                "suggested_headings": target_headings,
            }

    # Branch 2: Note body itself is a directive ('Generate the definition') or heading-only outline (no images)
    if plain_body and not image_paths and (is_stub_or_directive(plain_body) or is_heading_only_outline(note_content, headings)):
        target_headings = list(headings)
        if not target_headings and _is_meaningful_topic(note_title):
            target_headings = [note_title.strip()]
        if target_headings:
            try:
                trusted_res = await _run_trusted_elaboration(note_title, target_headings, note_content, stub_sub_nodes)
                if trusted_res:
                    return trusted_res
            except Exception as e:
                logger.warning(f"Outline trusted elaboration failed: {e}")
            return {
                "status": "elaboration_suggested",
                "message": (
                    f"Detected headings/prompt for {', '.join(target_headings)}. "
                    "Click 'Research & Generate' to synthesize verified explanations."
                ),
                "total_extracted": 0,
                "added_to_staging": 0,
                "suggested_headings": target_headings,
            }
        return {
            "status": "elaboration_suggested",
            "message": (
                "Detected a request to generate content, but this note has no named Topic or heading yet. "
                "Give the note a Topic title or add headings, then click 'Research & Generate'."
            ),
            "total_extracted": 0,
            "added_to_staging": 0,
            "suggested_headings": [],
        }

    # Branch 3: Empty note body and no images
    if not plain_body and not image_paths:
        if sub_nodes:
            # Propose cross-topic links for existing manually added MicroBlocks
            schemas = []
            for b in sub_nodes:
                try:
                    nt = NodeType(b.get("type"))
                except ValueError:
                    nt = NodeType.DEFINITION
                schemas.append(MicroBlockSchema(
                    id=b["id"],
                    type=nt,
                    title=b.get("title") or b["id"],
                    content=b.get("content") or "",
                ))
            cross_edges = await _propose_cross_topic_edges(ExtractionResult(nodes=schemas, edges=[]), note_title)
            added = 0
            if cross_edges:
                added = await graph_service.add_to_staging(cross_edges, source="extraction")
            return {
                "status": "success" if added > 0 else "empty",
                "message": (
                    f"Note prose is empty; analyzed {len(sub_nodes)} existing concept(s) and queued {added} cross-topic connection(s)."
                    if added > 0
                    else f"Note prose is empty and its {len(sub_nodes)} existing concept(s) produced no new cross-topic links. Add study notes or use 'Research & Generate'."
                ),
                "total_extracted": len(cross_edges),
                "added_to_staging": added,
                "suggested_headings": [b.get("title") for b in sub_nodes if b.get("title")],
            }

        suggested = [note_title.strip()] if _is_meaningful_topic(note_title) else []
        return {
            "status": "empty",
            "message": (
                f"This note has no body text yet. Write notes below or click 'Research & Generate' to research '{note_title}' from trusted sources."
                if suggested
                else "This note is blank. Name your Topic and write notes, or click 'Research & Generate' to start from reputable sources."
            ),
            "total_extracted": 0,
            "added_to_staging": 0,
            "suggested_headings": suggested,
        }

    # Branch 4: Standard multimodal extraction from substantive user prose/images
    extracted = await extraction_service.extract_components(
        note_title, note_content, image_paths
    )
    staging_items = _package_staging_items(extracted, note_title)
    cross_edges = await _propose_cross_topic_edges(extracted, note_title)
    staging_items.extend(cross_edges)

    added_count = 0
    if staging_items:
        added_count = await graph_service.add_to_staging(
            staging_items, source="extraction"
        )

    if added_count > 0:
        return {
            "status": "success",
            "message": f"Consolidation complete. Added {added_count} new suggestion(s) to the Staging Inbox.",
            "total_extracted": len(staging_items),
            "added_to_staging": added_count,
            "suggested_headings": headings,
        }

    if staging_items:
        return {
            "status": "empty",
            "message": f"Analyzed {len(staging_items)} extracted item(s), all already present in Staging Inbox or your live graph.",
            "total_extracted": len(staging_items),
            "added_to_staging": 0,
            "suggested_headings": headings,
        }

    fallback_headings = headings or ([note_title.strip()] if _is_meaningful_topic(note_title) else [])
    return {
        "status": "empty",
        "message": "No new atomic concepts were extracted from this text. Add more detail/examples or try 'Research & Generate'.",
        "total_extracted": 0,
        "added_to_staging": 0,
        "suggested_headings": fallback_headings,
    }


async def consolidate_all_notes() -> Dict[str, Any]:
    """
    Runs the consolidation pipeline on all notes.
    Logs failures individually and continues with remaining notes.
    Returns a summary result dict.
    """
    notes = await graph_service.get_all_notes()
    total_added = 0
    failed = 0

    for note in notes:
        note_id = note["id"]
        try:
            result = await consolidate_note(note_id)
            total_added += result.get("added_to_staging", 0)
        except Exception as e:
            logger.warning(f"Failed to consolidate note {note_id}: {e}")
            failed += 1

    return {
        "status": "success",
        "message": f"Consolidated all notes. Total added: {total_added}. Failed: {failed}.",
        "total_added": total_added,
        "failed": failed
    }
