from __future__ import annotations

import re
from typing import Any, Dict, List, Optional, Tuple

_RAW_SPECS = (
    ("ENABLES", "Enables", "enables", "is enabled by", "Causal / Dependency",
     "Prerequisite, cause, or mechanism that unlocks or drives the target.", "#22c55e", "solid", "triangle", False),
    ("EXTENDS", "Builds On", "builds on", "is extended by", "Evolution / Taxonomy",
     "Specializes, refines, generalizes, or improves upon an earlier idea.", "#06b6d4", "solid", "hollow-triangle", False),
    ("PART_OF", "Part Of", "is part of", "contains", "Compositional Structure",
     "Component, sub-step, or internal mechanism within the target.", "#8b5cf6", "solid", "diamond", False),
    ("EXEMPLIFIES", "Exemplifies", "exemplifies", "is illustrated by", "Grounding / Evidence",
     "Concrete instance, proof, code sample, or case study illustrating the target.", "#3b82f6", "dotted", "triangle", False),
    ("CONTRADICTS", "Challenges", "challenges", "is limited by", "Critical Tension",
     "Conflicts with, limits, inhibits, refutes, or trades off against the target.", "#ef4444", "dashed", "tee", False),
    ("ANALOGOUS_TO", "Works Like", "works like", "works like", "Cross-Domain Transfer",
     "Shares structural similarity or reasoning patterns across distinct topics.", "#a855f7", "dashed", "bidirectional", True),
    ("RELATES_TO", "Relates To", "relates to", "relates to", "Associative Bridge",
     "General conceptual connection (consider upgrading to a specific relation).", "#71717a", "dotted", "vee", True),
)

_KEYS = ("key", "label", "verbal", "inverseVerbal", "category", "description", "color", "style", "arrowShape", "symmetric")
CANONICAL_PREDICATE_ORDER: List[str] = [s[0] for s in _RAW_SPECS]
PREDICATE_SPECS: Dict[str, Dict[str, Any]] = {s[0]: dict(zip(_KEYS, s)) for s in _RAW_SPECS}
ALLOWED_PREDICATES = set(CANONICAL_PREDICATE_ORDER)

_ACTIVE_WORDS: Dict[str, Tuple[str, ...]] = {
    "ENABLES": ("ENABLES", "ENABLE", "CAUSES", "CAUSE", "LEADS_TO", "TRIGGERS", "FACILITATES", "UNLOCKS",
                "DRIVES", "PRODUCES", "GENERATES", "PREREQUISITE_FOR", "IS_PREREQUISITE_FOR",
                "SUPPORTS", "POWERS", "GUIDES", "COMPUTES", "OPTIMIZES"),
    "EXTENDS": ("EXTENDS", "EXTEND", "BUILDS_ON", "IMPROVES", "IMPROVES_ON", "SPECIALIZES", "GENERALIZES",
                "REFINES", "IS_A", "IS_TYPE_OF", "SUBCLASS_OF", "DERIVES_FROM", "EVOLVES_FROM"),
    "PART_OF": ("PART_OF", "IS_PART_OF", "COMPONENT_OF", "BELONGS_TO", "STEP_IN", "MECHANISM_OF",
                "USED_IN", "USED_BY", "COMPOSES", "MEMBER_OF"),
    "EXEMPLIFIES": ("EXEMPLIFIES", "EXEMPLIFY", "ILLUSTRATES", "DEMONSTRATES", "INSTANCE_OF",
                    "CASE_OF", "PROVES", "SHOWS", "EVIDENCE_FOR"),
    "CONTRADICTS": ("CONTRADICTS", "CONTRADICT", "CHALLENGES", "CONFLICTS_WITH", "LIMITS", "INHIBITS",
                    "PREVENTS", "REFUTES", "OPPOSES", "MITIGATES", "CIRCUMVENTS", "TRADE_OFF_WITH", "CONTRASTS_WITH"),
    "ANALOGOUS_TO": ("ANALOGOUS_TO", "WORKS_LIKE", "SIMILAR_TO", "MIRRORS", "PARALLELS", "CORRESPONDS_TO", "RESEMBLES"),
    "RELATES_TO": ("RELATES_TO", "CONNECTED_TO", "ASSOCIATED_WITH", "MENTIONS", "LINKS_TO"),
}
_VERBAL_OVERRIDES = {"IS_TYPE_OF": "is a type of", "TRADE_OFF_WITH": "trades off with", "CONNECTED_TO": "connects with"}

_ACTIVE_ALIASES: Dict[str, Tuple[str, Optional[str]]] = {
    tok: (pred, None if tok == pred else _VERBAL_OVERRIDES.get(tok, tok.lower().replace("_", " ")))
    for pred, toks in _ACTIVE_WORDS.items()
    for tok in toks
}

_PASSIVE_WORDS: Dict[str, Tuple[str, ...]] = {
    "ENABLES": ("ENABLED_BY", "IS_ENABLED_BY", "REQUIRES", "DEPENDS_ON", "IS_DEPENDENT_ON",
                "CAUSED_BY", "TRIGGERED_BY", "SUPPORTED_BY", "UNLOCKED_BY", "DRIVEN_BY", "POWERS_BY"),
    "EXTENDS": ("EXTENDED_BY", "IS_EXTENDED_BY", "SPECIALIZED_BY", "IMPROVED_BY"),
    "PART_OF": ("CONTAINS", "HAS_PART", "HAS_COMPONENT", "COMPOSED_OF", "CONSISTS_OF", "INCLUDES"),
    "EXEMPLIFIES": ("ILLUSTRATED_BY", "IS_ILLUSTRATED_BY", "EXEMPLIFIED_BY", "HAS_EXAMPLE", "DEMONSTRATED_BY"),
    "CONTRADICTS": ("CONTRADICTED_BY", "LIMITED_BY", "IS_LIMITED_BY", "INHIBITED_BY",
                    "PREVENTED_BY", "REFUTED_BY", "CHALLENGED_BY"),
}
_PASSIVE_ALIASES: Dict[str, str] = {tok: pred for pred, toks in _PASSIVE_WORDS.items() for tok in toks}

_PHRASE_RULES = (
    ("CONTRADICTS", re.compile(r"\b(?:contradict|conflict|limit|inhibit|prevent|refut|challeng|oppos|mitigat|circumvent|trade|hurt|weaken)"), None),
    ("ANALOGOUS_TO", re.compile(r"\b(?:analog|similar|like\b|mirror|parallel|resembl)"), False),
    ("EXEMPLIFIES", re.compile(r"\b(?:exemplif|illustrat|demonstrat|example|instance|prov(?:e|es)|show(?:s|n)?\b)"), None),
    ("PART_OF", re.compile(r"\b(?:part of|component|belongs? to|step in|inside|consists? of|contains?|composed of|includes?)"),
     re.compile(r"\b(?:contains?|consists? of|composed of|includes?|has part)")),
    ("EXTENDS", re.compile(r"\b(?:extend|build|specializ|generaliz|refin|improv|type of|kind of|is a\b|subclass|deriv|evolv)"), None),
    ("ENABLES", re.compile(r"\b(?:enabl|caus|trigger|driv|unlock|requir|depend|support|lead|produc|generat|power|stabiliz|help|allow|guid|comput|optimiz)"),
     re.compile(r"\b(?:requir|depend)")),
)
_PASSIVE_BY_RE = re.compile(r"\bby\b")
_PASSIVE_AUX_RE = re.compile(r"\b(?:is|are|was|were)\b|ed\s+by\b")


def get_default_verbal_label(predicate: str) -> str:
    spec = PREDICATE_SPECS.get((predicate or "").upper())
    return spec["verbal"] if spec else "relates to"


def _infer_canonical_from_phrase(phrase: str) -> Tuple[str, bool]:
    low = (phrase or "").strip().lower()
    if not low:
        return "RELATES_TO", False
    passive = bool(_PASSIVE_BY_RE.search(low) and _PASSIVE_AUX_RE.search(low))
    for pred, pattern, inv_rule in _PHRASE_RULES:
        if pattern.search(low):
            if inv_rule is False:
                return pred, False
            return pred, (passive or bool(inv_rule.search(low))) if inv_rule else passive
    return "RELATES_TO", False


def normalize_edge_semantics(
    raw_predicate: str,
    source_id: str = "",
    target_id: str = "",
    verbal_label: Optional[str] = None,
    flip_on_passive: bool = False,
) -> Dict[str, Any]:
    raw_clean = (raw_predicate or "").strip()
    token = re.sub(r"[^a-zA-Z0-9]+", "_", raw_clean).strip("_").upper()
    explicit = (verbal_label or "").strip()
    out_src, out_tgt = source_id, target_id
    norm_from: Optional[str] = None
    needs_review = False
    was_flipped = False

    if token in _ACTIVE_ALIASES:
        canonical, alias_v = _ACTIVE_ALIASES[token]
        if token not in ALLOWED_PREDICATES:
            norm_from = raw_clean
        verbal = explicit or alias_v or get_default_verbal_label(canonical)
    else:
        if token in _PASSIVE_ALIASES:
            canonical, passive = _PASSIVE_ALIASES[token], True
            norm_from = raw_clean
        else:
            canonical, passive = _infer_canonical_from_phrase(raw_clean)
            norm_from = raw_clean or None

        if passive and flip_on_passive and out_src and out_tgt:
            out_src, out_tgt = out_tgt, out_src
            was_flipped = True
        elif passive:
            needs_review = True

        human = re.sub(r"_+", " ", raw_clean).strip().lower() if raw_clean and token not in _PASSIVE_ALIASES else ""
        fallback = human if human and not (passive and was_flipped) and len(human.split()) <= 5 else get_default_verbal_label(canonical)
        verbal = explicit or (get_default_verbal_label(canonical) if token in _PASSIVE_ALIASES else fallback)

    return {
        "predicate": canonical,
        "source_id": out_src,
        "target_id": out_tgt,
        "verbalLabel": verbal[:48].lower(),
        "normalizedFrom": norm_from,
        "needsDirectionReview": needs_review,
        "wasFlipped": was_flipped,
    }
