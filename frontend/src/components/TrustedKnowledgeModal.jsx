import { useState, useEffect, useMemo } from 'react';
import {
  Globe,
  X,
  Plus,
  Trash2,
  ShieldCheck,
  ExternalLink,
  FilePlus2,
  Sparkles,
  CheckCircle2,
  Loader,
} from 'lucide-react';
import * as api from '../lib/api';
import useStagingStore from '../stores/stagingStore';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import { isStubContent, extractHeadingsFromContent } from '../lib/textUtils';
import toast from 'react-hot-toast';

const TRUST_BADGE_META = {
  PEER_REVIEWED: { label: 'Peer-Reviewed', color: '#22c55e', bg: 'rgba(34, 197, 94, 0.12)' },
  INSTITUTIONAL: { label: 'Institutional / Docs', color: '#3b82f6', bg: 'rgba(59, 130, 246, 0.12)' },
  REFERENCE: { label: 'Reference', color: '#06b6d4', bg: 'rgba(6, 182, 212, 0.12)' },
  USER_PROVIDED: { label: 'User Source', color: '#8b5cf6', bg: 'rgba(139, 92, 246, 0.12)' },
};

/**
 * Strict HTML sanitizer for LLM-synthesized section previews — keeps only
 * safe structural formatting tags and strips all attributes/scripts/handlers.
 */
function sanitizeBasicHtml(html) {
  if (!html) return '';
  const ALLOWED = new Set(['P', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'CODE', 'BR', 'H2', 'H3', 'H4']);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const walk = (node) => {
    const out = [];
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        out.push(document.createTextNode(child.textContent || ''));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (child.tagName === 'SCRIPT' || child.tagName === 'STYLE') continue;
        const inner = walk(child);
        if (ALLOWED.has(child.tagName)) {
          const el = document.createElement(child.tagName.toLowerCase());
          inner.forEach((n) => el.appendChild(n));
          out.push(el);
        } else {
          inner.forEach((n) => out.push(n));
        }
      }
    }
    return out;
  };
  const wrapper = document.createElement('div');
  walk(doc.body).forEach((n) => wrapper.appendChild(n));
  return wrapper.innerHTML;
}

export default function TrustedKnowledgeModal({
  isOpen: propIsOpen,
  onClose: propOnClose,
  noteId: propNoteId,
  topicTitle: propTopicTitle,
  htmlContent: propHtmlContent,
  onInsertIntoNote,
}) {
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);
  const storeIsOpen = useGraphStore((s) => s.trustedModalOpen);
  const prefill = useGraphStore((s) => s.trustedModalPrefill);
  const closeTrustedModal = useGraphStore((s) => s.closeTrustedModal);
  const getAllElements = useGraphStore((s) => s.getAllElements);

  const activeNote = useNoteStore((s) => s.getActiveNote());
  const draftTitle = useNoteStore((s) => s.draftTitle);
  const draftContent = useNoteStore((s) => s.draftContent);
  const appendTrustedSectionsToNote = useNoteStore((s) => s.appendTrustedSectionsToNote);

  const isOpen = Boolean(propIsOpen || storeIsOpen);
  const effectiveNoteId = prefill?.noteId !== undefined ? prefill.noteId : (propNoteId ?? activeNote?.id ?? null);
  const initialTopicTitle =
    prefill?.topicTitle ??
    propTopicTitle ??
    (activeNote ? (draftTitle || activeNote.title) : '');
  const effectiveContent =
    prefill?.existingContent ??
    propHtmlContent ??
    (activeNote ? (draftContent || activeNote.content) : '');

  const detectedHeadings = useMemo(() => {
    if (Array.isArray(prefill?.headings) && prefill.headings.length > 0) {
      return prefill.headings;
    }
    const fromHtml = extractHeadingsFromContent(effectiveContent, '');
    if (fromHtml.length > 0) return fromHtml;

    // Fallback: pull child MicroBlocks under the active topic (prioritizing stubs needing elaboration)
    if (initialTopicTitle) {
      const { nodes } = getAllElements();
      const childBlocks = nodes
        .filter((n) => n.data.type !== 'Topic' && n.data.parent === initialTopicTitle)
        .map((n) => n.data);
      const stubTitles = childBlocks.filter((b) => isStubContent(b.content)).map((b) => b.label).filter(Boolean);
      if (stubTitles.length > 0) return stubTitles;
    }

    if (initialTopicTitle && !/^untitled note/i.test(initialTopicTitle.trim())) {
      return [initialTopicTitle.trim()];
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
    setHeadings(detectedHeadings.length > 0 ? detectedHeadings : ['']);
    setResult(null);
    setInserted(false);
  }, [isOpen, initialTopicTitle, detectedHeadings]);

  const handleClose = () => {
    if (propOnClose) propOnClose();
    closeTrustedModal();
  };

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (propOnClose) propOnClose();
        closeTrustedModal();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [isOpen, propOnClose, closeTrustedModal]);

  if (!isOpen) return null;

  const handleAddHeading = () => {
    const trimmed = newHeading.trim();
    if (!trimmed) return;
    setHeadings((prev) => [...prev.filter((h) => h.trim() !== ''), trimmed]);
    setNewHeading('');
  };

  const handleUpdateHeading = (idx, val) => {
    setHeadings((prev) => prev.map((h, i) => (i === idx ? val : h)));
  };

  const handleRemoveHeading = (idx) => {
    setHeadings((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleGenerate = async () => {
    const cleanHeadings = headings.map((h) => h.trim()).filter(Boolean);
    if (cleanHeadings.length === 0) {
      toast.error('Add at least one heading or concept to research.');
      return;
    }

    if (!api.isBackendOnline()) {
      toast.error('Backend is offline. Start the local server to research trusted sources.');
      return;
    }

    setIsGenerating(true);
    setResult(null);
    setInserted(false);

    const customUrls = customUrlsText
      .split(/\r?\n/)
      .map((u) => u.trim())
      .filter(Boolean);

    const resolvedTopic =
      (targetTopic && !/^untitled note/i.test(targetTopic.trim()) ? targetTopic.trim() : '') ||
      targetTopic.trim() ||
      cleanHeadings[0] ||
      'General';

    try {
      const res = await api.generateKnowledgeFromHeadings({
        note_id: effectiveNoteId,
        topic_title: resolvedTopic,
        headings: cleanHeadings,
        existing_content: effectiveContent || '',
        strict_trusted_only: strictTrustedOnly,
        include_wikipedia: includeWikipedia,
        custom_urls: customUrls,
        queue_to_staging: queueToStaging,
      });
      setResult(res);
      if (res.status === 'no_sources') {
        toast.error(res.message);
      } else {
        toast.success(res.message || 'Generated grounded knowledge');
        if (queueToStaging && res.added_to_staging > 0) {
          await loadStagingItems();
        }
      }
    } catch (err) {
      console.error('Trusted heading generation failed:', err);
      toast.error(err.response?.data?.detail || 'Failed to generate knowledge from trusted sources');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleInsert = async () => {
    if (!result || !result.sections?.length) return;
    const safeSections = result.sections.map((s) => ({
      ...s,
      summaryHtml: sanitizeBasicHtml(s.summaryHtml),
    }));
    const resolvedTopic = targetTopic.trim() || result.topic_title || 'General';
    if (onInsertIntoNote) {
      onInsertIntoNote(safeSections, result.sources);
    } else {
      await appendTrustedSectionsToNote({
        noteId: effectiveNoteId,
        topicTitle: resolvedTopic,
        sections: safeSections,
        sources: result.sources,
      });
    }
    setInserted(true);
    toast.success('Included source-cited sections into your note');
  };

  const isUntitled = !targetTopic.trim() || /^untitled note/i.test(targetTopic.trim());

  return (
    <div className="kgms-modal-backdrop" onClick={handleClose}>
      <div
        className="kgms-modal-card"
        style={{ maxWidth: 720, maxHeight: '86vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kgms-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <ShieldCheck size={17} color="#22c55e" />
            <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
              Research &amp; Generate Knowledge from Trusted Sources
            </span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={handleClose} title="Close">
            <X size={15} />
          </button>
        </div>

        <div style={{ padding: 'var(--space-4)', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
          {/* Target Topic / Note */}
          <div>
            <label className="kgms-field-label">
              Target Topic / Note Title
            </label>
            <input
              type="text"
              className="query-input"
              placeholder="e.g. Neural Network Optimization"
              value={targetTopic}
              onChange={(e) => setTargetTopic(e.target.value)}
            />
            {isUntitled && (
              <div style={{ fontSize: 11, color: 'var(--node-example)', marginTop: 4 }}>
                Tip: Give this note a meaningful topic title so extracted concepts group cleanly in your graph.
              </div>
            )}
          </div>

          {/* Headings List */}
          <div>
            <label className="kgms-field-label">
              Topics or Headings to Research &amp; Synthesize
            </label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
              {headings.map((h, idx) => (
                <div key={idx} style={{ display: 'flex', gap: '6px' }}>
                  <input
                    type="text"
                    className="query-input"
                    placeholder="e.g. Vanishing Gradient Problem"
                    value={h}
                    onChange={(e) => handleUpdateHeading(idx, e.target.value)}
                  />
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => handleRemoveHeading(idx)}
                    title="Remove heading"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: '6px', marginTop: 2 }}>
                <input
                  type="text"
                  className="query-input"
                  placeholder="Add another heading..."
                  value={newHeading}
                  onChange={(e) => setNewHeading(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddHeading();
                    }
                  }}
                />
                <button type="button" className="btn btn-secondary btn-sm" onClick={handleAddHeading}>
                  <Plus size={13} /> Add
                </button>
              </div>
            </div>
          </div>

          {/* Trust & Output Controls */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={strictTrustedOnly}
                  onChange={(e) => setStrictTrustedOnly(e.target.checked)}
                />
                <span>Restrict to reputable academic, .edu/.gov & official docs</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={includeWikipedia}
                  onChange={(e) => setIncludeWikipedia(e.target.checked)}
                />
                <span>Include Wikipedia vetted summaries</span>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={queueToStaging}
                  onChange={(e) => setQueueToStaging(e.target.checked)}
                />
                <span>Queue extracted MicroBlocks & edges to Staging Inbox</span>
              </label>
            </div>

            <div>
              <label className="kgms-field-label">Optional Trusted URLs (one per line)</label>
              <textarea
                rows={3}
                className="query-input"
                placeholder="https://plato.stanford.edu/..."
                value={customUrlsText}
                onChange={(e) => setCustomUrlsText(e.target.value)}
                style={{ fontSize: 'var(--text-xs)' }}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={handleGenerate}
              disabled={isGenerating}
            >
              {isGenerating ? (
                <><Loader size={14} className="animate-spin" /> Researching & Synthesizing…</>
              ) : (
                <><Globe size={14} /> Research & Generate</>
              )}
            </button>
          </div>

          {/* Results Preview */}
          {result && result.sources?.length > 0 && (
            <div style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
              {/* Verified Sources */}
              <div>
                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShieldCheck size={14} color="#22c55e" />
                  Verified Reputable Sources ({result.sources.length})
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {result.sources.map((src) => {
                    const badge = TRUST_BADGE_META[src.trustTier] || TRUST_BADGE_META.REFERENCE;
                    return (
                      <div
                        key={src.id}
                        style={{
                          padding: '8px 10px',
                          background: 'var(--bg-primary)',
                          border: '1px solid var(--surface-glass-border)',
                          borderRadius: 'var(--radius-sm)',
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: 700, fontSize: 11, color: 'var(--accent-cyan)' }}>[{src.id}]</span>
                            <span
                              style={{
                                fontSize: 10,
                                fontWeight: 600,
                                padding: '1px 6px',
                                borderRadius: 4,
                                color: badge.color,
                                background: badge.bg,
                              }}
                            >
                              {badge.label} · {src.provider}
                            </span>
                            {src.publishedYear && (
                              <span style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>{src.publishedYear}</span>
                            )}
                            {typeof src.citationCount === 'number' && src.citationCount > 0 && (
                              <span style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>
                                {src.citationCount.toLocaleString()} citations
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-primary)', fontWeight: 500, marginTop: 3 }}>
                            {src.title}
                          </div>
                          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>{src.domain}</div>
                        </div>
                        <a
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-ghost btn-sm"
                          title="Open verified source"
                          style={{ flexShrink: 0 }}
                        >
                          <ExternalLink size={13} />
                        </a>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Heading Sections Preview */}
              {result.sections?.length > 0 && (
                <div>
                  <div style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>
                    Synthesized Study Sections ({result.sections.length})
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {result.sections.map((sec, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: '10px 12px',
                          background: 'var(--bg-elevated)',
                          borderRadius: 'var(--radius-sm)',
                          border: '1px solid var(--surface-glass-border)',
                        }}
                      >
                        <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', color: 'var(--accent-violet)', marginBottom: 4 }}>
                          {sec.heading}
                        </div>
                        <div
                          style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', lineHeight: 1.55 }}
                          dangerouslySetInnerHTML={{ __html: sanitizeBasicHtml(sec.summaryHtml) }}
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Graph Proposals + Include Action */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, paddingTop: 4 }}>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Sparkles size={13} color="var(--accent-violet)" />
                  <span>
                    Extracted <strong>{result.nodes?.length || 0}</strong> concept(s) & <strong>{result.edges?.length || 0}</strong> link(s)
                    {queueToStaging ? ` (${result.added_to_staging || 0} new queued to Staging)` : ''}
                  </span>
                </div>

                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <button
                    className="btn btn-success btn-sm"
                    onClick={handleInsert}
                    disabled={!result.sections?.length || inserted}
                  >
                    {inserted ? (
                      <><CheckCircle2 size={14} /> Included in Note</>
                    ) : (
                      <><FilePlus2 size={14} /> Include in Note</>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
