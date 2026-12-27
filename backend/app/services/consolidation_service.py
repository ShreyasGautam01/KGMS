import asyncio
import logging
import os
import re
from typing import Any, Dict, List, Optional
from app.models.schemas import ExtractionResult, MicroBlockSchema
from app.services import extraction_service, graph_service
from app.services.extraction_service import coerce_node_type
from app.utils.text_utils import extract_html_headings, is_heading_only_outline, is_stub_or_directive, to_plain_text

logger = logging.getLogger("kgms.consolidation")

_UNTITLED_RE = re.compile(r"^untitled\s+note(?:\s*\(\d+\))?$", re.IGNORECASE)


def _is_meaningful_topic(title: str) -> bool:
    clean = (title or "").strip()
    return bool(clean) and not _UNTITLED_RE.match(clean)


def _sanitize_image_paths(images: List[str]) -> List[str]:
    safe_paths = []
    for img in images:
        resolved = os.path.normpath(img.lstrip("/"))
        if resolved.startswith("..") or os.path.isabs(resolved):
            logger.warning("Skipping suspicious image path: %s", img)
            continue
        if os.path.exists(resolved):
            safe_paths.append(resolved)
    return safe_paths


def _blocks_to_schemas(blocks: List[Dict[str, Any]]) -> List[MicroBlockSchema]:
    return [
        MicroBlockSchema(
            id=b["id"],
            type=coerce_node_type(b.get("type")),
            title=b.get("title") or b["id"],
            content=b.get("content") or "",
        )
        for b in blocks
    ]


def _package_staging_items(extracted: ExtractionResult, note_title: str) -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = [
        {"type": "node", "data": {"id": n.id, "type": n.type.value, "title": n.title, "content": n.content, "parent_topic": note_title}}
        for n in extracted.nodes
    ]
    for e in extracted.edges:
        data: Dict[str, Any] = {"source_id": e.source_id, "target_id": e.target_id, "predicate": e.predicate.value, "confidence": e.confidence}
        if e.verbalLabel:
            data["verbalLabel"] = e.verbalLabel
        if e.rationale:
            data["rationale"] = e.rationale
        items.append({"type": "edge", "data": data})
    return items


async def _propose_cross_topic_edges(extracted: ExtractionResult, note_title: str) -> List[Dict[str, Any]]:
    if not extracted.nodes:
        return []

    async def _edges_for_node(node: MicroBlockSchema) -> List[Dict[str, Any]]:
        candidates = await graph_service.semantic_search(node.content, top_k=4)
        cross = [c for c in candidates if c["parentTopic"] != note_title and c["id"] != node.id]
        if not cross:
            return []
        proposed = await extraction_service.propose_global_connections(
            {"id": node.id, "type": node.type.value, "title": node.title, "content": node.content}, cross
        )
        return [
            {
                "type": "edge",
                "data": {
                    k: v
                    for k, v in {
                        "source_id": ge.get("source_id"),
                        "target_id": ge.get("target_id"),
                        "predicate": ge.get("predicate"),
                        "confidence": float(ge.get("confidence") or 0.8),
                        "verbalLabel": ge.get("verbalLabel"),
                        "rationale": ge.get("rationale"),
                    }.items()
                    if v is not None
                },
            }
            for ge in proposed
        ]

    results = await asyncio.gather(*(_edges_for_node(n) for n in extracted.nodes), return_exceptions=True)
    out: List[Dict[str, Any]] = []
    for res in results:
        if isinstance(res, list):
            out.extend(res)
        elif isinstance(res, Exception):
            logger.warning("Cross-topic edge proposal skipped for node: %s", res)
    return out


async def _run_trusted_elaboration(
    note_title: str,
    target_headings: List[str],
    note_content: str,
    stub_sub_nodes: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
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
    sources, sections = res.get("sources") or [], res.get("sections") or []
    gen_nodes = [dict(n) for n in (res.get("nodes") or [])]
    gen_edges = [dict(e) for e in (res.get("edges") or [])]
    if not gen_nodes and not sections:
        return None

    # Map generated nodes back onto existing stub MicroBlock IDs for in-place approval update
    id_remap: Dict[str, str] = {}
    claimed: set[int] = set()
    for stub in stub_sub_nodes:
        st, sid = (stub.get("title") or "").strip().lower(), stub.get("id")
        if not sid or not st:
            continue
        best_idx = None
        for idx, gn in enumerate(gen_nodes):
            if idx in claimed:
                continue
            gt = (gn.get("title") or "").strip().lower()
            if gt == st or st in gt or gt in st:
                best_idx = idx
                if gn.get("type") == stub.get("type"):
                    break
        if best_idx is not None:
            claimed.add(best_idx)
            id_remap[gen_nodes[best_idx]["id"]] = sid
            gen_nodes[best_idx]["id"] = sid

    for gn in gen_nodes:
        gn["parent_topic"] = note_title
    for ge in gen_edges:
        ge["source_id"] = id_remap.get(ge.get("source_id"), ge.get("source_id"))
        ge["target_id"] = id_remap.get(ge.get("target_id"), ge.get("target_id"))

    items: List[Dict[str, Any]] = [{"type": "node", "data": n, "allow_update": True} for n in gen_nodes]
    items.extend({"type": "edge", "data": e} for e in gen_edges)
    schemas = _blocks_to_schemas(gen_nodes)
    if schemas:
        items.extend(await _propose_cross_topic_edges(ExtractionResult(nodes=schemas, edges=[]), note_title))

    added = await graph_service.add_to_staging(items, source="trusted_source", allow_update=True) if items else 0
    return {
        "status": "trusted_generated",
        "message": (
            f"Detected generation request / outline for {', '.join(repr(h) for h in target_headings[:3])}. "
            f"Researched {len(sources)} reputable source(s) and queued {added} grounded suggestion(s) to Staging Inbox."
        ),
        "total_extracted": len(items),
        "added_to_staging": added,
        "suggested_headings": target_headings,
        "generated_sections": sections,
        "generated_sources": sources,
    }


async def _elaborate_or_suggest(
    note_title: str,
    target_headings: List[str],
    note_content: str,
    stub_sub_nodes: List[Dict[str, Any]],
    fallback_message: str,
) -> Dict[str, Any]:
    if target_headings:
        try:
            trusted = await _run_trusted_elaboration(note_title, target_headings, note_content, stub_sub_nodes)
            if trusted:
                return trusted
        except Exception as e:
            logger.warning("Trusted elaboration fallback failed: %s", e)
    return {
        "status": "elaboration_suggested",
        "message": fallback_message,
        "total_extracted": 0,
        "added_to_staging": 0,
        "suggested_headings": target_headings,
    }


async def consolidate_note(note_id: str) -> Dict[str, Any]:
    note = await graph_service.get_note_by_id(note_id)
    if not note:
        raise LookupError(f"Note not found: {note_id}")

    note_title = note["name"]
    note_content = note.get("rawContent") or ""
    sub_nodes = [b for b in (note.get("subNodes") or []) if b and b.get("id")]
    image_paths = _sanitize_image_paths(note.get("images") or [])
    plain_body = to_plain_text(note_content).strip()
    headings = extract_html_headings(note_content)
    stub_sub_nodes = [b for b in sub_nodes if is_stub_or_directive(b.get("content") or "")]
    is_outline_or_dir = is_stub_or_directive(plain_body) or is_heading_only_outline(note_content, headings)

    # Branch 1: Stub child MicroBlocks needing elaboration when note body lacks prose
    if stub_sub_nodes and (not plain_body or is_outline_or_dir):
        seen: set[str] = set()
        targets = []
        for candidate in [*(b.get("title") or "" for b in stub_sub_nodes), *headings]:
            c = candidate.strip()
            if c and c.lower() not in seen:
                seen.add(c.lower())
                targets.append(c)
        if targets:
            return await _elaborate_or_suggest(
                note_title, targets, note_content, stub_sub_nodes,
                f"Found unelaborated concept(s) ({', '.join(targets)}) with empty note prose. Use 'Research & Generate' to pull grounded definitions from reputable sources.",
            )

    # Branch 2: Note body itself is a directive or heading-only outline (no images)
    if plain_body and not image_paths and is_outline_or_dir:
        targets = list(headings) or ([note_title.strip()] if _is_meaningful_topic(note_title) else [])
        msg = (
            f"Detected headings/prompt for {', '.join(targets)}. Click 'Research & Generate' to synthesize verified explanations."
            if targets
            else "Detected a request to generate content, but this note has no named Topic or heading yet. Give the note a Topic title or add headings, then click 'Research & Generate'."
        )
        return await _elaborate_or_suggest(note_title, targets, note_content, stub_sub_nodes, msg)

    # Branch 3: Empty note body and no images
    if not plain_body and not image_paths:
        if sub_nodes:
            cross_edges = await _propose_cross_topic_edges(ExtractionResult(nodes=_blocks_to_schemas(sub_nodes), edges=[]), note_title)
            added = await graph_service.add_to_staging(cross_edges, source="extraction") if cross_edges else 0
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

    # Branch 4: Standard multimodal extraction + cross-topic linking
    extracted = await extraction_service.extract_components(note_title, note_content, image_paths)
    staging_items = _package_staging_items(extracted, note_title) + await _propose_cross_topic_edges(extracted, note_title)
    added = await graph_service.add_to_staging(staging_items, source="extraction") if staging_items else 0

    if added > 0:
        return {"status": "success", "message": f"Consolidation complete. Added {added} new suggestion(s) to the Staging Inbox.", "total_extracted": len(staging_items), "added_to_staging": added, "suggested_headings": headings}
    if staging_items:
        return {"status": "empty", "message": f"Analyzed {len(staging_items)} extracted item(s), all already present in Staging Inbox or your live graph.", "total_extracted": len(staging_items), "added_to_staging": 0, "suggested_headings": headings}
    return {
        "status": "empty",
        "message": "No new atomic concepts were extracted from this text. Add more detail/examples or try 'Research & Generate'.",
        "total_extracted": 0,
        "added_to_staging": 0,
        "suggested_headings": headings or ([note_title.strip()] if _is_meaningful_topic(note_title) else []),
    }


async def consolidate_all_notes() -> Dict[str, Any]:
    total_added, failed = 0, 0
    for note in await graph_service.get_all_notes():
        try:
            total_added += (await consolidate_note(note["id"])).get("added_to_staging", 0)
        except Exception as e:
            logger.warning("Failed to consolidate note %s: %s", note["id"], e)
            failed += 1
    return {"status": "success", "message": f"Consolidated all notes. Total added: {total_added}. Failed: {failed}.", "total_added": total_added, "failed": failed}
