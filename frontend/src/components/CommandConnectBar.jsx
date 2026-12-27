import { useState, useEffect, useMemo, useRef } from 'react';
import { Terminal, GitBranch, PlusCircle, X, ArrowRight, ArrowLeftRight, Sparkles, Globe, ShieldCheck, Loader, Search, FileText, Network } from 'lucide-react';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import { NODE_TYPES, PREDICATES, CANONICAL_PREDICATES } from '../lib/mockData';
import * as api from '../lib/api';
import { toPlainText } from '../lib/textUtils';
import toast from 'react-hot-toast';

const PREDICATE_KEYS = CANONICAL_PREDICATES;
const NODE_TYPE_KEYS = Object.keys(NODE_TYPES);

export default function CommandConnectBar() {
  const isOpen = useGraphStore((s) => s.commandModalOpen);
  const prefill = useGraphStore((s) => s.commandPrefill);
  const closeCommandModal = useGraphStore((s) => s.closeCommandModal);
  const openTrustedModal = useGraphStore((s) => s.openTrustedModal);
  const getAllElements = useGraphStore((s) => s.getAllElements);
  const topics = useGraphStore((s) => s.topics);
  const microBlocks = useGraphStore((s) => s.microBlocks);
  const backendElements = useGraphStore((s) => s.backendElements);
  const createManualNode = useGraphStore((s) => s.createManualNode);
  const createManualEdge = useGraphStore((s) => s.createManualEdge);
  const runGraphCommand = useGraphStore((s) => s.runGraphCommand);
  const focusNodeInGraph = useGraphStore((s) => s.focusNodeInGraph);
  const expandTopic = useGraphStore((s) => s.expandTopic);
  const setFocusedTopicId = useGraphStore((s) => s.setFocusedTopicId);
  const setActiveViewMode = useGraphStore((s) => s.setActiveViewMode);
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const notes = useNoteStore((s) => s.notes);
  const setActiveNote = useNoteStore((s) => s.setActiveNote);
  const activeNoteTitle = useNoteStore((s) => s.getActiveNote()?.title || '');

  const [mode, setMode] = useState('find'); // 'find' | 'command' | 'link' | 'node'
  const [findQuery, setFindQuery] = useState('');
  const [commandText, setCommandText] = useState('');
  const [sourceId, setSourceId] = useState('');
  const [predicate, setPredicate] = useState('ENABLES');
  const [linkVerbal, setLinkVerbal] = useState('');
  const [linkRationale, setLinkRationale] = useState('');
  const [targetId, setTargetId] = useState('');
  const [nodeTopic, setNodeTopic] = useState('');
  const [nodeType, setNodeType] = useState('Definition');
  const [nodeTitle, setNodeTitle] = useState('');
  const [nodeContent, setNodeContent] = useState('');
  const [nodeCitations, setNodeCitations] = useState([]);
  const [isDraftingTrusted, setIsDraftingTrusted] = useState(false);
  const [keepOpen, setKeepOpen] = useState(false);
  const [lastActionMsg, setLastActionMsg] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sourceFilter, setSourceFilter] = useState('');
  const [targetFilter, setTargetFilter] = useState('');

  const cmdInputRef = useRef(null);
  const findInputRef = useRef(null);

  const { topicNodes, conceptNodes } = useMemo(() => {
    const { nodes } = getAllElements();
    const tNodes = [];
    const cNodes = [];
    for (const n of nodes) {
      const isTopic = n.data.type === 'Topic' || n.data.type === 'topic';
      if (isTopic) {
        tNodes.push(n.data);
      } else {
        cNodes.push(n.data);
      }
    }
    return { topicNodes: tNodes, conceptNodes: cNodes };
  }, [getAllElements, topics, microBlocks, backendElements]);

  const jumpResults = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    const matchedNotes = (notes || [])
      .filter((n) => !q || (n.title || '').toLowerCase().includes(q) || toPlainText(n.content || '').toLowerCase().includes(q))
      .slice(0, 5);
    const matchedTopics = topicNodes
      .filter((t) => !q || (t.label || '').toLowerCase().includes(q))
      .slice(0, 4);
    const matchedConcepts = conceptNodes
      .filter((c) => !q || (c.label || c.title || '').toLowerCase().includes(q) || (c.parent || '').toLowerCase().includes(q))
      .slice(0, 8);
    return { matchedNotes, matchedTopics, matchedConcepts };
  }, [findQuery, notes, topicNodes, conceptNodes]);

  useEffect(() => {
    if (!isOpen) return;
    setLastActionMsg('');
    setSourceFilter('');
    setTargetFilter('');
    setFindQuery('');
    const nextMode = prefill?.mode || 'find';
    setMode(nextMode);
    if (prefill?.sourceId) {
      setSourceId(prefill.sourceId);
      setCommandText(`${prefill.sourceLabel || prefill.sourceId} -> ENABLES -> `);
    } else {
      setCommandText('');
    }
    if (prefill?.topicName) {
      setNodeTopic(prefill.topicName);
    } else if (activeNoteTitle) {
      setNodeTopic(activeNoteTitle);
    } else if (topicNodes[0]) {
      setNodeTopic(topicNodes[0].label);
    }
    setNodeCitations([]);
    setTimeout(() => {
      if (nextMode === 'find' && findInputRef.current) {
        findInputRef.current.focus();
      } else if (nextMode === 'command' && cmdInputRef.current) {
        cmdInputRef.current.focus();
      }
    }, 50);
  }, [isOpen, prefill, activeNoteTitle, topicNodes]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeCommandModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, closeCommandModal]);

  // Autocomplete candidates for the active segment of the typed command
  const autocompleteMatches = useMemo(() => {
    if (mode !== 'command') return [];
    const trimmed = commandText.trim();
    if (/^(\/(node|add)\b|node:)/i.test(trimmed)) return [];
    const segments = commandText.split('->');
    const currentFrag = (segments[segments.length - 1] || '')
      .replace(/^\/(link|connect)\s+|^connect\s+/i, '')
      .trim()
      .toLowerCase();

    // If we are in the middle segment (index 1 of 2), suggest predicates
    if (segments.length === 2) {
      return [];
    }

    const combined = [
      ...topicNodes.map((t) => ({ id: t.id, label: t.label, sub: 'Topic', insert: `topic:${t.label}` })),
      ...conceptNodes.map((c) => ({ id: c.id, label: c.label, sub: `${c.type} · ${c.parent || ''}`, insert: c.label })),
    ];
    if (!currentFrag) return combined.slice(0, 8);
    return combined
      .filter(
        (item) =>
          item.label.toLowerCase().includes(currentFrag) ||
          item.id.toLowerCase().includes(currentFrag)
      )
      .slice(0, 8);
  }, [mode, commandText, topicNodes, conceptNodes]);

  if (!isOpen) return null;

  const insertToken = (token) => {
    const segments = commandText.split('->');
    if (segments.length <= 1) {
      setCommandText(`${token} -> `);
    } else {
      segments[segments.length - 1] = ` ${token}`;
      setCommandText(segments.join('->'));
    }
    cmdInputRef.current?.focus();
  };

  const insertPredicate = (pred) => {
    const clean = commandText.trimEnd();
    if (clean.endsWith('->')) {
      setCommandText(`${clean} ${pred} -> `);
    } else if (!clean.includes('->')) {
      setCommandText(`${clean} -> ${pred} -> `);
    } else {
      const parts = clean.split('->');
      if (parts.length === 2) {
        setCommandText(`${parts[0].trim()} -> ${pred} -> `);
      } else {
        setCommandText(`${clean} -> ${pred} -> `);
      }
    }
    cmdInputRef.current?.focus();
  };

  const handleRunCommand = async (e) => {
    e.preventDefault();
    if (!commandText.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const res = await runGraphCommand(commandText);
      const msg = res?.message || 'Graph updated';
      toast.success(msg);
      await loadNotes();
      const shouldKeepOpen = keepOpen || res?.action === 'create_node';
      if (shouldKeepOpen) {
        setLastActionMsg(msg);
        setCommandText('');
        cmdInputRef.current?.focus();
      } else {
        closeCommandModal();
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || err.message || 'Command failed');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!sourceId || !targetId || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const created = await createManualEdge({
        source_id: sourceId,
        target_id: targetId,
        predicate,
        verbalLabel: linkVerbal.trim() || undefined,
        rationale: linkRationale.trim() || undefined,
      });
      const vLabel = created?.data?.verbalLabel || PREDICATES[predicate]?.verbal || predicate;
      toast.success(`Connected via "${vLabel}" (${created?.data?.label || predicate})`);
      setLinkVerbal('');
      setLinkRationale('');
      closeCommandModal();
    } catch (err) {
      toast.error(err.response?.data?.detail || err.message || 'Failed to connect nodes');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDraftTrustedNode = async () => {
    const title = nodeTitle.trim();
    if (!title) {
      toast.error('Enter a Concept Title first so we know what to research.');
      return;
    }
    if (!api.isBackendOnline()) {
      toast.error('Backend must be online to research trusted sources.');
      return;
    }
    setIsDraftingTrusted(true);
    try {
      const topicForSearch =
        nodeTopic.trim() && !/^untitled note/i.test(nodeTopic.trim())
          ? nodeTopic.trim()
          : title;
      const res = await api.generateKnowledgeFromHeadings({
        topic_title: topicForSearch,
        headings: [title],
        strict_trusted_only: true,
        include_wikipedia: true,
        queue_to_staging: false,
      });
      const matchingNode = (res?.nodes || []).find((n) => n.type === nodeType) || res?.nodes?.[0];
      const drafted =
        (matchingNode?.content || '').trim() ||
        toPlainText(res?.sections?.[0]?.summaryHtml || '');
      if (drafted) {
        setNodeContent(drafted);
        setNodeCitations(matchingNode?.citations || res?.sources || []);
        toast.success(`Drafted from ${res?.sources?.length || 0} trusted source(s)`);
      } else {
        toast.error(res?.message || 'Could not synthesize a definition from trusted sources.');
      }
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to draft from trusted sources');
    } finally {
      setIsDraftingTrusted(false);
    }
  };

  const handleCreateNode = async (e) => {
    e.preventDefault();
    if (!nodeTopic.trim() || !nodeTitle.trim() || !nodeContent.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await createManualNode({
        topic_name: nodeTopic.trim(),
        type: nodeType,
        title: nodeTitle.trim(),
        content: nodeContent.trim(),
        citations: nodeCitations,
      });
      toast.success(`Added ${nodeType}: ${nodeTitle.trim()}`);
      await loadNotes();
      setNodeTitle('');
      setNodeContent('');
      setNodeCitations([]);
      closeCommandModal();
    } catch (err) {
      toast.error(err.response?.data?.detail || err.message || 'Failed to create concept');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="kgms-modal-backdrop" onClick={closeCommandModal}>
      <div className="kgms-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="kgms-modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
            <Sparkles size={16} color="var(--accent-violet)" />
            <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>
              Universal Omnibar &amp; Knowledge Builder
            </span>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={closeCommandModal} title="Close (Esc)">
            <X size={15} />
          </button>
        </div>

        {/* Mode Tabs */}
        <div className="filter-tabs" style={{ padding: '0 var(--space-3)', flexWrap: 'wrap' }}>
          <button
            className={`tab-btn ${mode === 'find' ? 'active' : ''}`}
            onClick={() => setMode('find')}
          >
            <Search size={13} />
            Jump / Find
          </button>
          <button
            className={`tab-btn ${mode === 'command' ? 'active' : ''}`}
            onClick={() => setMode('command')}
          >
            <Terminal size={13} />
            Command
          </button>
          <button
            className={`tab-btn ${mode === 'link' ? 'active' : ''}`}
            onClick={() => setMode('link')}
          >
            <GitBranch size={13} />
            Connect
          </button>
          <button
            className={`tab-btn ${mode === 'node' ? 'active' : ''}`}
            onClick={() => setMode('node')}
          >
            <PlusCircle size={13} />
            New Concept
          </button>
          <button
            type="button"
            className="tab-btn"
            onClick={() => {
              const title = nodeTitle.trim();
              closeCommandModal();
              openTrustedModal({
                topicTitle: nodeTopic || activeNoteTitle,
                headings: title ? [title] : undefined,
              });
            }}
            style={{ color: '#4ade80' }}
          >
            <Globe size={13} />
            Research
          </button>
        </div>

        <div style={{ padding: 'var(--space-4)' }}>
          {mode === 'find' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <input
                ref={findInputRef}
                type="text"
                className="form-input"
                placeholder="Search notes, topics, concepts — or type A -> ENABLES -> B..."
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  if (findQuery.includes('->')) {
                    setCommandText(findQuery);
                    setMode('command');
                    return;
                  }
                  const firstConcept = jumpResults.matchedConcepts[0];
                  const firstTopic = jumpResults.matchedTopics[0];
                  const firstNote = jumpResults.matchedNotes[0];
                  if (firstConcept) {
                    focusNodeInGraph(firstConcept.id);
                    closeCommandModal();
                  } else if (firstTopic) {
                    setActiveViewMode('graph');
                    setFocusedTopicId(firstTopic.id);
                    expandTopic(firstTopic.id);
                    closeCommandModal();
                  } else if (firstNote) {
                    setActiveNote(firstNote.id);
                    closeCommandModal();
                  }
                }}
                style={{ width: '100%' }}
              />

              {findQuery.includes('->') && (
                <button
                  type="button"
                  className="kgms-autocomplete-item"
                  style={{
                    borderRadius: 'var(--radius-sm)',
                    border: '1px solid rgba(139, 92, 246, 0.45)',
                    background: 'rgba(139, 92, 246, 0.1)',
                  }}
                  onClick={() => {
                    setCommandText(findQuery);
                    setMode('command');
                  }}
                >
                  <span style={{ color: '#ddd6fe', fontWeight: 600 }}>
                    Run Graph Command: <code>{findQuery}</code>
                  </span>
                  <ArrowRight size={13} style={{ color: '#a78bfa' }} />
                </button>
              )}

              <div className="kgms-autocomplete-list" style={{ maxHeight: 280 }}>
                {jumpResults.matchedConcepts.map((c) => (
                  <button
                    key={`c-${c.id}`}
                    type="button"
                    className="kgms-autocomplete-item"
                    onClick={() => {
                      focusNodeInGraph(c.id);
                      closeCommandModal();
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)' }}>
                      <Network size={12} style={{ color: '#22d3ee' }} />
                      <strong>{c.label || c.title}</strong>
                      {c.parent && (
                        <span style={{ color: 'var(--text-tertiary)', fontSize: 10 }}>
                          in {c.parent}
                        </span>
                      )}
                    </span>
                    <span className="kgms-ctx-shortcut">Concept</span>
                  </button>
                ))}
                {jumpResults.matchedTopics.map((t) => (
                  <button
                    key={`t-${t.id}`}
                    type="button"
                    className="kgms-autocomplete-item"
                    onClick={() => {
                      setActiveViewMode('graph');
                      setFocusedTopicId(t.id);
                      expandTopic(t.id);
                      closeCommandModal();
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: '#c4b5fd' }}>
                      <GitBranch size={12} />
                      <strong>{t.label}</strong>
                    </span>
                    <span className="kgms-ctx-shortcut">Focus Topic</span>
                  </button>
                ))}
                {jumpResults.matchedNotes.map((n) => (
                  <button
                    key={`n-${n.id}`}
                    type="button"
                    className="kgms-autocomplete-item"
                    onClick={() => {
                      setActiveNote(n.id);
                      closeCommandModal();
                    }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-primary)' }}>
                      <FileText size={12} style={{ color: '#4ade80' }} />
                      <strong>{n.title}</strong>
                    </span>
                    <span className="kgms-ctx-shortcut">Open Note</span>
                  </button>
                ))}
                {jumpResults.matchedConcepts.length === 0 &&
                  jumpResults.matchedTopics.length === 0 &&
                  jumpResults.matchedNotes.length === 0 && (
                    <div style={{ padding: '12px', fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
                      No matching notes or concepts. Switch tabs above to create or connect!
                    </div>
                  )}
              </div>
            </div>
          )}

          {mode === 'command' && (
            <form onSubmit={handleRunCommand}>
              <input
                ref={cmdInputRef}
                type="text"
                className="query-input"
                style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
                placeholder="A -> builds on -> B  or  /node Topic | Type | Title | Explanation"
                value={commandText}
                onChange={(e) => setCommandText(e.target.value)}
              />
              {lastActionMsg && (
                <div style={{ marginTop: 6, fontSize: 11, color: '#4ade80' }}>
                  ✓ {lastActionMsg} — enter another command or press Esc when done.
                </div>
              )}

              {/* Quick Predicate Chips */}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: 'var(--space-3)' }}>
                {PREDICATE_KEYS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => insertPredicate(PREDICATES[p]?.verbal || p)}
                    className="kgms-chip-btn"
                    title={PREDICATES[p]?.description}
                    style={{ borderColor: `${PREDICATES[p]?.color || '#8b5cf6'}55`, color: PREDICATES[p]?.color || '#fafafa' }}
                  >
                    {PREDICATES[p]?.verbal || p}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setCommandText(`/node ${nodeTopic || 'General'} | Example |  | `)}
                  className="kgms-chip-btn"
                >
                  /node template
                </button>
              </div>

              {/* Autocomplete Matches */}
              {autocompleteMatches.length > 0 && (
                <div className="kgms-autocomplete-list">
                  {autocompleteMatches.map((item) => (
                    <button
                      key={`${item.sub}-${item.id}`}
                      type="button"
                      className="kgms-autocomplete-item"
                      onClick={() => insertToken(item.insert)}
                    >
                      <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{item.label}</span>
                      <span style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>{item.sub}</span>
                    </button>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 'var(--space-3)', fontSize: '11px', color: 'var(--text-tertiary)', lineHeight: 1.5 }}>
                Syntax: <code>Source -&gt; verbal phrase or PREDICATE -&gt; Target</code> (supports natural verbs like{' '}
                <code>builds on</code>, passive <code>is enabled by</code>, or custom phrases) or{' '}
                <code>/node Topic | Type | Title | Explanation</code>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-tertiary)', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={keepOpen}
                    onChange={(e) => setKeepOpen(e.target.checked)}
                  />
                  Stay open after edges too
                </label>
                <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>
                    Done (Esc)
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting || !commandText.trim()}>
                    {isSubmitting ? 'Running…' : 'Execute Command'}
                  </button>
                </div>
              </div>
            </form>
          )}

          {mode === 'link' && (
            <form onSubmit={handleCreateLink} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label className="kgms-field-label" style={{ marginBottom: 0 }}>Source (Topic or Concept)</label>
                  <input
                    type="text"
                    className="query-input"
                    placeholder="Filter source..."
                    value={sourceFilter}
                    onChange={(e) => setSourceFilter(e.target.value)}
                    style={{ width: 170, fontSize: 11, padding: '2px 8px', height: 24 }}
                  />
                </div>
                <select className="query-input" value={sourceId} onChange={(e) => setSourceId(e.target.value)} required>
                  <option value="">Select source…</option>
                  {topicNodes.filter((t) => !sourceFilter || t.label.toLowerCase().includes(sourceFilter.toLowerCase())).length > 0 && (
                    <optgroup label="Topics">
                      {topicNodes
                        .filter((t) => !sourceFilter || t.label.toLowerCase().includes(sourceFilter.toLowerCase()))
                        .map((t) => (
                          <option key={`t-${t.id}`} value={`topic:${t.label}`}>
                            [Topic] {t.label}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {conceptNodes.filter((c) => !sourceFilter || `${c.label} ${c.parent || ''}`.toLowerCase().includes(sourceFilter.toLowerCase())).length > 0 && (
                    <optgroup label="Concept MicroBlocks">
                      {conceptNodes
                        .filter((c) => !sourceFilter || `${c.label} ${c.parent || ''}`.toLowerCase().includes(sourceFilter.toLowerCase()))
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            [{c.type}] {c.label} ({c.parent || 'General'})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <div style={{ flex: 1 }}>
                  <label className="kgms-field-label">Relationship Category (Cognitive Type)</label>
                  <select className="query-input" value={predicate} onChange={(e) => setPredicate(e.target.value)}>
                    {PREDICATE_KEYS.map((p) => (
                      <option key={p} value={p}>
                        {PREDICATES[p]?.label} ({p}) — {PREDICATES[p]?.category}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  style={{ marginTop: 18 }}
                  onClick={() => { setSourceId(targetId); setTargetId(sourceId); }}
                  title="Swap direction"
                >
                  <ArrowLeftRight size={14} />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)' }}>
                <div>
                  <label className="kgms-field-label">Verbal Linking Phrase (optional)</label>
                  <input
                    type="text"
                    className="query-input"
                    placeholder={`Default: "${PREDICATES[predicate]?.verbal || 'relates to'}"`}
                    value={linkVerbal}
                    onChange={(e) => setLinkVerbal(e.target.value)}
                  />
                </div>
                <div>
                  <label className="kgms-field-label">Why / Rationale (optional)</label>
                  <input
                    type="text"
                    className="query-input"
                    placeholder="1-sentence explanation for recall..."
                    value={linkRationale}
                    onChange={(e) => setLinkRationale(e.target.value)}
                  />
                </div>
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label className="kgms-field-label" style={{ marginBottom: 0 }}>Target (Topic or Concept)</label>
                  <input
                    type="text"
                    className="query-input"
                    placeholder="Filter target..."
                    value={targetFilter}
                    onChange={(e) => setTargetFilter(e.target.value)}
                    style={{ width: 170, fontSize: 11, padding: '2px 8px', height: 24 }}
                  />
                </div>
                <select className="query-input" value={targetId} onChange={(e) => setTargetId(e.target.value)} required>
                  <option value="">Select target…</option>
                  {topicNodes.filter((t) => !targetFilter || t.label.toLowerCase().includes(targetFilter.toLowerCase())).length > 0 && (
                    <optgroup label="Topics">
                      {topicNodes
                        .filter((t) => !targetFilter || t.label.toLowerCase().includes(targetFilter.toLowerCase()))
                        .map((t) => (
                          <option key={`t-${t.id}`} value={`topic:${t.label}`}>
                            [Topic] {t.label}
                          </option>
                        ))}
                    </optgroup>
                  )}
                  {conceptNodes.filter((c) => !targetFilter || `${c.label} ${c.parent || ''}`.toLowerCase().includes(targetFilter.toLowerCase())).length > 0 && (
                    <optgroup label="Concept MicroBlocks">
                      {conceptNodes
                        .filter((c) => !targetFilter || `${c.label} ${c.parent || ''}`.toLowerCase().includes(targetFilter.toLowerCase()))
                        .map((c) => (
                          <option key={c.id} value={c.id}>
                            [{c.type}] {c.label} ({c.parent || 'General'})
                          </option>
                        ))}
                    </optgroup>
                  )}
                </select>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>Cancel</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting || !sourceId || !targetId}>
                  <ArrowRight size={14} /> Create Connection
                </button>
              </div>
            </form>
          )}

          {mode === 'node' && (
            <form onSubmit={handleCreateNode} style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
                <div>
                  <label className="kgms-field-label">Parent Topic</label>
                  <input
                    list="kgms-topic-options"
                    className="query-input"
                    placeholder="Existing or new topic name…"
                    value={nodeTopic}
                    onChange={(e) => setNodeTopic(e.target.value)}
                    required
                  />
                  <datalist id="kgms-topic-options">
                    {topicNodes.map((t) => (
                      <option key={t.id} value={t.label} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="kgms-field-label">Concept Type</label>
                  <select className="query-input" value={nodeType} onChange={(e) => setNodeType(e.target.value)}>
                    {NODE_TYPE_KEYS.map((t) => (
                      <option key={t} value={t}>{t}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="kgms-field-label">Concept Title (2–5 words)</label>
                <input
                  type="text"
                  className="query-input"
                  placeholder="e.g. Vanishing Gradient Problem"
                  value={nodeTitle}
                  onChange={(e) => setNodeTitle(e.target.value)}
                  required
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                  <label className="kgms-field-label" style={{ marginBottom: 0 }}>
                    Explanation (in your own words)
                  </label>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={handleDraftTrustedNode}
                    disabled={isDraftingTrusted || !nodeTitle.trim()}
                    title="Research reputable sources and draft an explanation automatically"
                    style={{ fontSize: 11, color: '#4ade80', padding: '2px 8px' }}
                  >
                    {isDraftingTrusted ? (
                      <><Loader size={12} className="animate-spin" /> Researching…</>
                    ) : (
                      <><ShieldCheck size={12} /> Draft from Trusted Sources</>
                    )}
                  </button>
                </div>
                <textarea
                  rows={3}
                  className="query-input"
                  placeholder="Explain the core mechanism, advantage, limitation, or click 'Draft from Trusted Sources'..."
                  value={nodeContent}
                  onChange={(e) => setNodeContent(e.target.value)}
                  required
                />
                {nodeCitations.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                    {nodeCitations.map((c, i) => (
                      <span
                        key={i}
                        style={{
                          fontSize: 10,
                          padding: '1px 6px',
                          borderRadius: 4,
                          background: 'rgba(34, 197, 94, 0.1)',
                          color: '#4ade80',
                          border: '1px solid rgba(34, 197, 94, 0.25)',
                        }}
                      >
                        [{c.id}] {c.domain || c.provider}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>Cancel</button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={isSubmitting || !nodeTopic.trim() || !nodeTitle.trim() || !nodeContent.trim()}
                >
                  <PlusCircle size={14} /> Add Concept
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
