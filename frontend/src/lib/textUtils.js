const HTML_ENTITIES = [[/&nbsp;/gi, ' '], [/&amp;/gi, '&'], [/&lt;/gi, '<'], [/&gt;/gi, '>'], [/&quot;/gi, '"'], [/&#39;/gi, "'"]];
const DIRECTIVE_STUB_RE =
  /^(?:please\s+)?(?:generate|create|write|add|fill|fetch|find|explain|define|summarize|research|describe)\s+(?:the\s+|a\s+|an\s+|this\s+|more\s+)?(?:definition|explanation|summary|details?|concept|notes?|overview|example|pros?|cons?)\b|^(?:todo|tbd|\?+)(?:\s|$)/i;

export function stripHtml(html) {
  if (!html) return '';
  let out = html.replace(/<[^>]+>/g, ' ');
  for (const [pat, rep] of HTML_ENTITIES) out = out.replace(pat, rep);
  return out.replace(/\s+/g, ' ').trim();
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

export const toPlainText = (content) => (content ? stripMarkdown(stripHtml(content)) : '');

export function isStubContent(content) {
  const plain = toPlainText(content || '').trim();
  return !plain || plain.length < 12 || (DIRECTIVE_STUB_RE.test(plain) && plain.length < 120);
}

export function buildSectionsHtml(existingHtml, sections = [], sources = []) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(existingHtml || '', 'text/html');
  const headingEls = Array.from(doc.body.querySelectorAll('h1, h2, h3'));

  for (const sec of sections) {
    const target = (sec.heading || '').trim().toLowerCase();
    const matched = headingEls.find((el) => (el.textContent || '').trim().toLowerCase() === target);
    const fragNodes = Array.from(parser.parseFromString(sec.summaryHtml || '', 'text/html').body.childNodes);

    if (matched) {
      let anchor = matched;
      for (const node of fragNodes) {
        const imported = doc.importNode(node, true);
        anchor.after(imported);
        anchor = imported;
      }
    } else {
      const h2 = doc.createElement('h2');
      h2.textContent = sec.heading;
      doc.body.appendChild(h2);
      fragNodes.forEach((node) => doc.body.appendChild(doc.importNode(node, true)));
    }
  }

  if (sources?.length) {
    const h3 = doc.createElement('h3');
    h3.textContent = 'Trusted References';
    const ul = doc.createElement('ul');
    for (const s of sources) {
      const li = doc.createElement('li');
      li.textContent = `[${s.id}] ${s.title} (${s.domain} · ${s.trustTier}) — ${s.url}`;
      ul.appendChild(li);
    }
    doc.body.appendChild(h3);
    doc.body.appendChild(ul);
  }
  return doc.body.innerHTML;
}

export function extractHeadingsFromContent(htmlContent, fallbackTitle = '') {
  const found = [];
  if (htmlContent) {
    try {
      new DOMParser().parseFromString(htmlContent, 'text/html').querySelectorAll('h1, h2, h3').forEach((el) => {
        const text = (el.textContent || '').trim();
        if (text && !found.includes(text)) found.push(text);
      });
    } catch { /* ignore */ }
    if (!found.length) {
      for (const m of htmlContent.match(/^#{1,3}\s+(.+)$/gm) || []) {
        const text = m.replace(/^#{1,3}\s+/, '').trim();
        if (text && !found.includes(text)) found.push(text);
      }
    }
  }
  if (!found.length && fallbackTitle && !/^untitled note/i.test(fallbackTitle.trim())) {
    found.push(fallbackTitle.trim());
  }
  return found;
}
