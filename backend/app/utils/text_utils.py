import re
from html import unescape

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_MD_CODE_BLOCK_RE = re.compile(r"```[\s\S]*?```")
_MD_IMAGE_RE = re.compile(r"!\[([^\]]*)\]\([^)]+\)")
_MD_LINK_RE = re.compile(r"\[([^\]]+)\]\([^)]+\)")
_MD_INLINE_CODE_RE = re.compile(r"`([^`]+)`")
_MD_BOLD_ITALIC_RE = re.compile(r"(\*{1,3}|_{1,3})(.*?)\1")
_MD_HEADING_RE = re.compile(r"^#{1,6}\s+", re.MULTILINE)
_WS_RE = re.compile(r"\s+")
_NL_RE = re.compile(r"\n{3,}")
_DIRECTIVE_STUB_RE = re.compile(
    r"^(?:please\s+)?(?:generate|create|write|add|fill|fetch|find|explain|define|summarize|research|describe)\s+"
    r"(?:the\s+|a\s+|an\s+|this\s+|more\s+)?(?:definition|explanation|summary|details?|concept|notes?|overview|example|pros?|cons?)\b"
    r"|^(?:todo|tbd|\?+)(?:\s|$)",
    re.IGNORECASE,
)
_HTML_HEADING_RE = re.compile(r"<h[1-3][^>]*>(.*?)</h[1-3]>", re.IGNORECASE | re.DOTALL)
_MD_HEADING_CAPTURE_RE = re.compile(r"^\s*#{1,3}\s+(.+)$", re.MULTILINE)


def strip_html(html_text: str) -> str:
    if not html_text:
        return ""
    return _WS_RE.sub(" ", unescape(_HTML_TAG_RE.sub(" ", html_text))).strip()


def strip_markdown(md_text: str) -> str:
    if not md_text:
        return ""
    text = _MD_CODE_BLOCK_RE.sub("", md_text)
    for rx, rep in (
        (_MD_IMAGE_RE, r"\1"),
        (_MD_LINK_RE, r"\1"),
        (_MD_INLINE_CODE_RE, r"\1"),
        (_MD_BOLD_ITALIC_RE, r"\2"),
        (_MD_HEADING_RE, ""),
        (_NL_RE, "\n\n"),
    ):
        text = rx.sub(rep, text)
    return text.strip()


def to_plain_text(content: str) -> str:
    return strip_markdown(strip_html(content)) if content else ""


def word_count(content: str) -> int:
    plain = to_plain_text(content)
    return len(plain.split()) if plain else 0


def char_count(content: str) -> int:
    return len(to_plain_text(content))


def strip_llm_code_fences(raw_text: str) -> str:
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    return cleaned


def is_stub_or_directive(text: str) -> bool:
    plain = to_plain_text(text or "").strip()
    return not plain or len(plain) < 12 or (bool(_DIRECTIVE_STUB_RE.search(plain)) and len(plain) < 120)


def extract_html_headings(html_text: str) -> list:
    if not html_text:
        return []
    seen, headings = set(), []
    for raw in _HTML_HEADING_RE.findall(html_text) or []:
        c = strip_html(raw).strip()
        if c and c.lower() not in seen:
            seen.add(c.lower())
            headings.append(c)
    if not headings:
        for raw in _MD_HEADING_CAPTURE_RE.findall(html_text) or []:
            c = strip_markdown(raw).strip()
            if c and c.lower() not in seen:
                seen.add(c.lower())
                headings.append(c)
    return headings


def is_heading_only_outline(html_text: str, headings: list) -> bool:
    if not headings:
        return False
    body_plain = to_plain_text(_HTML_HEADING_RE.sub(" ", html_text or "")).strip()
    return not body_plain or is_stub_or_directive(body_plain)
