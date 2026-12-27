import os
import json
import base64
import logging
from typing import List, Dict, Any
from app.services.llm_router import run_llm_task
from app.services.predicate_registry import normalize_edge_semantics
from app.models.schemas import ExtractionResult, MicroBlockSchema, EdgeProposal, NodeType, EdgePredicate
from app.utils.text_utils import strip_llm_code_fences

logger = logging.getLogger("kgms.extraction")

SYSTEM_PROMPT = """
You are an expert cognitive pedagogical assistant (Justin Sung note-taking pedagogy).
Your goal is to parse note text (and optionally diagram details from uploaded images) and break it down into high-value, atomic concept blocks called "MicroBlocks" and identify relationships (edges) between them.

For each concept block, identify its type:
- Definition: Core definitions, explanations, or foundational concepts.
- Feature: Characteristics, properties, mechanisms, components, or attributes.
- Pro: Advantages, benefits, strengths, or arguments in favor.
- Con: Disadvantages, limitations, weaknesses, or arguments against.
- Example: Concrete use cases, code samples, instances, or illustrations.

Generate:
1. A unique string `id` using lowercase and underscores, e.g., 'svm_kernel_trick' or 'decision_tree_entropy'.
2. A short, descriptive `title` (2-4 words) for the block.
3. The concise `content` explaining the concept.

Also, detect directed relationships (edges) between these blocks using ONLY these 7 canonical predicates (strictly active voice: source acts on target; NEVER invent passive suffixes like ENABLED_BY):
- ENABLES: Source is a prerequisite for, enables, causes, drives, or unlocks Target.
- EXTENDS: Source builds on, specializes, generalizes, improves upon, or is a subtype of Target.
- PART_OF: Source is a structural component, property, or sub-step belonging to Target.
- EXEMPLIFIES: Source is a concrete example, proof, or instance illustrating Target.
- CONTRADICTS: Source conflicts with, limits, inhibits, refutes, or trades off against Target.
- ANALOGOUS_TO: Source shares a structural analogy with Target across domains.
- RELATES_TO: General conceptual association (use only when none of the 6 above fit).

For each edge, also provide:
- `verbalLabel`: concise 1-4 lowercase words reading naturally in English (`"[source] <verbalLabel> [target]"`), e.g., `"drives step updates in"`, `"specializes"`, `"circumvents"`.
- `rationale`: 1 short sentence explaining why the relationship holds.

You must respond ONLY with a raw JSON object containing "nodes" and "edges" matching this structure:
{
  "nodes": [
    {"id": "node_id", "type": "Definition", "title": "Node Title", "content": "Node content..."},
    ...
  ],
  "edges": [
    {"source_id": "node_id_1", "target_id": "node_id_2", "predicate": "ENABLES", "verbalLabel": "enables", "rationale": "Concept 1 provides the foundation needed by Concept 2.", "confidence": 0.9},
    ...
  ]
}
Do not include any markdown styling like ```json or explanation text. Only output the JSON object.
"""

def encode_image(image_path: str) -> str:
    """Encode local image file to base64."""
    try:
        with open(image_path, "rb") as image_file:
            return base64.b64encode(image_file.read()).decode('utf-8')
    except Exception as e:
        logger.error(f"Failed to encode image {image_path}: {e}")
        return ""

async def extract_components(note_title: str, note_content: str, image_paths: List[str] = None) -> ExtractionResult:
    """
    Extracts nodes and edges from raw note content and optional images using LLM.
    """
    prompt = f"Note Title: {note_title}\n\nNote Content:\n{note_content}\n"
    
    messages = [
        {"role": "system", "content": SYSTEM_PROMPT}
    ]

    # Handle multi-modal vision parsing if images are present
    if image_paths and len(image_paths) > 0:
        content_list = [{"type": "text", "text": prompt}]
        for path in image_paths:
            if os.path.exists(path):
                base64_img = encode_image(path)
                if base64_img:
                    ext = os.path.splitext(path)[1].lower().replace(".", "")
                    mime = f"image/{ext}" if ext in ["png", "jpg", "jpeg", "webp"] else "image/jpeg"
                    content_list.append({
                        "type": "image_url",
                        "image_url": {
                            "url": f"data:{mime};base64,{base64_img}"
                        }
                    })
        
        messages.append({"role": "user", "content": content_list})
        task_name = "parse_image" # Force using vision-capable model (Gemini)
    else:
        messages.append({"role": "user", "content": prompt})
        task_name = "extract_components"

    try:
        response_text = await run_llm_task(
            task_name=task_name,
            messages=messages,
            response_format={"type": "json_object"}
        )
        
        # Clean up any accidental markdown block styling
        cleaned_text = strip_llm_code_fences(response_text)

        data = json.loads(cleaned_text)
        
        # Parse into Pydantic model
        nodes = []
        for n in data.get("nodes", []):
            try:
                # Ensure valid type enum
                ntype = NodeType(n.get("type"))
            except ValueError:
                ntype = NodeType.DEFINITION # fallback
                
            nodes.append(MicroBlockSchema(
                id=n.get("id"),
                type=ntype,
                title=n.get("title") or n.get("id").replace("_", " ").title(),
                content=n.get("content", "")
            ))
            
        edges = []
        for e in data.get("edges", []):
            src_id = e.get("source_id")
            tgt_id = e.get("target_id")
            if not src_id or not tgt_id or src_id == tgt_id:
                continue
            norm = normalize_edge_semantics(
                raw_predicate=e.get("predicate", ""),
                source_id=src_id,
                target_id=tgt_id,
                verbal_label=e.get("verbalLabel"),
                flip_on_passive=True,
            )
            edges.append(EdgeProposal(
                source_id=norm["source_id"],
                target_id=norm["target_id"],
                predicate=EdgePredicate(norm["predicate"]),
                confidence=float(e.get("confidence") or 1.0),
                verbalLabel=norm["verbalLabel"],
                rationale=(e.get("rationale") or "").strip() or None,
            ))
            
        return ExtractionResult(nodes=nodes, edges=edges)

    except Exception as e:
        logger.error(f"Consolidation extraction failed: {e}")
        # Return empty result rather than crashing
        return ExtractionResult(nodes=[], edges=[])

async def propose_global_connections(new_node: Dict[str, Any], candidate_nodes: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """
    Asks the LLM if any relationships exist between a new concept and similar existing ones.
    """
    if not candidate_nodes:
        return []

    # Prompt format
    prompt = f"New Concept to Connect:\n"
    prompt += f"ID: {new_node['id']}\nType: {new_node['type']}\nTitle: {new_node.get('title')}\nContent: {new_node['content']}\n\n"
    prompt += "Existing Concepts in the Graph:\n"
    for i, candidate in enumerate(candidate_nodes):
        prompt += f"Candidate [{i}]:\n"
        prompt += f"  ID: {candidate['id']}\n"
        prompt += f"  Type: {candidate['type']}\n"
        prompt += f"  Title: {candidate.get('title')}\n"
        prompt += f"  Content: {candidate['content']}\n\n"

    prompt += """Analyze if the new concept is connected to any of the existing candidates.
IMPORTANT DIRECTION RULE: Edges are strictly active-voice (`source_id` acts on `target_id`).
For example, if Concept X provides a prerequisite or mathematical tool used by Algorithm Y, output:
  {"source_id": "concept_x", "target_id": "algorithm_y", "predicate": "ENABLES", "verbalLabel": "enables", ...}
NEVER emit passive `_BY` suffixes such as `ENABLED_BY` or `LIMITED_BY`. Use ONLY these 7 predicates:
- ENABLES: Source enables, causes, unlocks, or is a prerequisite for Target.
- EXTENDS: Source builds on, specializes, refines, or improves upon Target.
- PART_OF: Source is a component or internal mechanism of Target.
- EXEMPLIFIES: Source is a concrete example, evidence, or instance of Target.
- CONTRADICTS: Source challenges, limits, contradicts, or trades off against Target.
- ANALOGOUS_TO: Source shares a structural analogy with Target across domains.
- RELATES_TO: General conceptual association (use only when none of the 6 above fit).

Respond ONLY with a JSON object `{"edges": [...]}` (or empty `{"edges": []}`):
{
  "edges": [
    {
      "source_id": "...",
      "target_id": "...",
      "predicate": "ENABLES",
      "verbalLabel": "gives optimization direction for",
      "rationale": "One short sentence explaining the proposition.",
      "confidence": 0.85
    }
  ]
}
Do not include any markdown format or explanation text.
"""

    messages = [
        {
            "role": "system",
            "content": "You are a logical knowledge graph editor. You output valid active-voice JSON edge arrays using only allowed canonical predicates."
        },
        {"role": "user", "content": prompt}
    ]

    try:
        response_text = await run_llm_task(
            task_name="classify_node", # Fast Groq-oriented task
            messages=messages,
            response_format={"type": "json_object"}
        )
        
        cleaned_text = strip_llm_code_fences(response_text)

        parsed = json.loads(cleaned_text)
        raw_edges = parsed
        if isinstance(parsed, dict):
            raw_edges = parsed.get("edges") or parsed.get("connections") or []
        if not isinstance(raw_edges, list):
            return []

        valid_candidate_ids = {new_node["id"]} | {c["id"] for c in candidate_nodes if c.get("id")}
        validated = []
        for e in raw_edges:
            if not isinstance(e, dict):
                continue
            src_id = e.get("source_id")
            tgt_id = e.get("target_id")
            if (
                not src_id
                or not tgt_id
                or src_id == tgt_id
                or src_id not in valid_candidate_ids
                or tgt_id not in valid_candidate_ids
            ):
                continue
            norm = normalize_edge_semantics(
                raw_predicate=e.get("predicate", ""),
                source_id=src_id,
                target_id=tgt_id,
                verbal_label=e.get("verbalLabel"),
                flip_on_passive=True,
            )
            validated.append({
                "source_id": norm["source_id"],
                "target_id": norm["target_id"],
                "predicate": norm["predicate"],
                "verbalLabel": norm["verbalLabel"],
                "rationale": (e.get("rationale") or "").strip(),
                "confidence": float(e.get("confidence") or 0.8),
            })

        return validated
    except Exception as e:
        logger.error(f"Global connection proposal failed: {e}")
        return []
