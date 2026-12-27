/**
 * Shared text utilities for stripping HTML/markdown tags for plain-text
 * search, previews, and word counting.
 */

export function stripHtml(html) {
  if (!html) return '';
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripMarkdown(md) {
  if (!md) return '';
  return md
    .replace(/```[\s\S]*?```/g, '')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/(\*{1,3}|_{1,3})(.*?)\1/g, '$2')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function toPlainText(content) {
  if (!content) return '';
  return stripMarkdown(stripHtml(content));
}

const DIRECTIVE_STUB_RE =
  /^(?:please\s+)?(?:generate|create|write|add|fill|fetch|find|explain|define|summarize|research|describe)\s+(?:the\s+|a\s+|an\s+|this\s+|more\s+)?(?:definition|explanation|summary|details?|concept|notes?|overview|example|pros?|cons?)\b|^(?:todo|tbd|\?+)(?:\s|$)/i;

/**
 * Returns true when a concept's explanation is empty, too short to be a meaningful explanation,
 * or phrased as a generative prompt stub (e.g. "Generate the definition").
 */
export function isStubContent(content) {
  const plain = toPlainText(content || '').trim();
  if (!plain || plain.length < 12) return true;
  if (DIRECTIVE_STUB_RE.test(plain) && plain.length < 120) return true;
  return false;
}

/**
 * Merges trusted-knowledge synthesized sections and references into existing TipTap HTML.
 */
export function buildSectionsHtml(existingHtml, sections = [], sources = []) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(existingHtml || '', 'text/html');
  const headingEls = Array.from(doc.body.querySelectorAll('h1, h2, h3'));

  for (const sec of sections) {
    const targetHeading = (sec.heading || '').trim().toLowerCase();
    const matched = headingEls.find(
      (el) => (el.textContent || '').trim().toLowerCase() === targetHeading
    );

    const fragDoc = parser.parseFromString(sec.summaryHtml || '', 'text/html');
    const nodesToInsert = Array.from(fragDoc.body.childNodes);

    if (matched) {
      let anchor = matched;
      for (const node of nodesToInsert) {
        const imported = doc.importNode(node, true);
        anchor.after(imported);
        anchor = imported;
      }
    } else {
      const h2 = doc.createElement('h2');
      h2.textContent = sec.heading;
      doc.body.appendChild(h2);
      for (const node of nodesToInsert) {
        doc.body.appendChild(doc.importNode(node, true));
      }
    }
  }

  if (sources && sources.length > 0) {
    const refHeading = doc.createElement('h3');
    refHeading.textContent = 'Trusted References';
    const ul = doc.createElement('ul');
    for (const s of sources) {
      const li = doc.createElement('li');
      li.textContent = `[${s.id}] ${s.title} (${s.domain} · ${s.trustTier}) — ${s.url}`;
      ul.appendChild(li);
    }
    doc.body.appendChild(refHeading);
    doc.body.appendChild(ul);
  }

  return doc.body.innerHTML;
}

/**
 * Extracts H1/H2/H3 headings from TipTap HTML (or markdown '#' headings).
 */
export function extractHeadingsFromContent(htmlContent, fallbackTitle = '') {
  const found = [];
  if (htmlContent) {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlContent, 'text/html');
      doc.querySelectorAll('h1, h2, h3').forEach((el) => {
        const text = (el.textContent || '').trim();
        if (text && !found.includes(text)) {
          found.push(text);
        }
      });
    } catch {
      // ignore DOMParser errors
    }
    if (found.length === 0) {
      const mdMatches = htmlContent.match(/^#{1,3}\s+(.+)$/gm) || [];
      for (const m of mdMatches) {
        const text = m.replace(/^#{1,3}\s+/, '').trim();
        if (text && !found.includes(text)) found.push(text);
      }
    }
  }
  if (found.length === 0 && fallbackTitle && !/^untitled note/i.test(fallbackTitle.trim())) {
    found.push(fallbackTitle.trim());
  }
  return found;
}
