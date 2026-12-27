"""
Trusted-Source Knowledge Generation Service.

Discovers authoritative academic, institutional, official-documentation,
and reference sources for note headings, verifies domain trust and URL safety,
and synthesizes grounded study notes + MicroBlocks + relationships using the
attached AI (Gemini / Groq via llm_router).
"""
import asyncio
import ipaddress
import json
import logging
import re
import socket
import xml.etree.ElementTree as ET
from html import unescape
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlparse

import httpx

from app.config import settings
from app.models.schemas import (
    EdgePredicate,
    EdgeProposal,
    ExtractionResult,
    MicroBlockSchema,
    NodeType,
)
from app.services import consolidation_service, graph_service
from app.services.predicate_registry import normalize_edge_semantics
from app.services.llm_router import run_llm_task
from app.utils.text_utils import to_plain_text, strip_llm_code_fences

logger = logging.getLogger("kgms.trusted_knowledge")

HTTP_HEADERS = {
    "User-Agent": "KGMS-KnowledgeGraph/1.0 (https://localhost; personal-learning-tool)"
}

PEER_REVIEWED_DOMAINS = {
    "arxiv.org",
    "doi.org",
    "dx.doi.org",
    "pubmed.ncbi.nlm.nih.gov",
    "pmc.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov",
    "nature.com",
    "science.org",
    "ieee.org",
    "ieeexplore.ieee.org",
    "acm.org",
    "dl.acm.org",
    "jmlr.org",
    "proceedings.mlr.press",
    "neurips.cc",
    "papers.nips.cc",
    "openreview.net",
    "springer.com",
    "link.springer.com",
    "sciencedirect.com",
    "academic.oup.com",
    "cell.com",
    "thelancet.com",
    "nejm.org",
    "jstor.org",
    "semanticscholar.org",
    "openalex.org",
    "aclweb.org",
    "aclanthology.org",
}

INSTITUTIONAL_DOMAINS = {
    "plato.stanford.edu",
    "stanford.edu",
    "mitpress.mit.edu",
    "ocw.mit.edu",
    "openstax.org",
    "who.int",
    "nih.gov",
    "nasa.gov",
    "nist.gov",
    "w3.org",
    "rfc-editor.org",
    "developer.mozilla.org",
    "docs.python.org",
    "scikit-learn.org",
    "pytorch.org",
    "tensorflow.org",
    "react.dev",
    "kubernetes.io",
    "postgresql.org",
    "neo4j.com",
}

REFERENCE_DOMAINS = {
    "en.wikipedia.org",
    "wikipedia.org",
    "britannica.com",
    "khanacademy.org",
    "scholarpedia.org",
}

TRUST_RANK = {
    "PEER_REVIEWED": 4,
    "INSTITUTIONAL": 3,
    "REFERENCE": 2,
    "USER_PROVIDED": 1,
    "UNVERIFIED": 0,
}


def _extract_domain(url_or_host: str) -> str:
    """Extracts normalized lowercase hostname without 'www.' prefix."""
    text = (url_or_host or "").strip()
    if "://" in text:
        host = urlparse(text).hostname or ""
    else:
        host = text.split("/")[0].split(":")[0]
    host = host.lower().strip(".")
    if host.startswith("www."):
        host = host[4:]
    return host


def classify_domain_trust(url_or_domain: str) -> str:
    """
    Classifies a URL or hostname into a verifiable trust tier.
    Matches exact reputable domains or institutional TLD suffixes (.edu, .gov, .ac.uk).
    """
    domain = _extract_domain(url_or_domain)
    if not domain:
        return "UNVERIFIED"

    for d in PEER_REVIEWED_DOMAINS:
        if domain == d or domain.endswith(f".{d}"):
            return "PEER_REVIEWED"

    if (
        domain.endswith(".edu")
        or domain.endswith(".gov")
        or domain.endswith(".ac.uk")
        or domain.endswith(".edu.au")
        or domain.endswith(".ac.in")
    ):
        return "INSTITUTIONAL"

    for d in INSTITUTIONAL_DOMAINS:
        if domain == d or domain.endswith(f".{d}"):
            return "INSTITUTIONAL"

    for d in REFERENCE_DOMAINS:
        if domain == d or domain.endswith(f".{d}"):
            return "REFERENCE"

    return "UNVERIFIED"


def _is_public_http_url(url: str) -> bool:
    """Validates HTTP(S) URL and blocks private/loopback/reserved IPs to prevent SSRF."""
    try:
        parsed = urlparse((url or "").strip())
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        host = parsed.hostname
        if host.lower() in ("localhost", "127.0.0.1", "::1"):
            return False
        infos = socket.getaddrinfo(host, None)
        for info in infos:
            ip_str = info[4][0]
            ip_obj = ipaddress.ip_address(ip_str.split("%")[0])
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_multicast
                or ip_obj.is_reserved
                or ip_obj.is_unspecified
            ):
                return False
        return True
    except Exception:
        return False


def _reconstruct_openalex_abstract(inv_index: Optional[Dict[str, List[int]]]) -> str:
    """Reconstructs plain-text abstract from OpenAlex inverted index format."""
    if not inv_index or not isinstance(inv_index, dict):
        return ""
    positions: List[tuple[int, str]] = []
    for word, idxs in inv_index.items():
        if isinstance(idxs, list):
            for idx in idxs:
                positions.append((idx, word))
    if not positions:
        return ""
    positions.sort(key=lambda x: x[0])
    return " ".join(w for _, w in positions)


def _build_search_query(topic_title: str, heading: str) -> str:
    clean_topic = re.sub(r"^untitled note(\s*\(\d+\))?$", "", (topic_title or "").strip(), flags=re.IGNORECASE).strip()
    clean_heading = (heading or "").strip()
    if not clean_topic or clean_topic.lower() in clean_heading.lower():
        return clean_heading
    return f"{clean_topic} {clean_heading}"


async def _fetch_openalex_sources(client: httpx.AsyncClient, query: str, limit: int = 2) -> List[Dict[str, Any]]:
    """Queries OpenAlex for high-citation peer-reviewed papers with abstracts."""
    url = "https://api.openalex.org/works"
    params = {
        "search": query,
        "filter": "has_abstract:true",
        "per-page": limit,
        "sort": "cited_by_count:desc",
    }
    try:
        resp = await client.get(url, params=params, timeout=8.0)
        if resp.status_code != 200:
            return []
        data = resp.json()
        out = []
        for work in data.get("results", []):
            abstract = _reconstruct_openalex_abstract(work.get("abstract_inverted_index"))
            if not abstract:
                continue
            loc = work.get("primary_location") or {}
            landing = loc.get("landing_page_url") or work.get("doi") or work.get("id") or ""
            if not landing:
                continue
            source_obj = loc.get("source") or {}
            venue = source_obj.get("display_name") or ""
            domain = _extract_domain(landing)
            trust_tier = classify_domain_trust(landing)
            if trust_tier == "UNVERIFIED":
                trust_tier = "PEER_REVIEWED"  # Indexed scholarly work in OpenAlex with DOI/citation metadata
            out.append({
                "title": work.get("title") or "Scholarly Work",
                "url": landing,
                "domain": domain or "openalex.org",
                "trustTier": trust_tier,
                "provider": "OpenAlex",
                "publishedYear": work.get("publication_year"),
                "citationCount": work.get("cited_by_count"),
                "venue": venue or None,
                "snippet": abstract[:650],
            })
        return out
    except Exception as e:
        logger.debug(f"OpenAlex fetch failed for '{query}': {e}")
        return []


async def _fetch_wikipedia_sources(client: httpx.AsyncClient, query: str, limit: int = 1) -> List[Dict[str, Any]]:
    """Queries Wikipedia Search + REST Summary API for vetted encyclopedic context."""
    search_url = "https://en.wikipedia.org/w/api.php"
    params = {
        "action": "query",
        "list": "search",
        "srsearch": query,
        "format": "json",
        "srlimit": limit,
    }
    try:
        s_resp = await client.get(search_url, params=params, timeout=6.0)
        if s_resp.status_code != 200:
            return []
        hits = s_resp.json().get("query", {}).get("search", [])
        out = []
        for hit in hits:
            page_title = hit.get("title")
            if not page_title:
                continue
            sum_url = f"https://en.wikipedia.org/api/rest_v1/page/summary/{quote(page_title.replace(' ', '_'))}"
            r_sum = await client.get(sum_url, timeout=6.0)
            if r_sum.status_code != 200:
                continue
            s_data = r_sum.json()
            extract = (s_data.get("extract") or "").strip()
            page_url = (
                s_data.get("content_urls", {}).get("desktop", {}).get("page")
                or f"https://en.wikipedia.org/wiki/{quote(page_title.replace(' ', '_'))}"
            )
            if not extract:
                continue
            out.append({
                "title": f"{page_title} — Wikipedia",
                "url": page_url,
                "domain": "en.wikipedia.org",
                "trustTier": "REFERENCE",
                "provider": "Wikipedia",
                "publishedYear": None,
                "citationCount": None,
                "venue": "Wikipedia Encyclopedia",
                "snippet": extract[:650],
            })
        return out
    except Exception as e:
        logger.debug(f"Wikipedia fetch failed for '{query}': {e}")
        return []


async def _fetch_arxiv_sources(client: httpx.AsyncClient, query: str, limit: int = 1) -> List[Dict[str, Any]]:
    """Opportunistically queries arXiv with a tight timeout for STEM preprints."""
    url = "https://export.arxiv.org/api/query"
    params = {"search_query": f"all:{query}", "max_results": limit}
    try:
        resp = await client.get(url, params=params, timeout=4.5)
        if resp.status_code != 200:
            return []
        xml_text = re.sub(r"<!DOCTYPE[^>]*>", "", resp.text, flags=re.IGNORECASE)
        root = ET.fromstring(xml_text)
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        out = []
        for entry in root.findall("atom:entry", ns):
            title_el = entry.find("atom:title", ns)
            summary_el = entry.find("atom:summary", ns)
            id_el = entry.find("atom:id", ns)
            pub_el = entry.find("atom:published", ns)
            title = " ".join((title_el.text or "").split()) if title_el is not None else ""
            summary = " ".join((summary_el.text or "").split()) if summary_el is not None else ""
            link = (id_el.text or "").strip() if id_el is not None else ""
            if not title or not summary or not link:
                continue
            year = None
            if pub_el is not None and pub_el.text and len(pub_el.text) >= 4 and pub_el.text[:4].isdigit():
                year = int(pub_el.text[:4])
            out.append({
                "title": title,
                "url": link,
                "domain": "arxiv.org",
                "trustTier": "PEER_REVIEWED",
                "provider": "arXiv",
                "publishedYear": year,
                "citationCount": None,
                "venue": "arXiv",
                "snippet": summary[:650],
            })
        return out
    except Exception as e:
        logger.debug(f"arXiv fetch skipped/failed for '{query}': {e}")
        return []


async def _fetch_gemini_grounded_sources(
    client: httpx.AsyncClient, query: str, strict_trusted_only: bool
) -> List[Dict[str, Any]]:
    """
    Opportunistically calls Gemini Google Search grounding when GEMINI_API_KEY is active.
    Degrades silently when quota/429 occurs so OpenAlex/Wikipedia remain reliable.
    """
    if not settings.GEMINI_API_KEY:
        return []
    url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={settings.GEMINI_API_KEY}"
    payload = {
        "contents": [{
            "parts": [{
                "text": f"Provide a concise authoritative factual summary for '{query}' citing academic, university (.edu), government (.gov), or official technical documentation."
            }]
        }],
        "tools": [{"google_search": {}}],
    }
    try:
        resp = await client.post(url, json=payload, timeout=9.0)
        if resp.status_code != 200:
            return []
        data = resp.json()
        cand = (data.get("candidates") or [{}])[0]
        text_parts = cand.get("content", {}).get("parts", [])
        summary_snippet = " ".join(p.get("text", "") for p in text_parts).strip()[:500]
        chunks = cand.get("groundingMetadata", {}).get("groundingChunks", [])
        out = []
        for ch in chunks:
            web = ch.get("web") or {}
            uri = web.get("uri") or ""
            title = web.get("title") or ""
            if not uri or not title:
                continue
            # Gemini Search grounding often exposes the target domain in `title`
            tier = classify_domain_trust(title)
            if tier == "UNVERIFIED":
                tier = classify_domain_trust(uri)
            if strict_trusted_only and tier == "UNVERIFIED":
                continue
            out.append({
                "title": title,
                "url": uri,
                "domain": _extract_domain(title) or _extract_domain(uri),
                "trustTier": tier if tier != "UNVERIFIED" else "REFERENCE",
                "provider": "Gemini Search",
                "publishedYear": None,
                "citationCount": None,
                "venue": None,
                "snippet": summary_snippet,
            })
        return out[:2]
    except Exception as e:
        logger.debug(f"Gemini grounding skipped for '{query}': {e}")
        return []


async def _fetch_custom_url(client: httpx.AsyncClient, url: str) -> Optional[Dict[str, Any]]:
    """SSRF-safe fetch of user-provided trusted URL."""
    clean_url = (url or "").strip()
    if not _is_public_http_url(clean_url):
        logger.warning(f"Rejected unsafe or non-public custom URL: {clean_url}")
        return None
    try:
        resp = await client.get(clean_url, timeout=7.0, follow_redirects=False)
        if resp.status_code >= 300 or "text" not in resp.headers.get("content-type", ""):
            return None
        html = resp.text[:60000]
        title_match = re.search(r"<title[^>]*>(.*?)</title>", html, re.IGNORECASE | re.DOTALL)
        page_title = unescape(" ".join(title_match.group(1).split())) if title_match else _extract_domain(clean_url)
        plain = to_plain_text(html)
        if not plain:
            return None
        tier = classify_domain_trust(clean_url)
        return {
            "title": page_title[:160],
            "url": clean_url,
            "domain": _extract_domain(clean_url),
            "trustTier": tier if tier != "UNVERIFIED" else "USER_PROVIDED",
            "provider": "User URL",
            "publishedYear": None,
            "citationCount": None,
            "venue": None,
            "snippet": plain[:800],
        }
    except Exception as e:
        logger.debug(f"Failed custom URL '{clean_url}': {e}")
        return None


async def discover_trusted_sources(
    topic_title: str,
    headings: List[str],
    strict_trusted_only: bool = True,
    include_wikipedia: bool = True,
    custom_urls: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """
    Retrieves and ranks verified reputable sources across headings.
    Returns {'sources': [...], 'heading_source_map': {heading: [source_ids]}}.
    """
    clean_headings = [h.strip() for h in headings if h and h.strip()][:6]
    if not clean_headings:
        clean_headings = [topic_title.strip() or "Overview"]

    async with httpx.AsyncClient(headers=HTTP_HEADERS) as client:
        # Run retrieval per heading concurrently
        async def gather_for_heading(h: str):
            async def _query_providers(query_str: str) -> List[Dict[str, Any]]:
                tasks = [
                    _fetch_openalex_sources(client, query_str, limit=2),
                    _fetch_arxiv_sources(client, query_str, limit=1),
                    _fetch_gemini_grounded_sources(client, query_str, strict_trusted_only=strict_trusted_only),
                ]
                if include_wikipedia:
                    tasks.append(_fetch_wikipedia_sources(client, query_str, limit=1))
                batches = await asyncio.gather(*tasks, return_exceptions=True)
                out: List[Dict[str, Any]] = []
                for b in batches:
                    if isinstance(b, list):
                        out.extend(b)
                return out

            q = _build_search_query(topic_title, h)
            collected = await _query_providers(q)
            if not collected and q.lower() != h.strip().lower():
                collected = await _query_providers(h.strip())
            return h, collected

        heading_tasks = [gather_for_heading(h) for h in clean_headings]
        custom_tasks = [_fetch_custom_url(client, u) for u in (custom_urls or [])[:5]]

        heading_results, custom_results = await asyncio.gather(
            asyncio.gather(*heading_tasks),
            asyncio.gather(*custom_tasks),
        )

    # Deduplicate by URL/title and rank by trust tier + citations
    merged_by_key: Dict[str, Dict[str, Any]] = {}
    heading_raw_keys: Dict[str, List[str]] = {h: [] for h in clean_headings}

    def _register(src: Dict[str, Any], h_name: Optional[str] = None):
        key = src["url"].rstrip("/").lower()
        if key not in merged_by_key:
            merged_by_key[key] = src
        if h_name and key not in heading_raw_keys[h_name]:
            heading_raw_keys[h_name].append(key)

    for c_src in custom_results:
        if c_src:
            _register(c_src)

    for h_name, items in heading_results:
        for src in items:
            if strict_trusted_only and src["trustTier"] == "UNVERIFIED":
                continue
            _register(src, h_name)

    ranked = sorted(
        merged_by_key.values(),
        key=lambda s: (
            TRUST_RANK.get(s["trustTier"], 0),
            s.get("citationCount") or 0,
        ),
        reverse=True,
    )[:12]

    key_to_id: Dict[str, str] = {}
    sources_out: List[Dict[str, Any]] = []
    for idx, src in enumerate(ranked, start=1):
        sid = f"S{idx}"
        key = src["url"].rstrip("/").lower()
        key_to_id[key] = sid
        sources_out.append({"id": sid, **src})

    heading_source_map: Dict[str, List[str]] = {}
    for h_name in clean_headings:
        sids = [key_to_id[k] for k in heading_raw_keys.get(h_name, []) if k in key_to_id]
        if not sids and sources_out:
            sids = [s["id"] for s in sources_out[:2]]
        heading_source_map[h_name] = sids

    return {"sources": sources_out, "heading_source_map": heading_source_map}


async def generate_knowledge_from_headings(
    topic_title: str,
    headings: List[str],
    existing_content: str = "",
    strict_trusted_only: bool = True,
    include_wikipedia: bool = True,
    custom_urls: Optional[List[str]] = None,
    queue_to_staging: bool = True,
) -> Dict[str, Any]:
    """
    1. Discovers verified authoritative sources for each heading.
    2. Uses the attached AI (Gemini / Groq) to synthesize grounded heading study notes
       and extract atomic MicroBlocks + relationships strictly cited to S1..Sn.
    3. Optionally queues MicroBlocks, internal edges, and cross-topic edges to Staging Inbox.
    """
    clean_topic = (topic_title or "Untitled Note").strip() or "Untitled Note"
    clean_headings = [h.strip() for h in headings if h and h.strip()][:6]
    if not clean_headings:
        clean_headings = [clean_topic]

    discovery = await discover_trusted_sources(
        topic_title=clean_topic,
        headings=clean_headings,
        strict_trusted_only=strict_trusted_only,
        include_wikipedia=include_wikipedia,
        custom_urls=custom_urls,
    )
    sources = discovery["sources"]
    sources_by_id = {s["id"]: s for s in sources}
    heading_source_map = discovery["heading_source_map"]

    if not sources:
        return {
            "status": "no_sources",
            "message": "No verifiable trusted sources matched those headings. Try refining headings or pasting a trusted URL.",
            "topic_title": clean_topic,
            "sources": [],
            "sections": [],
            "nodes": [],
            "edges": [],
            "added_to_staging": 0,
        }

    # Build grounded prompt using ONLY verified sources
    source_block_lines = []
    for s in sources:
        meta = f"{s['trustTier']} | {s['provider']} ({s['domain']})"
        if s.get("publishedYear"):
            meta += f", {s['publishedYear']}"
        if s.get("citationCount"):
            meta += f", cited {s['citationCount']}x"
        source_block_lines.append(f"[{s['id']}] {s['title']} [{meta}]\nURL: {s['url']}\nExcerpt: {s.get('snippet', '')}\n")

    existing_plain = to_plain_text(existing_content)[:1200]
    prompt = (
        f"Topic: {clean_topic}\n"
        f"Headings to expand:\n" + "\n".join(f"- {h}" for h in clean_headings) + "\n\n"
        + (f"Existing learner notes (preserve and complement):\n{existing_plain}\n\n" if existing_plain else "")
        + "VERIFIED TRUSTED SOURCES (cite ONLY using these IDs):\n"
        + "\n".join(source_block_lines)
        + """
Instructions:
1. For EACH heading above, produce `sections` with concise, deeply educational HTML (`<p>` and `<ul><li>...</li></ul>`) grounded strictly in the verified sources above, embedding inline source markers like `[S1]`.
2. Break the key ideas across all headings into atomic Justin Sung MicroBlocks (`nodes`) of type:
   - `Definition` (core concept), `Feature` (mechanism/attribute), `Pro` (strength), `Con` (limitation/caveat), `Example` (concrete illustration).
   Each node MUST include `heading` (which heading it belongs to) and `citationIds` (array of matching `S#` IDs from the sources list).
3. Identify directed active-voice relationships (`edges`) between nodes using ONLY these 7 canonical predicates (source acts on target; NEVER invent passive *_BY suffixes):
   `ENABLES`, `EXTENDS`, `PART_OF`, `EXEMPLIFIES`, `CONTRADICTS`, `ANALOGOUS_TO`, `RELATES_TO`.
   Include `verbalLabel` (1-4 concise lowercase words reading naturally) and `rationale` (1 short sentence).
4. Never fabricate URLs or cite source IDs not present in VERIFIED TRUSTED SOURCES.

Respond ONLY with raw JSON matching:
{
  "sections": [
    {"heading": "...", "summaryHtml": "<p>...</p><ul><li>...</li></ul>", "citationIds": ["S1"]}
  ],
  "nodes": [
    {"id": "lowercase_slug", "type": "Definition", "title": "2-4 Word Title", "content": "Clear explanation...", "heading": "...", "citationIds": ["S1"]}
  ],
  "edges": [
    {"source_id": "slug_1", "target_id": "slug_2", "predicate": "ENABLES", "verbalLabel": "drives updates in", "rationale": "Why link holds.", "confidence": 0.9}
  ]
}
"""
    )

    messages = [
        {
            "role": "system",
            "content": (
                "You are an expert academic research assistant and cognitive learning scientist. "
                "You synthesize rigorous, source-cited knowledge from verified scholarly and reference sources. Output valid JSON only."
            ),
        },
        {"role": "user", "content": prompt},
    ]

    raw_response = await run_llm_task(
        task_name="synthesize_from_sources",
        messages=messages,
        response_format={"type": "json_object"},
    )
    parsed = json.loads(strip_llm_code_fences(raw_response))

    # Validate sections & filter citation IDs
    sections_out: List[Dict[str, Any]] = []
    for sec in parsed.get("sections", []):
        h_name = (sec.get("heading") or "").strip() or clean_headings[0]
        valid_cids = [cid for cid in (sec.get("citationIds") or []) if cid in sources_by_id]
        if not valid_cids:
            valid_cids = heading_source_map.get(h_name, [sources[0]["id"]])
        sections_out.append({
            "heading": h_name,
            "summaryHtml": (sec.get("summaryHtml") or "").strip(),
            "citationIds": valid_cids,
        })

    # Validate nodes & attach full verified citation payloads
    micro_schemas: List[MicroBlockSchema] = []
    nodes_out: List[Dict[str, Any]] = []
    valid_node_ids = set()

    for n in parsed.get("nodes", []):
        nid = re.sub(r"[^a-z0-9_]+", "_", (n.get("id") or n.get("title") or "").lower()).strip("_")
        if not nid:
            continue
        try:
            ntype = NodeType(n.get("type"))
        except ValueError:
            ntype = NodeType.DEFINITION
        title = (n.get("title") or nid.replace("_", " ").title()).strip()
        content = (n.get("content") or "").strip()
        if not content:
            continue
        heading_ref = (n.get("heading") or "").strip() or clean_headings[0]

        cids = [cid for cid in (n.get("citationIds") or []) if cid in sources_by_id]
        if not cids:
            cids = heading_source_map.get(heading_ref, [sources[0]["id"]])

        citations = [
            {
                "id": sources_by_id[cid]["id"],
                "title": sources_by_id[cid]["title"],
                "url": sources_by_id[cid]["url"],
                "domain": sources_by_id[cid]["domain"],
                "trustTier": sources_by_id[cid]["trustTier"],
                "provider": sources_by_id[cid]["provider"],
                "publishedYear": sources_by_id[cid].get("publishedYear"),
            }
            for cid in cids
        ]

        valid_node_ids.add(nid)
        micro_schemas.append(MicroBlockSchema(id=nid, type=ntype, title=title, content=content))
        nodes_out.append({
            "id": nid,
            "type": ntype.value,
            "title": title,
            "content": content,
            "parent_topic": clean_topic,
            "heading": heading_ref,
            "citations": citations,
        })

    # Validate & normalize edges
    edge_schemas: List[EdgeProposal] = []
    edges_out: List[Dict[str, Any]] = []
    for e in parsed.get("edges", []):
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
        pred = EdgePredicate(norm["predicate"])
        conf = float(e.get("confidence") or 0.85)
        vlabel = norm["verbalLabel"]
        rationale = (e.get("rationale") or "").strip() or None
        edge_schemas.append(
            EdgeProposal(
                source_id=norm["source_id"],
                target_id=norm["target_id"],
                predicate=pred,
                confidence=conf,
                verbalLabel=vlabel,
                rationale=rationale,
            )
        )
        edges_out.append({
            "source_id": norm["source_id"],
            "target_id": norm["target_id"],
            "predicate": pred.value,
            "verbalLabel": vlabel,
            "rationale": rationale or "",
            "confidence": conf,
        })

    # Queue to Staging Inbox + propose cross-topic links if requested
    added_count = 0
    if queue_to_staging and (nodes_out or edges_out):
        staging_items = [{"type": "node", "data": n} for n in nodes_out]
        staging_items.extend({"type": "edge", "data": e} for e in edges_out)

        if micro_schemas:
            try:
                extraction = ExtractionResult(nodes=micro_schemas, edges=edge_schemas)
                cross_edges = await consolidation_service._propose_cross_topic_edges(extraction, clean_topic)
                staging_items.extend(cross_edges)
            except Exception as ce:
                logger.warning(f"Cross-topic edge proposal skipped: {ce}")

        added_count = await graph_service.add_to_staging(
            staging_items, source="trusted_source", allow_update=True
        )

    return {
        "status": "success",
        "message": (
            f"Synthesized {len(sections_out)} heading section(s) from {len(sources)} verified source(s)"
            + (f" and added {added_count} item(s) to Staging Inbox." if queue_to_staging else ".")
        ),
        "topic_title": clean_topic,
        "sources": sources,
        "sections": sections_out,
        "nodes": nodes_out,
        "edges": edges_out,
        "added_to_staging": added_count,
    }
