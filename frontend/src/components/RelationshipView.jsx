import React, { useMemo, useState } from 'react';
import useGraphStore from '../stores/graphStore';
import { NODE_TYPES, PREDICATES, getVerbalLabel, getInverseVerbalLabel } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';
import {
  Book,
  Settings,
  ArrowUp,
  ArrowDown,
  Lightbulb,
  Link as LinkIcon,
  Network,
  ArrowRight,
  Plus,
  Expand,
  Shrink,
  AlertCircle,
  Globe,
  ShieldCheck,
  Search,
  GitBranch,
} from 'lucide-react';

const ICONS = { Book, Settings, ArrowUp, ArrowDown, Lightbulb };

export default function RelationshipView() {
  const getAllElements = useGraphStore((s) => s.getAllElements);
  const backendElements = useGraphStore((s) => s.backendElements);
  const topicsList = useGraphStore((s) => s.topics);
  const microBlocksList = useGraphStore((s) => s.microBlocks);
  const graphEdgesList = useGraphStore((s) => s.edges);
  const expandedTopics = useGraphStore((s) => s.expandedTopics);
  const toggleTopic = useGraphStore((s) => s.toggleTopic);
  const expandAll = useGraphStore((s) => s.expandAll);
  const collapseAll = useGraphStore((s) => s.collapseAll);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const openCommandModal = useGraphStore((s) => s.openCommandModal);
  const openTrustedModal = useGraphStore((s) => s.openTrustedModal);
  const [tableSearch, setTableSearch] = useState('');
  const [onlyGaps, setOnlyGaps] = useState(false);

  const { topics, blocks, edges } = useMemo(() => {
    const { nodes, edges: rawEdges } = getAllElements();
    const t = nodes
      .filter((e) => e.data.type === 'Topic' || e.data.type === 'topic')
      .map((e) => e.data);
    const b = nodes
      .filter((e) => e.data.type !== 'Topic' && e.data.type !== 'topic')
      .map((e) => e.data);
    const e = rawEdges.map((edge) => edge.data);

    return { topics: t, blocks: b, edges: e };
  }, [getAllElements, backendElements, topicsList, microBlocksList, graphEdgesList]);

  const blockParentMap = useMemo(() => {
    const m = new Map();
    for (const b of blocks) m.set(b.id, b.parent);
    return m;
  }, [blocks]);

  const getSchemaGaps = (topicId, topicBlocks) => {
    if (topicBlocks.length === 0) return [];
    const gaps = [];
    if (topicBlocks.some((b) => isStubContent(b.content))) {
      gaps.push('Needs Elaboration');
    }
    const types = new Set(topicBlocks.map((b) => b.type));
    if (!types.has('Example')) gaps.push('Needs Example');
    if (!types.has('Con') && !types.has('Pro')) gaps.push('Needs Pro/Con');

    const blockIds = new Set(topicBlocks.map((b) => b.id));
    const hasCrossTopicLink = edges.some((e) => {
      const srcIn = blockIds.has(e.source) || e.source === topicId;
      const tgtIn = blockIds.has(e.target) || e.target === topicId;
      if (srcIn && !tgtIn) return true;
      if (tgtIn && !srcIn) return true;
      return false;
    });
    if (!hasCrossTopicLink && topics.length > 1) gaps.push('No cross-topic link');
    return gaps;
  };

  return (
    <div className="relationship-view" style={{ flex: 1, overflowY: 'auto', padding: 'var(--space-6)' }}>
      <div
        style={{
          marginBottom: 'var(--space-5)',
          borderBottom: '1px solid var(--surface-glass-border)',
          paddingBottom: 'var(--space-4)',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 'var(--space-3)',
          flexWrap: 'wrap',
        }}
      >
        <div>
          <h2 style={{ fontSize: 'var(--text-xl)', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px' }}>
            <Network size={20} color="var(--accent-violet)" /> Knowledge Hierarchy
          </h2>
          <p style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)', marginTop: '4px' }}>
            Topics, atomic concepts, schema balance, and cross-topic connections. Click any concept to inspect or edit.
          </p>
        </div>

        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative' }}>
            <Search size={12} style={{ position: 'absolute', left: 8, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-tertiary)' }} />
            <input
              type="text"
              className="query-input"
              placeholder="Filter topics or concepts..."
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              style={{ paddingLeft: 26, fontSize: 12, height: 28, width: 190 }}
            />
          </div>
          <button
            type="button"
            className={`btn btn-sm ${onlyGaps ? 'btn-primary' : 'btn-ghost'}`}
            onClick={() => setOnlyGaps((v) => !v)}
            title="Show only topics with cognitive schema gaps"
          >
            <AlertCircle size={13} /> Schema Gaps
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => openCommandModal({ mode: 'link' })}
            title="Connect topics or concepts manually"
          >
            <GitBranch size={13} /> Connect
          </button>
          <button className="btn btn-secondary btn-sm" onClick={expandAll} title="Expand all topics">
            <Expand size={13} /> Expand All
          </button>
          <button className="btn btn-ghost btn-sm" onClick={collapseAll} title="Collapse all topics">
            <Shrink size={13} /> Collapse
          </button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-4)' }}>
        {topics.length === 0 ? (
          <div className="empty-state" style={{ padding: 'var(--space-8)' }}>
            <Network size={44} />
            <p>No topics in your knowledge graph yet. Create a note or press <strong>Ctrl+K</strong> to add concepts manually.</p>
          </div>
        ) : (
          topics
            .filter((topic) => {
              const tBlocks = blocks.filter((b) => b.parent === topic.id);
              if (onlyGaps && getSchemaGaps(topic.id, tBlocks).length === 0) return false;
              const q = tableSearch.trim().toLowerCase();
              if (!q) return true;
              if ((topic.label || '').toLowerCase().includes(q)) return true;
              return tBlocks.some(
                (b) =>
                  (b.label || '').toLowerCase().includes(q) ||
                  (b.content || '').toLowerCase().includes(q)
              );
            })
            .map((topic) => {
          const isExpanded = expandedTopics.has(topic.id);
          const topicBlocks = blocks.filter((b) => b.parent === topic.id);
          const topicOutEdges = edges.filter((e) => e.source === topic.id);
          const topicInEdges = edges.filter((e) => e.target === topic.id);
          const gaps = getSchemaGaps(topic.id, topicBlocks);

          return (
            <div
              key={topic.id}
              style={{
                background: 'var(--bg-elevated)',
                borderRadius: 'var(--radius-md)',
                border: '1px solid var(--surface-glass-border)',
              }}
            >
              <div
                onClick={() => toggleTopic(topic.id)}
                style={{
                  padding: 'var(--space-3) var(--space-4)',
                  cursor: 'pointer',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 'var(--space-2)',
                  background: isExpanded ? 'rgba(139, 92, 246, 0.06)' : 'transparent',
                  borderBottom: isExpanded ? '1px solid var(--surface-glass-border)' : 'none',
                  borderRadius: isExpanded ? 'var(--radius-md) var(--radius-md) 0 0' : 'var(--radius-md)',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{topic.label}</span>
                  {/* Concept type breakdown dots */}
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {Object.entries(NODE_TYPES).map(([tKey, cfg]) => {
                      const count = topicBlocks.filter((b) => b.type === tKey).length;
                      if (!count) return null;
                      return (
                        <span
                          key={tKey}
                          title={`${count} ${tKey}`}
                          style={{
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 999,
                            background: cfg.bg,
                            color: cfg.color,
                            border: `1px solid ${cfg.color}35`,
                            fontWeight: 600,
                          }}
                        >
                          {count} {tKey.slice(0, 3)}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                  {gaps.length > 0 && (
                    <span
                      title="Cognitive schema gaps detected — adding examples, contrasts, or cross-topic links deepens recall"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 11,
                        color: 'var(--node-example)',
                        background: 'rgba(245, 158, 11, 0.08)',
                        padding: '2px 8px',
                        borderRadius: 999,
                      }}
                    >
                      <AlertCircle size={11} /> {gaps[0]}
                    </span>
                  )}
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      openTrustedModal({ topicTitle: topic.label });
                    }}
                    title={`Research & generate concepts for ${topic.label} from trusted sources`}
                    style={{ padding: '2px 8px', fontSize: 11, color: '#4ade80' }}
                  >
                    <Globe size={12} /> Research
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      openCommandModal({ mode: 'node', topicName: topic.label });
                    }}
                    title={`Add concept to ${topic.label}`}
                    style={{ padding: '2px 8px', fontSize: 11 }}
                  >
                    <Plus size={12} /> Add
                  </button>
                  <span style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                    {topicBlocks.length} concept{topicBlocks.length === 1 ? '' : 's'}
                  </span>
                </div>
              </div>

              {/* Topic-level direct edges */}
              {(topicOutEdges.length > 0 || topicInEdges.length > 0) && (
                <div style={{ padding: '6px var(--space-4)', background: 'rgba(139,92,246,0.03)', borderBottom: isExpanded ? '1px solid var(--surface-glass-border)' : 'none', display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                  {topicOutEdges.map((e) => {
                    const predConfig = PREDICATES[e.label] || PREDICATES.RELATES_TO;
                    return (
                      <span key={e.id} style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ color: predConfig.color, fontWeight: 600 }}>{e.label}</span>
                        <ArrowRight size={10} />
                        <strong>{e.target}</strong>
                      </span>
                    );
                  })}
                  {topicInEdges.map((e) => {
                    const predConfig = PREDICATES[e.label] || PREDICATES.RELATES_TO;
                    return (
                      <span key={e.id} style={{ fontSize: 11, color: 'var(--text-secondary)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                        <strong>{e.source}</strong>
                        <ArrowRight size={10} />
                        <span style={{ color: predConfig.color, fontWeight: 600 }}>{e.label}</span>
                        <span style={{ opacity: 0.6 }}>(incoming)</span>
                      </span>
                    );
                  })}
                </div>
              )}

              {isExpanded && (
                <div style={{ padding: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
                  {topicBlocks.length === 0 ? (
                    <div style={{ color: 'var(--text-tertiary)', fontSize: 'var(--text-sm)', fontStyle: 'italic' }}>
                      No concepts yet. Click <strong>Consolidate</strong> in the editor or <strong>+ Add</strong> above.
                    </div>
                  ) : (
                    topicBlocks.map((block) => {
                      const typeConfig = NODE_TYPES[block.type] || NODE_TYPES.Definition;
                      const IconComp = ICONS[typeConfig.icon] || Book;

                      const outgoingEdges = edges.filter((e) => e.source === block.id);
                      const incomingEdges = edges.filter((e) => e.target === block.id);

                      return (
                        <div
                          key={block.id}
                          onClick={() =>
                            setSelectedNode({
                              id: block.id,
                              type: block.type,
                              label: block.label,
                              content: block.content || '',
                              parent: block.parent,
                              heading: block.heading || '',
                              citations: block.citations || [],
                            })
                          }
                          style={{
                            display: 'flex',
                            flexDirection: 'column',
                            background: 'var(--bg-secondary)',
                            border: `1px solid ${typeConfig.color}40`,
                            borderRadius: 'var(--radius-sm)',
                            overflow: 'hidden',
                            cursor: 'pointer',
                            transition: 'border-color var(--transition-fast)',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              padding: 'var(--space-3)',
                              background: typeConfig.bg,
                              borderBottom:
                                outgoingEdges.length > 0 || incomingEdges.length > 0
                                  ? '1px solid var(--surface-glass-border)'
                                  : 'none',
                            }}
                          >
                            <div style={{ color: typeConfig.color, marginRight: 'var(--space-3)', paddingTop: '2px' }}>
                              <IconComp size={16} />
                            </div>
                            <div style={{ flex: 1 }}>
                              <div
                                style={{
                                  fontSize: 'var(--text-xs)',
                                  color: typeConfig.color,
                                  fontWeight: 600,
                                  textTransform: 'uppercase',
                                  letterSpacing: '0.05em',
                                  marginBottom: '2px',
                                }}
                              >
                                {block.type}
                              </div>
                              <div style={{ color: 'var(--text-primary)', fontWeight: 600, fontSize: 'var(--text-sm)', marginBottom: '4px' }}>
                                {block.label}
                              </div>
                              {block.content && block.content !== block.label && (
                                <div style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-xs)', lineHeight: 1.55 }}>
                                  {block.content}
                                </div>
                              )}
                              {isStubContent(block.content) && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    openTrustedModal({
                                      topicTitle: topic.label,
                                      headings: [block.label],
                                    });
                                  }}
                                  style={{
                                    marginTop: 6,
                                    padding: '2px 8px',
                                    fontSize: 11,
                                    color: '#4ade80',
                                    background: 'rgba(34, 197, 94, 0.08)',
                                    border: '1px solid rgba(34, 197, 94, 0.25)',
                                  }}
                                >
                                  <ShieldCheck size={11} /> Needs Elaboration · Research &amp; Generate
                                </button>
                              )}
                            </div>
                          </div>

                          {(outgoingEdges.length > 0 || incomingEdges.length > 0) && (
                            <div style={{ padding: 'var(--space-2) var(--space-3)', background: 'var(--bg-primary)' }}>
                              {outgoingEdges.map((e) => {
                                const targetBlock = blocks.find((b) => b.id === e.target);
                                const targetTopic = !targetBlock ? topics.find((t) => t.id === e.target) : null;
                                const targetLabel = targetBlock ? targetBlock.label : targetTopic ? targetTopic.label : e.target;
                                const predConfig = PREDICATES[e.label] || PREDICATES.RELATES_TO;
                                const isCrossTopic = targetBlock && blockParentMap.get(e.target) !== block.parent;

                                return (
                                  <div
                                    key={e.id}
                                    title={e.rationale || e.label}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      fontSize: 'var(--text-xs)',
                                      padding: '3px 0',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    <LinkIcon size={11} style={{ marginRight: '8px', opacity: 0.5 }} />
                                    <span style={{ color: predConfig.color, fontWeight: 600, marginRight: '6px' }}>
                                      {getVerbalLabel(e.label, e.verbalLabel)}
                                    </span>
                                    <ArrowRight size={10} style={{ marginRight: '6px', opacity: 0.5 }} />
                                    <span style={{ color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '280px' }}>
                                      {targetLabel}
                                    </span>
                                    {isCrossTopic && (
                                      <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--accent-cyan)' }}>
                                        ({blockParentMap.get(e.target)})
                                      </span>
                                    )}
                                  </div>
                                );
                              })}
                              {incomingEdges.map((e) => {
                                const sourceBlock = blocks.find((b) => b.id === e.source);
                                const sourceTopic = !sourceBlock ? topics.find((t) => t.id === e.source) : null;
                                const sourceLabel = sourceBlock ? sourceBlock.label : sourceTopic ? sourceTopic.label : e.source;
                                const predConfig = PREDICATES[e.label] || PREDICATES.RELATES_TO;

                                return (
                                  <div
                                    key={e.id}
                                    title={e.rationale || e.label}
                                    style={{
                                      display: 'flex',
                                      alignItems: 'center',
                                      fontSize: 'var(--text-xs)',
                                      padding: '3px 0',
                                      color: 'var(--text-secondary)',
                                    }}
                                  >
                                    <LinkIcon size={11} style={{ marginRight: '8px', opacity: 0.5 }} />
                                    <span style={{ color: predConfig.color, fontWeight: 600, marginRight: '6px' }}>
                                      {getInverseVerbalLabel(e.label)}
                                    </span>
                                    <ArrowRight size={10} style={{ marginRight: '6px', opacity: 0.5 }} />
                                    <span style={{ color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '280px' }}>
                                      {sourceLabel}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })
        )}
      </div>
    </div>
  );
}
