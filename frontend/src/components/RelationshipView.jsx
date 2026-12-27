import { useMemo, useState } from 'react';
import { Book, ArrowRight, Plus, Expand, Shrink, AlertCircle, Globe, ShieldCheck, Search, GitBranch, Network } from 'lucide-react';
import useGraphStore from '../stores/graphStore';
import { NODE_TYPES, PREDICATES } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';
import { EdgeRelationRow, NODE_TYPE_ICONS } from './ui';

export default function RelationshipView() {
  const {
    getAllElements, backendElements, topics: topicsList, microBlocks: microBlocksList, edges: graphEdgesList,
    expandedTopics, toggleTopic, expandAll, collapseAll, setSelectedNode, openCommandModal, openTrustedModal,
  } = useGraphStore();
  const [tableSearch, setTableSearch] = useState('');
  const [onlyGaps, setOnlyGaps] = useState(false);

  const { topics, blocks, edges } = useMemo(() => {
    const { nodes, edges: rawEdges } = getAllElements();
    const isTopic = (n) => n.data.type === 'Topic' || n.data.type === 'topic';
    return {
      topics: nodes.filter(isTopic).map((n) => n.data),
      blocks: nodes.filter((n) => !isTopic(n)).map((n) => n.data),
      edges: rawEdges.map((e) => e.data),
    };
  }, [getAllElements, backendElements, topicsList, microBlocksList, graphEdgesList]);

  const blockParentMap = useMemo(() => new Map(blocks.map((b) => [b.id, b.parent])), [blocks]);

  const getSchemaGaps = (topicId, topicBlocks) => {
    if (!topicBlocks.length) return [];
    const gaps = [];
    if (topicBlocks.some((b) => isStubContent(b.content))) gaps.push('Needs Elaboration');
    const types = new Set(topicBlocks.map((b) => b.type));
    if (!types.has('Example')) gaps.push('Needs Example');
    if (!types.has('Con') && !types.has('Pro')) gaps.push('Needs Pro/Con');
    const ids = new Set(topicBlocks.map((b) => b.id));
    const hasCross = edges.some((e) => (ids.has(e.source) || e.source === topicId) !== (ids.has(e.target) || e.target === topicId));
    if (!hasCross && topics.length > 1) gaps.push('No cross-topic link');
    return gaps;
  };

  const labelFor = (id) => blocks.find((b) => b.id === id)?.label || topics.find((t) => t.id === id)?.label || id;
  const visibleTopics = topics.filter((topic) => {
    const tb = blocks.filter((b) => b.parent === topic.id);
    if (onlyGaps && !getSchemaGaps(topic.id, tb).length) return false;
    const q = tableSearch.trim().toLowerCase();
    return !q || (topic.label || '').toLowerCase().includes(q) || tb.some((b) => `${b.label} ${b.content}`.toLowerCase().includes(q));
  });

  return (
    <div className="relationship-view f1" style={{ overflowY: 'auto', padding: 'var(--space-6)' }}>
      <div className="fx jc-sb fx-wrap gap-12" style={{ marginBottom: 'var(--space-5)', borderBottom: '1px solid var(--surface-glass-border)', paddingBottom: 'var(--space-4)', alignItems: 'flex-start' }}>
        <div>
          <h2 className="fx ai-c gap-8" style={{ fontSize: 'var(--text-xl)', color: 'var(--text-primary)' }}><Network size={20} color="var(--accent-violet)" /> Knowledge Hierarchy</h2>
          <p className="txt-tert" style={{ fontSize: 'var(--text-sm)', marginTop: 4 }}>Topics, atomic concepts, schema balance, and cross-topic connections. Click any concept to inspect or edit.</p>
        </div>
        <div className="fx ai-c fx-wrap gap-8">
          <div style={{ position: 'relative' }}>
            <Search size={12} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }} />
            <input type="text" className="query-input" placeholder="Filter topics or concepts..." value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} style={{ paddingLeft: 26, fontSize: 12, height: 28, width: 190 }} />
          </div>
          <button type="button" className={`btn btn-sm ${onlyGaps ? 'btn-primary' : 'btn-ghost'}`} onClick={() => setOnlyGaps((v) => !v)} title="Show only topics with cognitive schema gaps"><AlertCircle size={13} /> Schema Gaps</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => openCommandModal({ mode: 'link' })} title="Connect topics or concepts manually"><GitBranch size={13} /> Connect</button>
          <button className="btn btn-secondary btn-sm" onClick={expandAll} title="Expand all topics"><Expand size={13} /> Expand All</button>
          <button className="btn btn-ghost btn-sm" onClick={collapseAll} title="Collapse all topics"><Shrink size={13} /> Collapse</button>
        </div>
      </div>

      <div className="fx-col" style={{ gap: 'var(--space-4)' }}>
        {topics.length === 0 ? (
          <div className="empty-state" style={{ padding: 'var(--space-8)' }}><Network size={44} /><p>No topics in your knowledge graph yet. Create a note or press <strong>Ctrl+K</strong> to add concepts manually.</p></div>
        ) : visibleTopics.map((topic) => {
          const isExpanded = expandedTopics.has(topic.id);
          const tBlocks = blocks.filter((b) => b.parent === topic.id);
          const tOut = edges.filter((e) => e.source === topic.id), tIn = edges.filter((e) => e.target === topic.id);
          const gaps = getSchemaGaps(topic.id, tBlocks);

          return (
            <div key={topic.id} style={{ background: 'var(--bg-elevated)', borderRadius: 'var(--radius-md)', border: '1px solid var(--surface-glass-border)' }}>
              <div onClick={() => toggleTopic(topic.id)} className="fx jc-sb ai-c fx-wrap gap-8" style={{ padding: 'var(--space-3) var(--space-4)', cursor: 'pointer', background: isExpanded ? 'rgba(139,92,246,0.06)' : 'transparent', borderBottom: isExpanded ? '1px solid var(--surface-glass-border)' : 'none', borderRadius: isExpanded ? 'var(--radius-md) var(--radius-md) 0 0' : 'var(--radius-md)' }}>
                <div className="fx ai-c fx-wrap gap-8">
                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{topic.label}</span>
                  <div className="fx ai-c gap-4">
                    {Object.entries(NODE_TYPES).map(([tKey, cfg]) => {
                      const cnt = tBlocks.filter((b) => b.type === tKey).length;
                      return cnt ? <span key={tKey} className="txt-10" title={`${cnt} ${tKey}`} style={{ padding: '1px 6px', borderRadius: 999, background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.color}35`, fontWeight: 600 }}>{cnt} {tKey.slice(0, 3)}</span> : null;
                    })}
                  </div>
                </div>

                <div className="fx ai-c gap-8">
                  {gaps.length > 0 && <span className="fx ai-c gap-4" title="Cognitive schema gaps detected — adding examples, contrasts, or cross-topic links deepens recall" style={{ fontSize: 11, color: 'var(--node-example)', background: 'rgba(245,158,11,0.08)', padding: '2px 8px', borderRadius: 999 }}><AlertCircle size={11} /> {gaps[0]}</span>}
                  <button type="button" className="btn btn-ghost btn-sm" onClick={(ev) => { ev.stopPropagation(); openTrustedModal({ topicTitle: topic.label }); }} title={`Research & generate concepts for ${topic.label} from trusted sources`} style={{ padding: '2px 8px', fontSize: 11, color: '#4ade80' }}><Globe size={12} /> Research</button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={(ev) => { ev.stopPropagation(); openCommandModal({ mode: 'node', topicName: topic.label }); }} title={`Add concept to ${topic.label}`} style={{ padding: '2px 8px', fontSize: 11 }}><Plus size={12} /> Add</button>
                  <span className="txt-tert" style={{ fontSize: 'var(--text-xs)' }}>{tBlocks.length} concept{tBlocks.length === 1 ? '' : 's'}</span>
                </div>
              </div>

              {(tOut.length > 0 || tIn.length > 0) && (
                <div className="fx fx-wrap" style={{ padding: '6px var(--space-4)', background: 'rgba(139,92,246,0.03)', borderBottom: isExpanded ? '1px solid var(--surface-glass-border)' : 'none', gap: 10 }}>
                  {tOut.map((e) => <span key={e.id} className="fx ai-c gap-4" style={{ fontSize: 11, color: 'var(--text-secondary)' }}><span style={{ color: (PREDICATES[e.label] || PREDICATES.RELATES_TO).color, fontWeight: 600 }}>{e.label}</span><ArrowRight size={10} /><strong>{e.target}</strong></span>)}
                  {tIn.map((e) => <span key={e.id} className="fx ai-c gap-4" style={{ fontSize: 11, color: 'var(--text-secondary)' }}><strong>{e.source}</strong><ArrowRight size={10} /><span style={{ color: (PREDICATES[e.label] || PREDICATES.RELATES_TO).color, fontWeight: 600 }}>{e.label}</span><span style={{ opacity: 0.6 }}>(incoming)</span></span>)}
                </div>
              )}

              {isExpanded && (
                <div className="fx-col gap-12" style={{ padding: 'var(--space-4)' }}>
                  {tBlocks.length === 0 ? (
                    <div className="txt-tert" style={{ fontSize: 'var(--text-sm)', fontStyle: 'italic' }}>No concepts yet. Click <strong>Consolidate</strong> in the editor or <strong>+ Add</strong> above.</div>
                  ) : tBlocks.map((block) => {
                    const cfg = NODE_TYPES[block.type] || NODE_TYPES.Definition;
                    const IconComp = NODE_TYPE_ICONS[cfg.icon] || Book;
                    const out = edges.filter((e) => e.source === block.id), inc = edges.filter((e) => e.target === block.id);
                    return (
                      <div key={block.id} onClick={() => setSelectedNode({ id: block.id, type: block.type, label: block.label, content: block.content || '', parent: block.parent, heading: block.heading || '', citations: block.citations || [] })}
                        className="fx-col" style={{ background: 'var(--bg-secondary)', border: `1px solid ${cfg.color}40`, borderRadius: 'var(--radius-sm)', overflow: 'hidden', cursor: 'pointer', transition: 'border-color var(--transition-fast)' }}>
                        <div className="fx" style={{ alignItems: 'flex-start', padding: 'var(--space-3)', background: cfg.bg, borderBottom: out.length || inc.length ? '1px solid var(--surface-glass-border)' : 'none' }}>
                          <div style={{ color: cfg.color, marginRight: 'var(--space-3)', paddingTop: 2 }}><IconComp size={16} /></div>
                          <div className="f1">
                            <div style={{ fontSize: 'var(--text-xs)', color: cfg.color, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 2 }}>{block.type}</div>
                            <div style={{ color: 'var(--text-primary)', fontWeight: 600, fontSize: 'var(--text-sm)', marginBottom: 4 }}>{block.label}</div>
                            {block.content && block.content !== block.label && <div style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-xs)', lineHeight: 1.55 }}>{block.content}</div>}
                            {isStubContent(block.content) && (
                              <button type="button" className="btn btn-ghost btn-sm btn-green-outline" onClick={(ev) => { ev.stopPropagation(); openTrustedModal({ topicTitle: topic.label, headings: [block.label] }); }} style={{ marginTop: 6, padding: '2px 8px', fontSize: 11, background: 'rgba(34,197,94,0.08)' }}>
                                <ShieldCheck size={11} /> Needs Elaboration · Research &amp; Generate
                              </button>
                            )}
                          </div>
                        </div>
                        {(out.length > 0 || inc.length > 0) && (
                          <div style={{ padding: 'var(--space-2) var(--space-3)', background: 'var(--bg-primary)' }}>
                            {out.map((e) => {
                              const cross = blockParentMap.get(e.target) && blockParentMap.get(e.target) !== block.parent ? blockParentMap.get(e.target) : null;
                              return <EdgeRelationRow key={e.id} edge={e} direction="out" peerLabel={labelFor(e.target)} crossTopicName={cross} />;
                            })}
                            {inc.map((e) => <EdgeRelationRow key={e.id} edge={e} direction="in" peerLabel={labelFor(e.source)} />)}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
