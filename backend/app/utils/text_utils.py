"""
Shared text utilities for stripping HTML/markdown formatting from rich text content.
Used wherever we need plain text (e.g., word counts, LLM prompts, search indexing).
"""
import re
from html import unescape


# Pre-compiled patterns for performance
_HTML_TAG_RE = re.compile(r'<[^>]+>')
_MARKDOWN_HEADING_RE = re.compile(r'^#{1,6}\s+', re.MULTILINE)
_MARKDOWN_BOLD_ITALIC_RE = re.compile(r'(\*{1,3}|_{1,3})(.*?)\1')
_MARKDOWN_CODE_BLOCK_RE = re.compile(r'```[\s\S]*?```')
_MARKDOWN_INLINE_CODE_RE = re.compile(r'`([^`]+)`')
_MARKDOWN_LINK_RE = re.compile(r'\[([^\]]+)\]\([^)]+\)')
_MARKDOWN_IMAGE_RE = re.compile(r'!\[([^\]]*)\]\([^)]+\)')
_CONSECUTIVE_WHITESPACE_RE = re.compile(r'\s+')
_CONSECUTIVE_NEWLINES_RE = re.compile(r'\n{3,}')


def strip_html(html_text: str) -> str:
    """
    Strips all HTML tags from text and decodes HTML entities.
    Returns clean plain text.
    
    >>> strip_html('<p>Hello <strong>world</strong></p>')
    'Hello world'
    >>> strip_html('&amp; &lt;em&gt;test&lt;/em&gt;')
    '& <em>test</em>'
    """
    if not html_text:
        return ""
    # Remove tags, decode entities, normalize whitespace
    text = _HTML_TAG_RE.sub(' ', html_text)
    text = unescape(text)
    text = _CONSECUTIVE_WHITESPACE_RE.sub(' ', text)
    return text.strip()


def strip_markdown(md_text: str) -> str:
    """
    Strips common markdown formatting from text.
    Returns clean plain text.
    
    >>> strip_markdown('## Hello **world**')
    'Hello world'
    >>> strip_markdown('[link](http://example.com)')
    'link'
    """
    if not md_text:
        return ""
    text = md_text
    # Remove code blocks first (they may contain other syntax)
    text = _MARKDOWN_CODE_BLOCK_RE.sub('', text)
    # Remove images (before links, since image syntax contains link syntax)
    text = _MARKDOWN_IMAGE_RE.sub(r'\1', text)
    # Remove links, keep label
    text = _MARKDOWN_LINK_RE.sub(r'\1', text)
    # Remove inline code, keep content
    text = _MARKDOWN_INLINE_CODE_RE.sub(r'\1', text)
    # Remove bold/italic markers
    text = _MARKDOWN_BOLD_ITALIC_RE.sub(r'\2', text)
    # Remove heading markers
    text = _MARKDOWN_HEADING_RE.sub('', text)
    # Normalize whitespace
    text = _CONSECUTIVE_NEWLINES_RE.sub('\n\n', text)
    return text.strip()


def to_plain_text(content: str) -> str:
    """
    Converts HTML or markdown content to plain text.
    Applies HTML stripping first (since TipTap produces HTML),
    then markdown stripping as a fallback for mixed content.
    
    This is the primary entry point for all plain-text conversion needs.
    
    >>> to_plain_text('<p>Hello <strong>world</strong></p>')
    'Hello world'
    >>> to_plain_text('## Title\\n\\n**bold** text')
    'Title bold text'
    """
    if not content:
        return ""
    # First pass: strip HTML (covers TipTap output)
    text = strip_html(content)
    # Second pass: strip any remaining markdown artifacts
    text = strip_markdown(text)
    return text


def word_count(content: str) -> int:
    """Returns word count of content after stripping formatting."""
    plain = to_plain_text(content)
    if not plain:
        return 0
    return len(plain.split())


def char_count(content: str) -> int:
    """Returns character count of content after stripping formatting."""
    return len(to_plain_text(content))


def strip_llm_code_fences(raw_text: str) -> str:
    """Removes optional ```json / ``` markdown code fences around LLM JSON output."""
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        lines = cleaned.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].startswith("```"):
            lines = lines[:-1]
        cleaned = "\n".join(lines).strip()
    return cleaned


_DIRECTIVE_STUB_RE = re.compile(
    r"^(?:please\s+)?(?:generate|create|write|add|fill|fetch|find|explain|define|summarize|research|describe)\s+"
    r"(?:the\s+|a\s+|an\s+|this\s+|more\s+)?"
    r"(?:definition|explanation|summary|details?|concept|notes?|overview|example|pros?|cons?)\b"
    r"|^(?:todo|tbd|\?+)(?:\s|$)",
    re.IGNORECASE,
)
_HTML_HEADING_RE = re.compile(r"<h[1-3][^>]*>(.*?)</h[1-3]>", re.IGNORECASE | re.DOTALL)
_MD_HEADING_CAPTURE_RE = re.compile(r"^\s*#{1,3}\s+(.+)$", re.MULTILINE)


def is_stub_or_directive(text: str) -> bool:
    """
    Returns True if content is empty, too brief to be a real concept explanation,
    or written as a generative prompt stub (e.g. 'Generate the definition').
    """
    plain = to_plain_text(text or "").strip()
    if not plain or len(plain) < 12:
        return True
    if _DIRECTIVE_STUB_RE.search(plain) and len(plain) < 120:
        return True
    return False


def extract_html_headings(html_text: str) -> list:
    """Extracts unique H1/H2/H3 headings (or markdown '#' headings) from note text."""
    seen = set()
    headings = []
    if not html_text:
        return headings
    for match in _HTML_HEADING_RE.findall(html_text):
        cleaned = strip_html(match).strip()
        if cleaned and cleaned.lower() not in seen:
            seen.add(cleaned.lower())
            headings.append(cleaned)
    if not headings:
        for match in _MD_HEADING_CAPTURE_RE.findall(html_text):
            cleaned = strip_markdown(match).strip()
            if cleaned and cleaned.lower() not in seen:
                seen.add(cleaned.lower())
                headings.append(cleaned)
    return headings


def is_heading_only_outline(html_text: str, headings: list) -> bool:
    """Returns True if the note contains headings with no substantive body text beyond optional stub directives."""
    if not headings:
        return False
    without_headings = _HTML_HEADING_RE.sub(" ", html_text or "")
    body_plain = to_plain_text(without_headings).strip()
    return not body_plain or is_stub_or_directive(body_plain)
