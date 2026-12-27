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
from app.models.schemas import EdgePredicate, EdgeProposal, ExtractionResult, MicroBlockSchema
from app.services import consolidation_service, graph_service
from app.services.extraction_service import coerce_node_type, normalize_raw_edges
from app.services.llm_router import run_llm_task
from app.utils.text_utils import strip_llm_code_fences, to_plain_text

logger = logging.getLogger("kgms.trusted_knowledge")

HTTP_HEADERS = {"User-Agent": "KGMS-KnowledgeGraph/1.0 (https://localhost; personal-learning-tool)"}

PEER_REVIEWED_DOMAINS = {
    "arxiv.org", "doi.org", "dx.doi.org", "pubmed.ncbi.nlm.nih.gov", "pmc.ncbi.nlm.nih.gov",
    "ncbi.nlm.nih.gov", "nature.com", "science.org", "ieee.org", "ieeexplore.ieee.org",
    "acm.org", "dl.acm.org", "jmlr.org", "proceedings.mlr.press", "neurips.cc",
    "papers.nips.cc", "openreview.net", "springer.com", "link.springer.com", "sciencedirect.com",
    "academic.oup.com", "cell.com", "thelancet.com", "nejm.org", "jstor.org",
    "semanticscholar.org", "openalex.org", "aclweb.org", "aclanthology.org",
}
INSTITUTIONAL_DOMAINS = {
    "plato.stanford.edu", "stanford.edu", "mitpress.mit.edu", "ocw.mit.edu", "openstax.org",
    "who.int", "nih.gov", "nasa.gov", "nist.gov", "w3.org", "rfc-editor.org",
    "developer.mozilla.org", "docs.python.org", "scikit-learn.org", "pytorch.org",
    "tensorflow.org", "react.dev", "kubernetes.io", "postgresql.org", "neo4j.com",
}
REFERENCE_DOMAINS = {"en.wikipedia.org", "wikipedia.org", "britannica.com", "khanacademy.org", "scholarpedia.org"}
TRUST_RANK = {"PEER_REVIEWED": 4, "INSTITUTIONAL": 3, "REFERENCE": 2, "USER_PROVIDED": 1, "UNVERIFIED": 0}
_INSTITUTIONAL_TLDS = (".edu", ".gov", ".ac.uk", ".edu.au", ".ac.in")


def _extract_domain(url_or_host: str) -> str:
    text = (url_or_host or "").strip()
    host = (urlparse(text).hostname or "") if "://" in text else text.split("/")[0].split(":")[0]
    host = host.lower().strip(".")
    return host[4:] if host.startswith("www.") else host


def _domain_in(domain: str, allowlist: set[str]) -> bool:
    return any(domain == d or domain.endswith(f".{d}") for d in allowlist)


def classify_domain_trust(url_or_domain: str) -> str:
    domain = _extract_domain(url_or_domain)
    if not domain:
        return "UNVERIFIED"
    if _domain_in(domain, PEER_REVIEWED_DOMAINS):
        return "PEER_REVIEWED"
    if domain.endswith(_INSTITUTIONAL_TLDS) or _domain_in(domain, INSTITUTIONAL_DOMAINS):
        return "INSTITUTIONAL"
    if _domain_in(domain, REFERENCE_DOMAINS):
        return "REFERENCE"
    return "UNVERIFIED"


def _is_public_http_url(url: str) -> bool:
    try:
        parsed = urlparse((url or "").strip())
        if parsed.scheme not in ("http", "https") or not parsed.hostname:
            return False
        if parsed.hostname.lower() in ("localhost", "127.0.0.1", "::1"):
            return False
        for info in socket.getaddrinfo(parsed.hostname, None):
            ip_obj = ipaddress.ip_address(info[4][0].split("%")[0])
            if ip_obj.is_private or ip_obj.is_loopback or ip_obj.is_link_local or ip_obj.is_multicast or ip_obj.is_reserved or ip_obj.is_unspecified:
                return False
        return True
    except Exception:
        return False


def _reconstruct_openalex_abstract(inv_index: Optional[Dict[str, List[int]]]) -> str:
    if not isinstance(inv_index, dict) or not inv_index:
        return ""
    positions = [(idx, word) for word, idxs in inv_index.items() if isinstance(idxs, list) for idx in idxs]
    if not positions:
        return ""
    positions.sort(key=lambda x: x[0])
    return " ".join(w for _, w in positions)


def _build_search_query(topic_title: str, heading: str) -> str:
    clean_topic = re.sub(r"^untitled note(\s*\(\d+\))?$", "", (topic_title or "").strip(), flags=re.IGNORECASE).strip()
    clean_heading = (heading or "").strip()
    return clean_heading if not clean_topic or clean_topic.lower() in clean_heading.lower() else f"{clean_topic} {clean_heading}"


def _source_item(
    title: str, url: str, domain: str, trust_tier: str, provider: str, snippet: str,
    published_year: Optional[int] = None, citation_count: Optional[int] = None, venue: Optional[str] = None,
) -> Dict[str, Any]:
    return {
        "title": title,
        "url": url,
        "domain": domain,
        "trustTier": trust_tier,
        "provider": provider,
        "publishedYear": published_year,
        "citationCount": citation_count,
        "venue": venue,
        "snippet": snippet,
    }


async def _fetch_openalex_sources(client: httpx.AsyncClient, query: str, limit: int = 2) -> List[Dict[str, Any]]:
    try:
        resp = await client.get(
            "https://api.openalex.org/works",
            params={"search": query, "filter": "has_abstract:true", "per-page": limit, "sort": "cited_by_count:desc"},
            timeout=8.0,
        )
        if resp.status_code != 200:
            return []
        out = []
        for w in resp.json().get("results", []):
            abstract = _reconstruct_openalex_abstract(w.get("abstract_inverted_index"))
            loc = w.get("primary_location") or {}
            landing = loc.get("landing_page_url") or w.get("doi") or w.get("id") or ""
            if not abstract or not landing:
                continue
            tier = classify_domain_trust(landing)
            out.append(_source_item(
                title=w.get("title") or "Scholarly Work",
                url=landing,
                domain=_extract_domain(landing) or "openalex.org",
                trust_tier="PEER_REVIEWED" if tier == "UNVERIFIED" else tier,
                provider="OpenAlex",
                published_year=w.get("publication_year"),
                citation_count=w.get("cited_by_count"),
                venue=(loc.get("source") or {}).get("display_name") or None,
                snippet=abstract[:650],
            ))
        return out
    except Exception as e:
        logger.debug("OpenAlex fetch failed for '%s': %s", query, e)
        return []


async def _fetch_wikipedia_sources(client: httpx.AsyncClient, query: str, limit: int = 1) -> List[Dict[str, Any]]:
    try:
        s_resp = await client.get(
            "https://en.wikipedia.org/w/api.php",
            params={"action": "query", "list": "search", "srsearch": query, "format": "json", "srlimit": limit},
            timeout=6.0,
        )
        if s_resp.status_code != 200:
            return []
        out = []
        for hit in s_resp.json().get("query", {}).get("search", []):
            title = hit.get("title")
            if not title:
                continue
            slug = quote(title.replace(" ", "_"))
            r_sum = await client.get(f"https://en.wikipedia.org/api/rest_v1/page/summary/{slug}", timeout=6.0)
            if r_sum.status_code != 200:
                continue
            s_data = r_sum.json()
            extract = (s_data.get("extract") or "").strip()
            if not extract:
                continue
            page_url = s_data.get("content_urls", {}).get("desktop", {}).get("page") or f"https://en.wikipedia.org/wiki/{slug}"
            out.append(_source_item(f"{title} — Wikipedia", page_url, "en.wikipedia.org", "REFERENCE", "Wikipedia", extract[:650], venue="Wikipedia Encyclopedia"))
        return out
    except Exception as e:
        logger.debug("Wikipedia fetch failed for '%s': %s", query, e)
        return []


async def _fetch_arxiv_sources(client: httpx.AsyncClient, query: str, limit: int = 1) -> List[Dict[str, Any]]:
    try:
        resp = await client.get("https://export.arxiv.org/api/query", params={"search_query": f"all:{query}", "max_results": limit}, timeout=4.5)
        if resp.status_code != 200:
            return []
        root = ET.fromstring(re.sub(r"<!DOCTYPE[^>]*>", "", resp.text, flags=re.IGNORECASE))
        ns = {"atom": "http://www.w3.org/2005/Atom"}
        out = []
        for entry in root.findall("atom:entry", ns):
            t_el, s_el, id_el, p_el = entry.find("atom:title", ns), entry.find("atom:summary", ns), entry.find("atom:id", ns), entry.find("atom:published", ns)
            title = " ".join((t_el.text or "").split()) if t_el is not None else ""
            summary = " ".join((s_el.text or "").split()) if s_el is not None else ""
            link = (id_el.text or "").strip() if id_el is not None else ""
            if not title or not summary or not link:
                continue
            year = int(p_el.text[:4]) if p_el is not None and p_el.text and len(p_el.text) >= 4 and p_el.text[:4].isdigit() else None
            out.append(_source_item(title, link, "arxiv.org", "PEER_REVIEWED", "arXiv", summary[:650], published_year=year, venue="arXiv"))
        return out
    except Exception as e:
        logger.debug("arXiv fetch skipped for '%s': %s", query, e)
        return []


async def _fetch_gemini_grounded_sources(client: httpx.AsyncClient, query: str, strict_trusted_only: bool) -> List[Dict[str, Any]]:
    if not settings.GEMINI_API_KEY:
        return []
    try:
        resp = await client.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key={settings.GEMINI_API_KEY}",
            json={
                "contents": [{"parts": [{"text": f"Provide a concise authoritative factual summary for '{query}' citing academic, university (.edu), government (.gov), or official technical documentation."}]}],
                "tools": [{"google_search": {}}],
            },
            timeout=9.0,
        )
        if resp.status_code != 200:
            return []
        cand = (resp.json().get("candidates") or [{}])[0]
        snippet = " ".join(p.get("text", "") for p in cand.get("content", {}).get("parts", [])).strip()[:500]
        out = []
        for ch in cand.get("groundingMetadata", {}).get("groundingChunks", []):
            web = ch.get("web") or {}
            uri, title = web.get("uri") or "", web.get("title") or ""
            if not uri or not title:
                continue
            tier = classify_domain_trust(title)
            if tier == "UNVERIFIED":
                tier = classify_domain_trust(uri)
            if strict_trusted_only and tier == "UNVERIFIED":
                continue
            out.append(_source_item(title, uri, _extract_domain(title) or _extract_domain(uri), tier if tier != "UNVERIFIED" else "REFERENCE", "Gemini Search", snippet))
        return out[:2]
    except Exception as e:
        logger.debug("Gemini grounding skipped for '%s': %s", query, e)
        return []


async def _fetch_custom_url(client: httpx.AsyncClient, url: str) -> Optional[Dict[str, Any]]:
    clean_url = (url or "").strip()
    if not _is_public_http_url(clean_url):
        logger.warning("Rejected unsafe or non-public custom URL: %s", clean_url)
        return None
    try:
        resp = await client.get(clean_url, timeout=7.0, follow_redirects=False)
        if resp.status_code >= 300 or "text" not in resp.headers.get("content-type", ""):
            return None
        html = resp.text[:60000]
        m = re.search(r"<title[^>]*>(.*?)</title>", html, re.IGNORECASE | re.DOTALL)
        page_title = unescape(" ".join(m.group(1).split())) if m else _extract_domain(clean_url)
        plain = to_plain_text(html)
        if not plain:
            return None
        tier = classify_domain_trust(clean_url)
        return _source_item(page_title[:160], clean_url, _extract_domain(clean_url), tier if tier != "UNVERIFIED" else "USER_PROVIDED", "User URL", plain[:800])
    except Exception as e:
        logger.debug("Failed custom URL '%s': %s", clean_url, e)
        return None


async def discover_trusted_sources(
    topic_title: str,
    headings: List[str],
    strict_trusted_only: bool = True,
    include_wikipedia: bool = True,
    custom_urls: Optional[List[str]] = None,
) -> Dict[str, Any]:
    clean_headings = [h.strip() for h in headings if h and h.strip()][:6] or [topic_title.strip() or "Overview"]

    async with httpx.AsyncClient(headers=HTTP_HEADERS) as client:
        async def _query(q: str) -> List[Dict[str, Any]]:
            tasks = [
                _fetch_openalex_sources(client, q, limit=2),
                _fetch_arxiv_sources(client, q, limit=1),
                _fetch_gemini_grounded_sources(client, q, strict_trusted_only=strict_trusted_only),
            ] + ([_fetch_wikipedia_sources(client, q, limit=1)] if include_wikipedia else [])
            return [item for batch in await asyncio.gather(*tasks, return_exceptions=True) if isinstance(batch, list) for item in batch]

        async def _for_heading(h: str):
            q = _build_search_query(topic_title, h)
            found = await _query(q)
            if not found and q.lower() != h.strip().lower():
                found = await _query(h.strip())
            return h, found

        heading_results, custom_results = await asyncio.gather(
            asyncio.gather(*(_for_heading(h) for h in clean_headings)),
            asyncio.gather(*(_fetch_custom_url(client, u) for u in (custom_urls or [])[:5])),
        )

    merged: Dict[str, Dict[str, Any]] = {}
    heading_keys: Dict[str, List[str]] = {h: [] for h in clean_headings}

    def _register(src: Dict[str, Any], h_name: Optional[str] = None) -> None:
        key = src["url"].rstrip("/").lower()
        merged.setdefault(key, src)
        if h_name and key not in heading_keys[h_name]:
            heading_keys[h_name].append(key)

    for c_src in custom_results:
        if c_src:
            _register(c_src)
    for h_name, items in heading_results:
        for src in items:
            if not (strict_trusted_only and src["trustTier"] == "UNVERIFIED"):
                _register(src, h_name)

    ranked = sorted(merged.values(), key=lambda s: (TRUST_RANK.get(s["trustTier"], 0), s.get("citationCount") or 0), reverse=True)[:12]
    key_to_id: Dict[str, str] = {}
    sources_out: List[Dict[str, Any]] = []
    for idx, src in enumerate(ranked, start=1):
        sid = f"S{idx}"
        key_to_id[src["url"].rstrip("/").lower()] = sid
        sources_out.append({"id": sid, **src})

    heading_source_map = {
        h: ([key_to_id[k] for k in heading_keys.get(h, []) if k in key_to_id] or ([s["id"] for s in sources_out[:2]] if sources_out else []))
        for h in clean_headings
    }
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
    clean_topic = (topic_title or "Untitled Note").strip() or "Untitled Note"
    clean_headings = [h.strip() for h in headings if h and h.strip()][:6] or [clean_topic]

    discovery = await discover_trusted_sources(clean_topic, clean_headings, strict_trusted_only, include_wikipedia, custom_urls)
    sources, heading_map = discovery["sources"], discovery["heading_source_map"]
    if not sources:
        return {
            "status": "no_sources",
            "message": "No verifiable trusted sources matched those headings. Try refining headings or pasting a trusted URL.",
            "topic_title": clean_topic,
            "sources": [], "sections": [], "nodes": [], "edges": [], "added_to_staging": 0,
        }

    sources_by_id = {s["id"]: s for s in sources}
    source_lines = []
    for s in sources:
        meta = f"{s['trustTier']} | {s['provider']} ({s['domain']})"
        if s.get("publishedYear"):
            meta += f", {s['publishedYear']}"
        if s.get("citationCount"):
            meta += f", cited {s['citationCount']}x"
        source_lines.append(f"[{s['id']}] {s['title']} [{meta}]\nURL: {s['url']}\nExcerpt: {s.get('snippet', '')}\n")
    source_block = "\n".join(source_lines)
    existing_plain = to_plain_text(existing_content)[:1200]
    prompt = (
        f"Topic: {clean_topic}\nHeadings to expand:\n" + "\n".join(f"- {h}" for h in clean_headings) + "\n\n"
        + (f"Existing learner notes (preserve and complement):\n{existing_plain}\n\n" if existing_plain else "")
        + f"VERIFIED TRUSTED SOURCES (cite ONLY using these IDs):\n{source_block}\n"
        "Instructions:\n"
        "1. For EACH heading above, produce `sections` with concise educational HTML (`<p>` and `<ul><li>...</li></ul>`) strictly grounded in the verified sources with inline `[S#]` markers.\n"
        "2. Break key ideas into atomic Justin Sung MicroBlocks (`nodes`) of type `Definition`, `Feature`, `Pro`, `Con`, or `Example`, each with `heading` and `citationIds`.\n"
        "3. Identify active-voice `edges` using ONLY: `ENABLES`, `EXTENDS`, `PART_OF`, `EXEMPLIFIES`, `CONTRADICTS`, `ANALOGOUS_TO`, `RELATES_TO` (include `verbalLabel` and `rationale`).\n"
        "4. Never fabricate URLs or source IDs.\n\n"
        'Respond ONLY with raw JSON: {"sections": [{"heading": "...", "summaryHtml": "<p>...</p>", "citationIds": ["S1"]}], '
        '"nodes": [{"id": "slug", "type": "Definition", "title": "2-4 Word Title", "content": "...", "heading": "...", "citationIds": ["S1"]}], '
        '"edges": [{"source_id": "s1", "target_id": "s2", "predicate": "ENABLES", "verbalLabel": "enables", "rationale": "...", "confidence": 0.9}]}'
    )
    raw = await run_llm_task(
        task_name="synthesize_from_sources",
        messages=[
            {"role": "system", "content": "You are an expert academic research assistant and cognitive learning scientist. You synthesize rigorous, source-cited knowledge from verified scholarly and reference sources. Output valid JSON only."},
            {"role": "user", "content": prompt},
        ],
        response_format={"type": "json_object"},
    )
    parsed = json.loads(strip_llm_code_fences(raw))

    sections_out = [
        {
            "heading": h_name,
            "summaryHtml": (sec.get("summaryHtml") or "").strip(),
            "citationIds": [c for c in (sec.get("citationIds") or []) if c in sources_by_id] or heading_map.get(h_name, [sources[0]["id"]]),
        }
        for sec in parsed.get("sections", [])
        for h_name in [(sec.get("heading") or "").strip() or clean_headings[0]]
    ]

    micro_schemas: List[MicroBlockSchema] = []
    nodes_out: List[Dict[str, Any]] = []
    for n in parsed.get("nodes", []):
        nid = re.sub(r"[^a-z0-9_]+", "_", (n.get("id") or n.get("title") or "").lower()).strip("_")
        content = (n.get("content") or "").strip()
        if not nid or not content:
            continue
        ntype = coerce_node_type(n.get("type"))
        title = (n.get("title") or nid.replace("_", " ").title()).strip()
        h_ref = (n.get("heading") or "").strip() or clean_headings[0]
        cids = [c for c in (n.get("citationIds") or []) if c in sources_by_id] or heading_map.get(h_ref, [sources[0]["id"]])
        citations = [
            {k: sources_by_id[c].get(k) for k in ("id", "title", "url", "domain", "trustTier", "provider", "publishedYear")}
            for c in cids
        ]
        micro_schemas.append(MicroBlockSchema(id=nid, type=ntype, title=title, content=content))
        nodes_out.append({"id": nid, "type": ntype.value, "title": title, "content": content, "parent_topic": clean_topic, "heading": h_ref, "citations": citations})

    norm_edges = normalize_raw_edges(parsed.get("edges", []), default_confidence=0.85)
    edge_schemas = [
        EdgeProposal(
            source_id=e["source_id"], target_id=e["target_id"], predicate=EdgePredicate(e["predicate"]),
            confidence=e["confidence"], verbalLabel=e["verbalLabel"], rationale=e["rationale"] or None,
        )
        for e in norm_edges
    ]
    edges_out = [
        {"source_id": e["source_id"], "target_id": e["target_id"], "predicate": e["predicate"], "verbalLabel": e["verbalLabel"], "rationale": e["rationale"], "confidence": e["confidence"]}
        for e in norm_edges
    ]

    added = 0
    if queue_to_staging and (nodes_out or edges_out):
        staging_items = [{"type": "node", "data": n} for n in nodes_out] + [{"type": "edge", "data": e} for e in edges_out]
        if micro_schemas:
            try:
                staging_items.extend(await consolidation_service._propose_cross_topic_edges(ExtractionResult(nodes=micro_schemas, edges=edge_schemas), clean_topic))
            except Exception as ce:
                logger.warning("Cross-topic edge proposal skipped: %s", ce)
        added = await graph_service.add_to_staging(staging_items, source="trusted_source", allow_update=True)

    return {
        "status": "success",
        "message": f"Synthesized {len(sections_out)} heading section(s) from {len(sources)} verified source(s)" + (f" and added {added} item(s) to Staging Inbox." if queue_to_staging else "."),
        "topic_title": clean_topic,
        "sources": sources,
        "sections": sections_out,
        "nodes": nodes_out,
        "edges": edges_out,
        "added_to_staging": added,
    }
