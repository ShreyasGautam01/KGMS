import { useState, useEffect, useMemo, useRef } from 'react';
import { Terminal, GitBranch, PlusCircle, ArrowRight, ArrowLeftRight, Sparkles, Globe, ShieldCheck, Loader, Search, FileText, Network } from 'lucide-react';
import toast from 'react-hot-toast';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import * as api from '../lib/api';
import { apiDetail } from '../lib/api';
import { NODE_TYPES, PREDICATES, CANONICAL_PREDICATES } from '../lib/mockData';
import { toPlainText } from '../lib/textUtils';
import { Modal, PredicateSelect } from './ui';

const NODE_TYPE_KEYS = Object.keys(NODE_TYPES);

function EndpointSelector({ label, placeholder, filterPlaceholder, value, onChange, filter, onFilter, topicNodes, conceptNodes }) {
  const q = filter.trim().toLowerCase();
  const filteredTopics = topicNodes.filter((t) => !q || t.label.toLowerCase().includes(q));
  const filteredConcepts = conceptNodes.filter((c) => !q || `${c.label} ${c.parent || ''}`.toLowerCase().includes(q));
  return (
    <div>
      <div className="fx jc-sb ai-c" style={{ marginBottom: 4 }}>
        <label className="kgms-field-label" style={{ marginBottom: 0 }}>{label}</label>
        <input type="text" className="query-input" placeholder={filterPlaceholder} value={filter} onChange={(e) => onFilter(e.target.value)} style={{ width: 170, fontSize: 11, padding: '2px 8px', height: 24 }} />
      </div>
      <select className="query-input" value={value} onChange={(e) => onChange(e.target.value)} required>
        <option value="">{placeholder}</option>
        {filteredTopics.length > 0 && (
          <optgroup label="Topics">
            {filteredTopics.map((t) => <option key={`t-${t.id}`} value={`topic:${t.label}`}>[Topic] {t.label}</option>)}
          </optgroup>
        )}
        {filteredConcepts.length > 0 && (
          <optgroup label="Concept MicroBlocks">
            {filteredConcepts.map((c) => <option key={c.id} value={c.id}>[{c.type}] {c.label} ({c.parent || 'General'})</option>)}
          </optgroup>
        )}
      </select>
    </div>
  );
}

export default function CommandConnectBar() {
  const {
    commandModalOpen: isOpen, commandPrefill: prefill, closeCommandModal, openTrustedModal, getAllElements,
    topics, microBlocks, backendElements, createManualNode, createManualEdge, runGraphCommand,
    focusNodeInGraph, expandTopic, setFocusedTopicId, setActiveViewMode,
  } = useGraphStore();
  const { loadNotes, notes, setActiveNote } = useNoteStore();
  const activeNoteTitle = useNoteStore((s) => s.getActiveNote()?.title || '');

  const [mode, setMode] = useState('find');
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
    const tNodes = [], cNodes = [];
    for (const n of getAllElements().nodes) {
      (n.data.type === 'Topic' || n.data.type === 'topic' ? tNodes : cNodes).push(n.data);
    }
    return { topicNodes: tNodes, conceptNodes: cNodes };
  }, [getAllElements, topics, microBlocks, backendElements]);

  const jumpResults = useMemo(() => {
    const q = findQuery.trim().toLowerCase();
    return {
      matchedNotes: (notes || []).filter((n) => !q || (n.title || '').toLowerCase().includes(q) || toPlainText(n.content || '').toLowerCase().includes(q)).slice(0, 5),
      matchedTopics: topicNodes.filter((t) => !q || (t.label || '').toLowerCase().includes(q)).slice(0, 4),
      matchedConcepts: conceptNodes.filter((c) => !q || (c.label || c.title || '').toLowerCase().includes(q) || (c.parent || '').toLowerCase().includes(q)).slice(0, 8),
    };
  }, [findQuery, notes, topicNodes, conceptNodes]);

  useEffect(() => {
    if (!isOpen) return;
    setLastActionMsg(''); setSourceFilter(''); setTargetFilter(''); setFindQuery(''); setNodeCitations([]);
    const nextMode = prefill?.mode || 'find';
    setMode(nextMode);
    if (prefill?.sourceId) {
      setSourceId(prefill.sourceId);
      setCommandText(`${prefill.sourceLabel || prefill.sourceId} -> ENABLES -> `);
    } else setCommandText('');
    setNodeTopic(prefill?.topicName || activeNoteTitle || topicNodes[0]?.label || '');
    setTimeout(() => (nextMode === 'find' ? findInputRef : nextMode === 'command' ? cmdInputRef : null)?.current?.focus(), 50);
  }, [isOpen, prefill, activeNoteTitle, topicNodes]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e) => e.key === 'Escape' && (e.stopPropagation(), closeCommandModal());
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, closeCommandModal]);

  const autocompleteMatches = useMemo(() => {
    if (mode !== 'command' || /^(\/(node|add)\b|node:)/i.test(commandText.trim())) return [];
    const segs = commandText.split('->');
    if (segs.length === 2) return [];
    const frag = (segs[segs.length - 1] || '').replace(/^\/(link|connect)\s+|^connect\s+/i, '').trim().toLowerCase();
    const all = [
      ...topicNodes.map((t) => ({ id: t.id, label: t.label, sub: 'Topic', insert: `topic:${t.label}` })),
      ...conceptNodes.map((c) => ({ id: c.id, label: c.label, sub: `${c.type} · ${c.parent || ''}`, insert: c.label })),
    ];
    return (frag ? all.filter((x) => x.label.toLowerCase().includes(frag) || x.id.toLowerCase().includes(frag)) : all).slice(0, 8);
  }, [mode, commandText, topicNodes, conceptNodes]);

  const insertToken = (token) => {
    const segs = commandText.split('->');
    setCommandText(segs.length <= 1 ? `${token} -> ` : [...segs.slice(0, -1), ` ${token}`].join('->'));
    cmdInputRef.current?.focus();
  };

  const insertPredicate = (pred) => {
    const clean = commandText.trimEnd();
    const parts = clean.split('->');
    setCommandText(
      clean.endsWith('->') ? `${clean} ${pred} -> `
        : !clean.includes('->') ? `${clean} -> ${pred} -> `
        : parts.length === 2 ? `${parts[0].trim()} -> ${pred} -> `
        : `${clean} -> ${pred} -> `
    );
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
      if (keepOpen || res?.action === 'create_node') {
        setLastActionMsg(msg); setCommandText(''); cmdInputRef.current?.focus();
      } else closeCommandModal();
    } catch (err) { toast.error(apiDetail(err, 'Command failed')); }
    finally { setIsSubmitting(false); }
  };

  const handleCreateLink = async (e) => {
    e.preventDefault();
    if (!sourceId || !targetId || isSubmitting) return;
    setIsSubmitting(true);
    try {
      const created = await createManualEdge({ source_id: sourceId, target_id: targetId, predicate, verbalLabel: linkVerbal.trim() || undefined, rationale: linkRationale.trim() || undefined });
      const vLabel = created?.data?.verbalLabel || PREDICATES[predicate]?.verbal || predicate;
      toast.success(`Connected via "${vLabel}" (${created?.data?.label || predicate})`);
      setLinkVerbal(''); setLinkRationale(''); closeCommandModal();
    } catch (err) { toast.error(apiDetail(err, 'Failed to connect nodes')); }
    finally { setIsSubmitting(false); }
  };

  const handleDraftTrustedNode = async () => {
    const title = nodeTitle.trim();
    if (!title) return toast.error('Enter a Concept Title first so we know what to research.');
    if (!api.isBackendOnline()) return toast.error('Backend must be online to research trusted sources.');
    setIsDraftingTrusted(true);
    try {
      const topic = nodeTopic.trim() && !/^untitled note/i.test(nodeTopic.trim()) ? nodeTopic.trim() : title;
      const res = await api.generateKnowledgeFromHeadings({ topic_title: topic, headings: [title], strict_trusted_only: true, include_wikipedia: true, queue_to_staging: false });
      const match = (res?.nodes || []).find((n) => n.type === nodeType) || res?.nodes?.[0];
      const drafted = (match?.content || '').trim() || toPlainText(res?.sections?.[0]?.summaryHtml || '');
      if (drafted) {
        setNodeContent(drafted); setNodeCitations(match?.citations || res?.sources || []);
        toast.success(`Drafted from ${res?.sources?.length || 0} trusted source(s)`);
      } else toast.error(res?.message || 'Could not synthesize a definition from trusted sources.');
    } catch (err) { toast.error(apiDetail(err, 'Failed to draft from trusted sources')); }
    finally { setIsDraftingTrusted(false); }
  };

  const handleCreateNode = async (e) => {
    e.preventDefault();
    if (!nodeTopic.trim() || !nodeTitle.trim() || !nodeContent.trim() || isSubmitting) return;
    setIsSubmitting(true);
    try {
      await createManualNode({ topic_name: nodeTopic.trim(), type: nodeType, title: nodeTitle.trim(), content: nodeContent.trim(), citations: nodeCitations });
      toast.success(`Added ${nodeType}: ${nodeTitle.trim()}`);
      await loadNotes();
      setNodeTitle(''); setNodeContent(''); setNodeCitations([]); closeCommandModal();
    } catch (err) { toast.error(apiDetail(err, 'Failed to create concept')); }
    finally { setIsSubmitting(false); }
  };

  const headerTitle = (
    <div className="fx ai-c gap-8">
      <Sparkles size={16} color="var(--accent-violet)" />
      <span style={{ fontWeight: 600, fontSize: 'var(--text-base)' }}>Universal Omnibar &amp; Knowledge Builder</span>
    </div>
  );

  return (
    <Modal open={isOpen} onClose={closeCommandModal} title={headerTitle}>
      <div className="filter-tabs" style={{ padding: '0 var(--space-3)', flexWrap: 'wrap' }}>
        {[['find', Search, 'Jump / Find'], ['command', Terminal, 'Command'], ['link', GitBranch, 'Connect'], ['node', PlusCircle, 'New Concept']].map(([id, Icon, label]) => (
          <button key={id} className={`tab-btn ${mode === id ? 'active' : ''}`} onClick={() => setMode(id)}><Icon size={13} />{label}</button>
        ))}
        <button type="button" className="tab-btn" style={{ color: '#4ade80' }} onClick={() => {
          const title = nodeTitle.trim();
          closeCommandModal();
          openTrustedModal({ topicTitle: nodeTopic || activeNoteTitle, headings: title ? [title] : undefined });
        }}>
          <Globe size={13} />Research
        </button>
      </div>

      <div style={{ padding: 'var(--space-4)' }}>
        {mode === 'find' && (
          <div className="fx-col gap-10">
            <input ref={findInputRef} type="text" className="form-input" style={{ width: '100%' }}
              placeholder="Search notes, topics, concepts — or type A -> ENABLES -> B..."
              value={findQuery} onChange={(e) => setFindQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                if (findQuery.includes('->')) { setCommandText(findQuery); setMode('command'); return; }
                const c = jumpResults.matchedConcepts[0], t = jumpResults.matchedTopics[0], n = jumpResults.matchedNotes[0];
                if (c) focusNodeInGraph(c.id);
                else if (t) { setActiveViewMode('graph'); setFocusedTopicId(t.id); expandTopic(t.id); }
                else if (n) setActiveNote(n.id);
                if (c || t || n) closeCommandModal();
              }}
            />
            {findQuery.includes('->') && (
              <button type="button" className="kgms-autocomplete-item" style={{ borderRadius: 'var(--radius-sm)', border: '1px solid rgba(139,92,246,0.45)', background: 'rgba(139,92,246,0.1)' }}
                onClick={() => { setCommandText(findQuery); setMode('command'); }}>
                <span style={{ color: '#ddd6fe', fontWeight: 600 }}>Run Graph Command: <code>{findQuery}</code></span>
                <ArrowRight size={13} style={{ color: '#a78bfa' }} />
              </button>
            )}
            <div className="kgms-autocomplete-list" style={{ maxHeight: 280 }}>
              {jumpResults.matchedConcepts.map((c) => (
                <button key={`c-${c.id}`} type="button" className="kgms-autocomplete-item" onClick={() => { focusNodeInGraph(c.id); closeCommandModal(); }}>
                  <span className="fx ai-c gap-6" style={{ color: 'var(--text-primary)' }}><Network size={12} style={{ color: '#22d3ee' }} /><strong>{c.label || c.title}</strong>{c.parent && <span className="txt-10 txt-tert">in {c.parent}</span>}</span>
                  <span className="kgms-ctx-shortcut">Concept</span>
                </button>
              ))}
              {jumpResults.matchedTopics.map((t) => (
                <button key={`t-${t.id}`} type="button" className="kgms-autocomplete-item" onClick={() => { setActiveViewMode('graph'); setFocusedTopicId(t.id); expandTopic(t.id); closeCommandModal(); }}>
                  <span className="fx ai-c gap-6" style={{ color: '#c4b5fd' }}><GitBranch size={12} /><strong>{t.label}</strong></span>
                  <span className="kgms-ctx-shortcut">Focus Topic</span>
                </button>
              ))}
              {jumpResults.matchedNotes.map((n) => (
                <button key={`n-${n.id}`} type="button" className="kgms-autocomplete-item" onClick={() => { setActiveNote(n.id); closeCommandModal(); }}>
                  <span className="fx ai-c gap-6" style={{ color: 'var(--text-primary)' }}><FileText size={12} style={{ color: '#4ade80' }} /><strong>{n.title}</strong></span>
                  <span className="kgms-ctx-shortcut">Open Note</span>
                </button>
              ))}
              {!jumpResults.matchedConcepts.length && !jumpResults.matchedTopics.length && !jumpResults.matchedNotes.length && (
                <div style={{ padding: 12, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>No matching notes or concepts. Switch tabs above to create or connect!</div>
              )}
            </div>
          </div>
        )}

        {mode === 'command' && (
          <form onSubmit={handleRunCommand}>
            <input ref={cmdInputRef} type="text" className="query-input" style={{ fontFamily: 'var(--font-mono)', fontSize: 'var(--text-sm)' }}
              placeholder="A -> builds on -> B  or  /node Topic | Type | Title | Explanation" value={commandText} onChange={(e) => setCommandText(e.target.value)} />
            {lastActionMsg && <div style={{ marginTop: 6, fontSize: 11, color: '#4ade80' }}>✓ {lastActionMsg} — enter another command or press Esc when done.</div>}
            <div className="fx fx-wrap gap-6" style={{ marginTop: 'var(--space-3)' }}>
              {CANONICAL_PREDICATES.map((p) => (
                <button key={p} type="button" onClick={() => insertPredicate(PREDICATES[p]?.verbal || p)} className="kgms-chip-btn" title={PREDICATES[p]?.description}
                  style={{ borderColor: `${PREDICATES[p]?.color || '#8b5cf6'}55`, color: PREDICATES[p]?.color || '#fafafa' }}>
                  {PREDICATES[p]?.verbal || p}
                </button>
              ))}
              <button type="button" onClick={() => setCommandText(`/node ${nodeTopic || 'General'} | Example |  | `)} className="kgms-chip-btn">/node template</button>
            </div>
            {autocompleteMatches.length > 0 && (
              <div className="kgms-autocomplete-list">
                {autocompleteMatches.map((item) => (
                  <button key={`${item.sub}-${item.id}`} type="button" className="kgms-autocomplete-item" onClick={() => insertToken(item.insert)}>
                    <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>{item.label}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-tertiary)' }}>{item.sub}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="txt-tert" style={{ marginTop: 'var(--space-3)', fontSize: 11, lineHeight: 1.5 }}>
              Syntax: <code>Source -&gt; verbal phrase or PREDICATE -&gt; Target</code> (supports natural verbs like <code>builds on</code>, passive <code>is enabled by</code>, or custom phrases) or <code>/node Topic | Type | Title | Explanation</code>
            </div>
            <div className="fx jc-sb ai-c gap-8" style={{ marginTop: 'var(--space-4)' }}>
              <label className="fx ai-c gap-6 txt-tert" style={{ fontSize: 11, cursor: 'pointer' }}>
                <input type="checkbox" checked={keepOpen} onChange={(e) => setKeepOpen(e.target.checked)} /> Stay open after edges too
              </label>
              <div className="fx gap-8">
                <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>Done (Esc)</button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting || !commandText.trim()}>{isSubmitting ? 'Running…' : 'Execute Command'}</button>
              </div>
            </div>
          </form>
        )}

        {mode === 'link' && (
          <form onSubmit={handleCreateLink} className="fx-col gap-12">
            <EndpointSelector label="Source (Topic or Concept)" filterPlaceholder="Filter source..." placeholder="Select source…" value={sourceId} onChange={setSourceId} filter={sourceFilter} onFilter={setSourceFilter} topicNodes={topicNodes} conceptNodes={conceptNodes} />
            <div className="fx ai-c gap-8">
              <div className="f1">
                <label className="kgms-field-label">Relationship Category (Cognitive Type)</label>
                <PredicateSelect format="full" value={predicate} onChange={(e) => setPredicate(e.target.value)} />
              </div>
              <button type="button" className="btn btn-secondary btn-sm" style={{ marginTop: 18 }} onClick={() => { setSourceId(targetId); setTargetId(sourceId); }} title="Swap direction"><ArrowLeftRight size={14} /></button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)' }}>
              <div>
                <label className="kgms-field-label">Verbal Linking Phrase (optional)</label>
                <input type="text" className="query-input" placeholder={`Default: "${PREDICATES[predicate]?.verbal || 'relates to'}"`} value={linkVerbal} onChange={(e) => setLinkVerbal(e.target.value)} />
              </div>
              <div>
                <label className="kgms-field-label">Why / Rationale (optional)</label>
                <input type="text" className="query-input" placeholder="1-sentence explanation for recall..." value={linkRationale} onChange={(e) => setLinkRationale(e.target.value)} />
              </div>
            </div>
            <EndpointSelector label="Target (Topic or Concept)" filterPlaceholder="Filter target..." placeholder="Select target…" value={targetId} onChange={setTargetId} filter={targetFilter} onFilter={setTargetFilter} topicNodes={topicNodes} conceptNodes={conceptNodes} />
            <div className="fx gap-8" style={{ justifyContent: 'flex-end', marginTop: 'var(--space-2)' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting || !sourceId || !targetId}><ArrowRight size={14} /> Create Connection</button>
            </div>
          </form>
        )}

        {mode === 'node' && (
          <form onSubmit={handleCreateNode} className="fx-col gap-12">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
              <div>
                <label className="kgms-field-label">Parent Topic</label>
                <input list="kgms-topic-options" className="query-input" placeholder="Existing or new topic name…" value={nodeTopic} onChange={(e) => setNodeTopic(e.target.value)} required />
                <datalist id="kgms-topic-options">{topicNodes.map((t) => <option key={t.id} value={t.label} />)}</datalist>
              </div>
              <div>
                <label className="kgms-field-label">Concept Type</label>
                <select className="query-input" value={nodeType} onChange={(e) => setNodeType(e.target.value)}>{NODE_TYPE_KEYS.map((t) => <option key={t} value={t}>{t}</option>)}</select>
              </div>
            </div>
            <div>
              <label className="kgms-field-label">Concept Title (2–5 words)</label>
              <input type="text" className="query-input" placeholder="e.g. Vanishing Gradient Problem" value={nodeTitle} onChange={(e) => setNodeTitle(e.target.value)} required />
            </div>
            <div>
              <div className="fx jc-sb ai-c" style={{ marginBottom: 4 }}>
                <label className="kgms-field-label" style={{ marginBottom: 0 }}>Explanation (in your own words)</label>
                <button type="button" className="btn btn-ghost btn-sm" onClick={handleDraftTrustedNode} disabled={isDraftingTrusted || !nodeTitle.trim()} title="Research reputable sources and draft an explanation automatically" style={{ fontSize: 11, color: '#4ade80', padding: '2px 8px' }}>
                  {isDraftingTrusted ? <><Loader size={12} className="animate-spin" /> Researching…</> : <><ShieldCheck size={12} /> Draft from Trusted Sources</>}
                </button>
              </div>
              <textarea rows={3} className="query-input" placeholder="Explain the core mechanism, advantage, limitation, or click 'Draft from Trusted Sources'..." value={nodeContent} onChange={(e) => setNodeContent(e.target.value)} required />
              {nodeCitations.length > 0 && (
                <div className="fx fx-wrap gap-6" style={{ marginTop: 6 }}>
                  {nodeCitations.map((c, i) => (
                    <span key={i} className="txt-10" style={{ padding: '1px 6px', borderRadius: 4, background: 'rgba(34,197,94,0.1)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.25)' }}>
                      [{c.id}] {c.domain || c.provider}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="fx gap-8" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-ghost btn-sm" onClick={closeCommandModal}>Cancel</button>
              <button type="submit" className="btn btn-primary btn-sm" disabled={isSubmitting || !nodeTopic.trim() || !nodeTitle.trim() || !nodeContent.trim()}><PlusCircle size={14} /> Add Concept</button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
