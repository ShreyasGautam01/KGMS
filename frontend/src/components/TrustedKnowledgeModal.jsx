import { useState, useEffect, useMemo } from 'react';
import { Globe, Plus, Trash2, ShieldCheck, ExternalLink, FilePlus2, Sparkles, CheckCircle2, Loader } from 'lucide-react';
import toast from 'react-hot-toast';
import * as api from '../lib/api';
import { apiDetail } from '../lib/api';
import useStagingStore from '../stores/stagingStore';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import { extractHeadingsFromContent, isStubContent } from '../lib/textUtils';
import { Modal } from './ui';

const TRUST_BADGE = {
  PEER_REVIEWED: { label: 'Peer-Reviewed', color: '#22c55e', bg: 'rgba(34, 197, 94, 0.12)' },
  INSTITUTIONAL: { label: 'Institutional / Docs', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.12)' },
  REFERENCE: { label: 'Reference', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.12)' },
  USER_PROVIDED: { label: 'User Source', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.12)' },
};

const ALLOWED_TAGS = new Set(['P', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'CODE', 'BR', 'H2', 'H3', 'H4']);

function sanitizeBasicHtml(html) {
  if (!html) return '';
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node) => Array.from(node.childNodes).flatMap((ch) => {
    if (ch.nodeType === Node.TEXT_NODE) return [document.createTextNode(ch.textContent || '')];
    if (ch.nodeType !== Node.ELEMENT_NODE || ch.tagName === 'SCRIPT' || ch.tagName === 'STYLE') return [];
    const inner = walk(ch);
    if (!ALLOWED_TAGS.has(ch.tagName)) return inner;
    const el = document.createElement(ch.tagName.toLowerCase());
    inner.forEach((n) => el.appendChild(n));
    return [el];
  });
  const wrap = document.createElement('div');
  walk(doc.body).forEach((n) => wrap.appendChild(n));
  return wrap.innerHTML;
}

export default function TrustedKnowledgeModal({ isOpen: propIsOpen, onClose: propOnClose, noteId: propNoteId, topicTitle: propTopicTitle, htmlContent: propHtmlContent, onInsertIntoNote }) {
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);
  const { trustedModalOpen: storeIsOpen, trustedModalPrefill: prefill, closeTrustedModal, getAllElements } = useGraphStore();
  const { getActiveNote, draftTitle, draftContent, appendTrustedSectionsToNote } = useNoteStore();
  const activeNote = getActiveNote();

  const isOpen = Boolean(propIsOpen || storeIsOpen);
  const effectiveNoteId = prefill?.noteId !== undefined ? prefill.noteId : (propNoteId ?? activeNote?.id ?? null);
  const initialTopicTitle = prefill?.topicTitle ?? propTopicTitle ?? (activeNote ? (draftTitle || activeNote.title) : '');
  const effectiveContent = prefill?.existingContent ?? propHtmlContent ?? (activeNote ? (draftContent || activeNote.content) : '');

  const detectedHeadings = useMemo(() => {
    if (Array.isArray(prefill?.headings) && prefill.headings.length) return prefill.headings;
    const fromHtml = extractHeadingsFromContent(effectiveContent, '');
    if (fromHtml.length) return fromHtml;
    if (initialTopicTitle) {
      const stubs = getAllElements().nodes
        .filter((n) => n.data.type !== 'Topic' && n.data.parent === initialTopicTitle && isStubContent(n.data.content))
        .map((n) => n.data.label).filter(Boolean);
      if (stubs.length) return stubs;
      if (!/^untitled note/i.test(initialTopicTitle.trim())) return [initialTopicTitle.trim()];
    }
    return [];
  }, [prefill, effectiveContent, initialTopicTitle, getAllElements]);

  const [targetTopic, setTargetTopic] = useState('');
  const [headings, setHeadings] = useState([]);
  const [newHeading, setNewHeading] = useState('');
  const [customUrlsText, setCustomUrlsText] = useState('');
  const [strictTrustedOnly, setStrictTrustedOnly] = useState(true);
  const [includeWikipedia, setIncludeWikipedia] = useState(true);
  const [queueToStaging, setQueueToStaging] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);
  const [result, setResult] = useState(null);
  const [inserted, setInserted] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    setTargetTopic(initialTopicTitle || '');
    setHeadings(detectedHeadings.length ? detectedHeadings : ['']);
    setResult(null); setInserted(false);
  }, [isOpen, initialTopicTitle, detectedHeadings]);

  const handleClose = () => { propOnClose?.(); closeTrustedModal(); };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => e.key === 'Escape' && (e.preventDefault(), e.stopPropagation(), handleClose());
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, propOnClose, closeTrustedModal]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleAddHeading = () => {
    const t = newHeading.trim();
    if (!t) return;
    setHeadings((p) => [...p.filter((h) => h.trim() !== ''), t]);
    setNewHeading('');
  };

  const handleGenerate = async () => {
    const cleanHeadings = headings.map((h) => h.trim()).filter(Boolean);
    if (!cleanHeadings.length) return toast.error('Add at least one heading or concept to research.');
    if (!api.isBackendOnline()) return toast.error('Backend is offline. Start the local server to research trusted sources.');
    setIsGenerating(true); setResult(null); setInserted(false);
    const topic = (targetTopic && !/^untitled note/i.test(targetTopic.trim()) ? targetTopic.trim() : '') || targetTopic.trim() || cleanHeadings[0] || 'General';
    try {
      const res = await api.generateKnowledgeFromHeadings({
        note_id: effectiveNoteId, topic_title: topic, headings: cleanHeadings, existing_content: effectiveContent || '',
        strict_trusted_only: strictTrustedOnly, include_wikipedia: includeWikipedia,
        custom_urls: customUrlsText.split(/\r?\n/).map((u) => u.trim()).filter(Boolean), queue_to_staging: queueToStaging,
      });
      setResult(res);
      if (res.status === 'no_sources') toast.error(res.message);
      else {
        toast.success(res.message || 'Generated grounded knowledge');
        if (queueToStaging && res.added_to_staging > 0) await loadStagingItems();
      }
    } catch (err) { toast.error(apiDetail(err, 'Failed to generate knowledge from trusted sources')); }
    finally { setIsGenerating(false); }
  };

  const handleInsert = async () => {
    if (!result?.sections?.length) return;
    const safeSections = result.sections.map((s) => ({ ...s, summaryHtml: sanitizeBasicHtml(s.summaryHtml) }));
    if (onInsertIntoNote) onInsertIntoNote(safeSections, result.sources);
    else await appendTrustedSectionsToNote({ noteId: effectiveNoteId, topicTitle: targetTopic.trim() || result.topic_title || 'General', sections: safeSections, sources: result.sources });
    setInserted(true);
    toast.success('Included source-cited sections into your note');
  };

  const isUntitled = !targetTopic.trim() || /^untitled note/i.test(targetTopic.trim());
  const title = (
    <div className="fx ai-c gap-8">
      <ShieldCheck size={17} color="#22c55e" />
      <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>Research &amp; Generate Knowledge from Trusted Sources</span>
    </div>
  );

  return (
    <Modal open={isOpen} onClose={handleClose} maxWidth={720} cardStyle={{ maxHeight: '86vh', display: 'flex', flexDirection: 'column' }} title={title}>
      <div className="fx-col" style={{ padding: 'var(--space-4)', overflowY: 'auto', gap: 'var(--space-4)' }}>
        <div>
          <label className="kgms-field-label">Target Topic / Note Title</label>
          <input type="text" className="query-input" placeholder="e.g. Neural Network Optimization" value={targetTopic} onChange={(e) => setTargetTopic(e.target.value)} />
          {isUntitled && <div style={{ fontSize: 11, color: 'var(--node-example)', marginTop: 4 }}>Tip: Give this note a meaningful topic title so extracted concepts group cleanly in your graph.</div>}
        </div>

        <div>
          <label className="kgms-field-label">Topics or Headings to Research &amp; Synthesize</label>
          <div className="fx-col gap-6">
            {headings.map((h, idx) => (
              <div key={idx} className="fx gap-6">
                <input type="text" className="query-input" placeholder="e.g. Vanishing Gradient Problem" value={h} onChange={(e) => setHeadings((p) => p.map((x, i) => (i === idx ? e.target.value : x)))} />
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setHeadings((p) => p.filter((_, i) => i !== idx))} title="Remove heading"><Trash2 size={13} /></button>
              </div>
            ))}
            <div className="fx gap-6" style={{ marginTop: 2 }}>
              <input type="text" className="query-input" placeholder="Add another heading..." value={newHeading} onChange={(e) => setNewHeading(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddHeading())} />
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddHeading}><Plus size={13} /> Add</button>
            </div>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
          <div className="fx-col gap-8" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
            {[
              [strictTrustedOnly, setStrictTrustedOnly, 'Restrict to reputable academic, .edu/.gov & official docs'],
              [includeWikipedia, setIncludeWikipedia, 'Include Wikipedia vetted summaries'],
              [queueToStaging, setQueueToStaging, 'Queue extracted MicroBlocks & edges to Staging Inbox'],
            ].map(([checked, setter, label]) => (
              <label key={label} className="fx ai-c gap-8" style={{ cursor: 'pointer' }}>
                <input type="checkbox" checked={checked} onChange={(e) => setter(e.target.checked)} /><span>{label}</span>
              </label>
            ))}
          </div>
          <div>
            <label className="kgms-field-label">Optional Trusted URLs (one per line)</label>
            <textarea rows={3} className="query-input" placeholder="https://plato.stanford.edu/..." value={customUrlsText} onChange={(e) => setCustomUrlsText(e.target.value)} style={{ fontSize: 'var(--text-xs)' }} />
          </div>
        </div>

        <div className="fx gap-8" style={{ justifyContent: 'flex-end' }}>
          <button className="btn btn-primary btn-sm" onClick={handleGenerate} disabled={isGenerating}>
            {isGenerating ? <><Loader size={14} className="animate-spin" /> Researching &amp; Synthesizing…</> : <><Globe size={14} /> Research &amp; Generate</>}
          </button>
        </div>

        {result?.sources?.length > 0 && (
          <div className="fx-col" style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-4)', gap: 'var(--space-4)' }}>
            <div>
              <div className="fx ai-c gap-6" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>
                <ShieldCheck size={14} color="#22c55e" /> Verified Reputable Sources ({result.sources.length})
              </div>
              <div className="fx-col gap-6">
                {result.sources.map((src) => {
                  const badge = TRUST_BADGE[src.trustTier] || TRUST_BADGE.REFERENCE;
                  return (
                    <div key={src.id} className="fx jc-sb ai-c" style={{ padding: '8px 10px', background: 'var(--bg-primary)', border: '1px solid var(--surface-glass-border)', borderRadius: 'var(--radius-sm)', gap: 10 }}>
                      <div className="minw-0">
                        <div className="fx ai-c fx-wrap gap-6">
                          <span style={{ fontWeight: 700, fontSize: 11, color: 'var(--accent-cyan)' }}>[{src.id}]</span>
                          <span className="txt-10" style={{ fontWeight: 600, padding: '1px 6px', borderRadius: 4, color: badge.color, background: badge.bg }}>{badge.label} · {src.provider}</span>
                          {src.publishedYear && <span className="txt-10 txt-tert">{src.publishedYear}</span>}
                          {typeof src.citationCount === 'number' && src.citationCount > 0 && <span className="txt-10 txt-tert">{src.citationCount.toLocaleString()} citations</span>}
                        </div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-primary)', fontWeight: 500, marginTop: 3 }}>{src.title}</div>
                        <div className="txt-10 txt-tert">{src.domain}</div>
                      </div>
                      <a href={src.url} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm" title="Open verified source" style={{ flexShrink: 0 }}><ExternalLink size={13} /></a>
                    </div>
                  );
                })}
              </div>
            </div>

            {result.sections?.length > 0 && (
              <div>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>Synthesized Study Sections ({result.sections.length})</div>
                <div className="fx-col gap-8">
                  {result.sections.map((sec, idx) => (
                    <div key={idx} style={{ padding: '10px 12px', background: 'var(--bg-elevated)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--surface-glass-border)' }}>
                      <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--accent-violet)', marginBottom: 4 }}>{sec.heading}</div>
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', lineHeight: 1.55 }} dangerouslySetInnerHTML={{ __html: sanitizeBasicHtml(sec.summaryHtml) }} />
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="fx jc-sb ai-c fx-wrap" style={{ gap: 10, paddingTop: 4 }}>
              <div className="fx ai-c gap-6" style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
                <Sparkles size={13} color="var(--accent-violet)" />
                <span>Extracted <strong>{result.nodes?.length || 0}</strong> concept(s) &amp; <strong>{result.edges?.length || 0}</strong> link(s){queueToStaging ? ` (${result.added_to_staging || 0} new queued to Staging)` : ''}</span>
              </div>
              <button className="btn btn-success btn-sm" onClick={handleInsert} disabled={!result.sections?.length || inserted}>
                {inserted ? <><CheckCircle2 size={14} /> Included in Note</> : <><FilePlus2 size={14} /> Include in Note</>}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
