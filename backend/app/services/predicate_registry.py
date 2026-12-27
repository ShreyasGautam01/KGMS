"""
Canonical Cognitive Predicate Registry & Normalization Engine.

Implements a Three-Layer Relationship Architecture grounded in:
- Novakian Meaningful Learning (expressive verbal linking phrases / propositions)
- Cognitive Load Theory (bounded 7-primitive core avoiding legend fatigue)
- Dual Coding Theory (paired visual stroke, color, and arrowhead markers)
- Directional Decoupling (canonical active storage + passive UI projection)
"""
from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple


CANONICAL_PREDICATE_ORDER: List[str] = [
    "ENABLES",
    "EXTENDS",
    "PART_OF",
    "EXEMPLIFIES",
    "CONTRADICTS",
    "ANALOGOUS_TO",
    "RELATES_TO",
]

PREDICATE_SPECS: Dict[str, Dict[str, Any]] = {
    "ENABLES": {
        "key": "ENABLES",
        "label": "Enables",
        "verbal": "enables",
        "inverseVerbal": "is enabled by",
        "category": "Causal / Dependency",
        "description": "Prerequisite, cause, or mechanism that unlocks or drives the target.",
        "color": "#22c55e",
        "style": "solid",
        "arrowShape": "triangle",
        "symmetric": False,
    },
    "EXTENDS": {
        "key": "EXTENDS",
        "label": "Builds On",
        "verbal": "builds on",
        "inverseVerbal": "is extended by",
        "category": "Evolution / Taxonomy",
        "description": "Specializes, refines, generalizes, or improves upon an earlier idea.",
        "color": "#06b6d4",
        "style": "solid",
        "arrowShape": "hollow-triangle",
        "symmetric": False,
    },
    "PART_OF": {
        "key": "PART_OF",
        "label": "Part Of",
        "verbal": "is part of",
        "inverseVerbal": "contains",
        "category": "Compositional Structure",
        "description": "Component, sub-step, or internal mechanism within the target.",
        "color": "#8b5cf6",
        "style": "solid",
        "arrowShape": "diamond",
        "symmetric": False,
    },
    "EXEMPLIFIES": {
        "key": "EXEMPLIFIES",
        "label": "Exemplifies",
        "verbal": "exemplifies",
        "inverseVerbal": "is illustrated by",
        "category": "Grounding / Evidence",
        "description": "Concrete instance, proof, code sample, or case study illustrating the target.",
        "color": "#3b82f6",
        "style": "dotted",
        "arrowShape": "triangle",
        "symmetric": False,
    },
    "CONTRADICTS": {
        "key": "CONTRADICTS",
        "label": "Challenges",
        "verbal": "challenges",
        "inverseVerbal": "is limited by",
        "category": "Critical Tension",
        "description": "Conflicts with, limits, inhibits, refutes, or trades off against the target.",
        "color": "#ef4444",
        "style": "dashed",
        "arrowShape": "tee",
        "symmetric": False,
    },
    "ANALOGOUS_TO": {
        "key": "ANALOGOUS_TO",
        "label": "Works Like",
        "verbal": "works like",
        "inverseVerbal": "works like",
        "category": "Cross-Domain Transfer",
        "description": "Shares structural similarity or reasoning patterns across distinct topics.",
        "color": "#a855f7",
        "style": "dashed",
        "arrowShape": "bidirectional",
        "symmetric": True,
    },
    "RELATES_TO": {
        "key": "RELATES_TO",
        "label": "Relates To",
        "verbal": "relates to",
        "inverseVerbal": "relates to",
        "category": "Associative Bridge",
        "description": "General conceptual connection (consider upgrading to a specific relation).",
        "color": "#71717a",
        "style": "dotted",
        "arrowShape": "vee",
        "symmetric": True,
    },
}

ALLOWED_PREDICATES = set(CANONICAL_PREDICATE_ORDER)


# Active aliases (normalized upper-snake token -> (canonical_predicate, optional_verbal_override))
_ACTIVE_ALIASES: Dict[str, Tuple[str, Optional[str]]] = {
    # ENABLES
    "ENABLES": ("ENABLES", None),
    "ENABLE": ("ENABLES", "enables"),
    "CAUSES": ("ENABLES", "causes"),
    "CAUSE": ("ENABLES", "causes"),
    "LEADS_TO": ("ENABLES", "leads to"),
    "TRIGGERS": ("ENABLES", "triggers"),
    "FACILITATES": ("ENABLES", "facilitates"),
    "UNLOCKS": ("ENABLES", "unlocks"),
    "DRIVES": ("ENABLES", "drives"),
    "PRODUCES": ("ENABLES", "produces"),
    "GENERATES": ("ENABLES", "generates"),
    "PREREQUISITE_FOR": ("ENABLES", "prerequisite for"),
    "IS_PREREQUISITE_FOR": ("ENABLES", "is prerequisite for"),
    "SUPPORTS": ("ENABLES", "supports"),
    "POWERS": ("ENABLES", "powers"),
    "GUIDES": ("ENABLES", "guides"),
    "COMPUTES": ("ENABLES", "computes"),
    "OPTIMIZES": ("ENABLES", "optimizes"),
    # EXTENDS
    "EXTENDS": ("EXTENDS", None),
    "EXTEND": ("EXTENDS", "extends"),
    "BUILDS_ON": ("EXTENDS", "builds on"),
    "IMPROVES": ("EXTENDS", "improves"),
    "IMPROVES_ON": ("EXTENDS", "improves on"),
    "SPECIALIZES": ("EXTENDS", "specializes"),
    "GENERALIZES": ("EXTENDS", "generalizes"),
    "REFINES": ("EXTENDS", "refines"),
    "IS_A": ("EXTENDS", "is a"),
    "IS_TYPE_OF": ("EXTENDS", "is a type of"),
    "SUBCLASS_OF": ("EXTENDS", "subclass of"),
    "DERIVES_FROM": ("EXTENDS", "derives from"),
    "EVOLVES_FROM": ("EXTENDS", "evolves from"),
    # PART_OF
    "PART_OF": ("PART_OF", None),
    "IS_PART_OF": ("PART_OF", "is part of"),
    "COMPONENT_OF": ("PART_OF", "component of"),
    "BELONGS_TO": ("PART_OF", "belongs to"),
    "STEP_IN": ("PART_OF", "step in"),
    "MECHANISM_OF": ("PART_OF", "mechanism of"),
    "USED_IN": ("PART_OF", "used in"),
    "USED_BY": ("PART_OF", "used by"),
    "COMPOSES": ("PART_OF", "composes"),
    "MEMBER_OF": ("PART_OF", "member of"),
    # EXEMPLIFIES
    "EXEMPLIFIES": ("EXEMPLIFIES", None),
    "EXEMPLIFY": ("EXEMPLIFIES", "exemplifies"),
    "ILLUSTRATES": ("EXEMPLIFIES", "illustrates"),
    "DEMONSTRATES": ("EXEMPLIFIES", "demonstrates"),
    "INSTANCE_OF": ("EXEMPLIFIES", "instance of"),
    "CASE_OF": ("EXEMPLIFIES", "case of"),
    "PROVES": ("EXEMPLIFIES", "proves"),
    "SHOWS": ("EXEMPLIFIES", "shows"),
    "EVIDENCE_FOR": ("EXEMPLIFIES", "evidence for"),
    # CONTRADICTS
    "CONTRADICTS": ("CONTRADICTS", None),
    "CONTRADICT": ("CONTRADICTS", "contradicts"),
    "CHALLENGES": ("CONTRADICTS", "challenges"),
    "CONFLICTS_WITH": ("CONTRADICTS", "conflicts with"),
    "LIMITS": ("CONTRADICTS", "limits"),
    "INHIBITS": ("CONTRADICTS", "inhibits"),
    "PREVENTS": ("CONTRADICTS", "prevents"),
    "REFUTES": ("CONTRADICTS", "refutes"),
    "OPPOSES": ("CONTRADICTS", "opposes"),
    "MITIGATES": ("CONTRADICTS", "mitigates"),
    "CIRCUMVENTS": ("CONTRADICTS", "circumvents"),
    "TRADE_OFF_WITH": ("CONTRADICTS", "trades off with"),
    "CONTRASTS_WITH": ("CONTRADICTS", "contrasts with"),
    # ANALOGOUS_TO
    "ANALOGOUS_TO": ("ANALOGOUS_TO", None),
    "WORKS_LIKE": ("ANALOGOUS_TO", "works like"),
    "SIMILAR_TO": ("ANALOGOUS_TO", "similar to"),
    "MIRRORS": ("ANALOGOUS_TO", "mirrors"),
    "PARALLELS": ("ANALOGOUS_TO", "parallels"),
    "CORRESPONDS_TO": ("ANALOGOUS_TO", "corresponds to"),
    "RESEMBLES": ("ANALOGOUS_TO", "resembles"),
    # RELATES_TO
    "RELATES_TO": ("RELATES_TO", None),
    "CONNECTED_TO": ("RELATES_TO", "connects with"),
    "ASSOCIATED_WITH": ("RELATES_TO", "associated with"),
    "MENTIONS": ("RELATES_TO", "mentions"),
    "LINKS_TO": ("RELATES_TO", "links to"),
}

# Passive / inverse aliases: token -> (canonical_predicate, passive_verbal_note)
_PASSIVE_ALIASES: Dict[str, str] = {
    "ENABLED_BY": "ENABLES",
    "IS_ENABLED_BY": "ENABLES",
    "REQUIRES": "ENABLES",
    "DEPENDS_ON": "ENABLES",
    "IS_DEPENDENT_ON": "ENABLES",
    "CAUSED_BY": "ENABLES",
    "TRIGGERED_BY": "ENABLES",
    "SUPPORTED_BY": "ENABLES",
    "UNLOCKED_BY": "ENABLES",
    "DRIVEN_BY": "ENABLES",
    "POWERS_BY": "ENABLES",
    "EXTENDED_BY": "EXTENDS",
    "IS_EXTENDED_BY": "EXTENDS",
    "SPECIALIZED_BY": "EXTENDS",
    "IMPROVED_BY": "EXTENDS",
    "CONTAINS": "PART_OF",
    "HAS_PART": "PART_OF",
    "HAS_COMPONENT": "PART_OF",
    "COMPOSED_OF": "PART_OF",
    "CONSISTS_OF": "PART_OF",
    "INCLUDES": "PART_OF",
    "ILLUSTRATED_BY": "EXEMPLIFIES",
    "IS_ILLUSTRATED_BY": "EXEMPLIFIES",
    "EXEMPLIFIED_BY": "EXEMPLIFIES",
    "HAS_EXAMPLE": "EXEMPLIFIES",
    "DEMONSTRATED_BY": "EXEMPLIFIES",
    "CONTRADICTED_BY": "CONTRADICTS",
    "LIMITED_BY": "CONTRADICTS",
    "IS_LIMITED_BY": "CONTRADICTS",
    "INHIBITED_BY": "CONTRADICTS",
    "PREVENTED_BY": "CONTRADICTS",
    "REFUTED_BY": "CONTRADICTS",
    "CHALLENGED_BY": "CONTRADICTS",
}


def get_default_verbal_label(predicate: str) -> str:
    spec = PREDICATE_SPECS.get((predicate or "").upper())
    return spec["verbal"] if spec else "relates to"


def _infer_canonical_from_phrase(phrase: str) -> Tuple[str, bool]:
    """
    Infers the best canonical predicate and passive flag for arbitrary user linking phrases.
    Example: 'stabilizes training of' -> ('ENABLES', False), 'is computed by' -> ('ENABLES', True).
    """
    low = (phrase or "").strip().lower()
    if not low:
        return "RELATES_TO", False

    passive = bool(re.search(r"\bby\b", low) and re.search(r"\b(?:is|are|was|were)\b|ed\s+by\b", low))
    if re.search(r"\b(?:contradict|conflict|limit|inhibit|prevent|refut|challeng|oppos|mitigat|circumvent|trade|hurt|weaken)", low):
        return "CONTRADICTS", passive
    if re.search(r"\b(?:analog|similar|like\b|mirror|parallel|resembl)", low):
        return "ANALOGOUS_TO", False
    if re.search(r"\b(?:exemplif|illustrat|demonstrat|example|instance|prov(?:e|es)|show(?:s|n)?\b)", low):
        return "EXEMPLIFIES", passive
    if re.search(r"\b(?:part of|component|belongs? to|step in|inside|consists? of|contains?|composed of|includes?)", low):
        is_inv = bool(re.search(r"\b(?:contains?|consists? of|composed of|includes?|has part)", low))
        return "PART_OF", is_inv
    if re.search(r"\b(?:extend|build|specializ|generaliz|refin|improv|type of|kind of|is a\b|subclass|deriv|evolv)", low):
        return "EXTENDS", passive
    if re.search(r"\b(?:enabl|caus|trigger|driv|unlock|requir|depend|support|lead|produc|generat|power|stabiliz|help|allow|guid|comput|optimiz)", low):
        is_inv = passive or bool(re.search(r"\b(?:requir|depend)", low))
        return "ENABLES", is_inv
    return "RELATES_TO", False


def normalize_edge_semantics(
    raw_predicate: str,
    source_id: str = "",
    target_id: str = "",
    verbal_label: Optional[str] = None,
    flip_on_passive: bool = False,
) -> Dict[str, Any]:
    """
    Normalizes an arbitrary LLM or user predicate/phrase into:
    - predicate: canonical Neo4j relationship type in ALLOWED_PREDICATES
    - source_id / target_id: optionally swapped when flip_on_passive=True and passive/inverse
    - verbalLabel: clean lowercase Novakian linking phrase (1-4 words)
    - normalizedFrom: original raw predicate if mapped/repaired (else None)
    - needsDirectionReview: True if AI emitted a passive/inverse tag that was repaired in place
    """
    raw_clean = (raw_predicate or "").strip()
    token = re.sub(r"[^a-zA-Z0-9]+", "_", raw_clean).strip("_").upper()

    explicit_verbal = (verbal_label or "").strip()
    out_src, out_tgt = source_id, target_id
    normalized_from: Optional[str] = None
    needs_review = False
    was_flipped = False

    if token in _ACTIVE_ALIASES:
        canonical, alias_verbal = _ACTIVE_ALIASES[token]
        if token not in ALLOWED_PREDICATES:
            normalized_from = raw_clean
        resolved_verbal = explicit_verbal or alias_verbal or get_default_verbal_label(canonical)
    elif token in _PASSIVE_ALIASES:
        canonical = _PASSIVE_ALIASES[token]
        normalized_from = raw_clean
        if flip_on_passive and out_src and out_tgt:
            out_src, out_tgt = out_tgt, out_src
            was_flipped = True
            resolved_verbal = explicit_verbal or get_default_verbal_label(canonical)
        else:
            needs_review = True
            resolved_verbal = explicit_verbal or get_default_verbal_label(canonical)
    else:
        canonical, is_passive = _infer_canonical_from_phrase(raw_clean)
        normalized_from = raw_clean or None
        if is_passive and flip_on_passive and out_src and out_tgt:
            out_src, out_tgt = out_tgt, out_src
            was_flipped = True
            resolved_verbal = explicit_verbal or get_default_verbal_label(canonical)
        else:
            if is_passive:
                needs_review = True
            # Keep natural custom verbal phrase if user typed human words
            human_phrase = re.sub(r"_+", " ", raw_clean).strip().lower() if raw_clean else ""
            resolved_verbal = explicit_verbal or (
                human_phrase if human_phrase and len(human_phrase.split()) <= 5 else get_default_verbal_label(canonical)
            )

    return {
        "predicate": canonical,
        "source_id": out_src,
        "target_id": out_tgt,
        "verbalLabel": resolved_verbal.lower() if len(resolved_verbal) <= 48 else resolved_verbal[:48].lower(),
        "normalizedFrom": normalized_from,
        "needsDirectionReview": needs_review,
        "wasFlipped": was_flipped,
    }
