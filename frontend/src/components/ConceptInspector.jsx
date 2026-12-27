import { useState, useEffect, useMemo } from 'react';
import {
  X,
  Edit3,
  Trash2,
  Link2,
  ArrowRight,
  Check,
  Book,
  Settings,
  ArrowUp,
  ArrowDown,
  Lightbulb,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  ArrowLeftRight,
} from 'lucide-react';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import { NODE_TYPES, PREDICATES, CANONICAL_PREDICATES, getVerbalLabel, getInverseVerbalLabel } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';
import toast from 'react-hot-toast';

const ICONS = { Book, Settings, ArrowUp, ArrowDown, Lightbulb };

export default function ConceptInspector({ onOpenNote, variant = 'floating' }) {
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const selectedEdgeId = useGraphStore((s) => s.selectedEdgeId);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const getAllElements = useGraphStore((s) => s.getAllElements);
  const updateManualNode = useGraphStore((s) => s.updateManualNode);
  const deleteManualNode = useGraphStore((s) => s.deleteManualNode);
  const updateManualEdge = useGraphStore((s) => s.updateManualEdge);
  const deleteManualEdge = useGraphStore((s) => s.deleteManualEdge);
  const openCommandModal = useGraphStore((s) => s.openCommandModal);
  const openTrustedModal = useGraphStore((s) => s.openTrustedModal);
  const topics = useGraphStore((s) => s.topics);
  const microBlocks = useGraphStore((s) => s.microBlocks);
  const graphEdges = useGraphStore((s) => s.edges);
  const backendElements = useGraphStore((s) => s.backendElements);

  const notes = useNoteStore((s) => s.notes);
  const setActiveNote = useNoteStore((s) => s.setActiveNote);

  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState('Definition');
  const [editContent, setEditContent] = useState('');
  const [editingEdge, setEditingEdge] = useState(null);
  const [edgePred, setEdgePred] = useState('ENABLES');
  const [edgeVerbal, setEdgeVerbal] = useState('');
  const [edgeRationale, setEdgeRationale] = useState('');
  const [edgeFlip, setEdgeFlip] = useState(false);

  useEffect(() => {
    setIsEditing(false);
    setEditingEdge(null);
    if (selectedNode) {
      setEditTitle(selectedNode.label || '');
      setEditType(selectedNode.type || 'Definition');
      setEditContent(selectedNode.content || '');
    }
  }, [selectedNode]);

  const { nodesMap, incoming, outgoing } = useMemo(() => {
    if (!selectedNode) return { nodesMap: new Map(), incoming: [], outgoing: [] };
    const { nodes, edges } = getAllElements();
    const map = new Map(nodes.map((n) => [n.data.id, n.data]));
    const inc = edges
      .filter((e) => e.data.target === selectedNode.id)
      .map((e) => ({ ...e.data, peer: map.get(e.data.source) }));
    const out = edges
      .filter((e) => e.data.source === selectedNode.id)
      .map((e) => ({ ...e.data, peer: map.get(e.data.target) }));
    return { nodesMap: map, incoming: inc, outgoing: out };
  }, [selectedNode, getAllElements, topics, microBlocks, graphEdges, backendElements]);

  useEffect(() => {
    if (!selectedEdgeId || !selectedNode) return;
    const hit = [...outgoing, ...incoming].find((e) => e.id === selectedEdgeId);
    if (hit) {
      setEditingEdge(hit);
      setEdgePred(hit.label || hit.predicate || 'ENABLES');
      setEdgeVerbal(hit.verbalLabel || getVerbalLabel(hit.label));
      setEdgeRationale(hit.rationale || '');
      setEdgeFlip(false);
    }
  }, [selectedEdgeId, selectedNode, outgoing, incoming]);

  if (!selectedNode) return null;

  const isTopic = selectedNode.type === 'Topic' || selectedNode.type === 'topic';
  const typeConfig = NODE_TYPES[selectedNode.type] || NODE_TYPES.Definition;
  const IconComp = ICONS[typeConfig.icon] || Book;

  const matchingNote = notes.find(
    (n) =>
      n.title === (selectedNode.parent || selectedNode.label) ||
      n.id === selectedNode.dbId
  );

  const handleSaveEdit = async () => {
    if (!editTitle.trim() || !editContent.trim()) return;
    try {
      await updateManualNode(selectedNode.id, {
        title: editTitle.trim(),
        type: editType,
        content: editContent.trim(),
      });
      toast.success('Concept updated');
      setIsEditing(false);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to update concept');
    }
  };

  const handleDeleteNode = async () => {
    if (!window.confirm(`Delete concept "${selectedNode.label}"?`)) return;
    try {
      await deleteManualNode(selectedNode.id);
      await useNoteStore.getState().loadNotes();
      toast.success('Concept deleted');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to delete concept');
    }
  };

  const handleRemoveEdge = async (edge) => {
    try {
      await deleteManualEdge({
        source_id: edge.source,
        target_id: edge.target,
        predicate: edge.label,
      });
      if (editingEdge?.id === edge.id) setEditingEdge(null);
      toast.success('Connection removed');
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to remove connection');
    }
  };

  const openEdgeEditor = (edge) => {
    setEditingEdge(edge);
    setEdgePred(edge.label || edge.predicate || 'ENABLES');
    setEdgeVerbal(edge.verbalLabel || getVerbalLabel(edge.label));
    setEdgeRationale(edge.rationale || '');
    setEdgeFlip(false);
  };

  const handleSaveEdgeEdit = async () => {
    if (!editingEdge) return;
    try {
      await updateManualEdge({
        source_id: editingEdge.source,
        target_id: editingEdge.target,
        old_predicate: editingEdge.label,
        new_predicate: edgePred,
        verbalLabel: edgeVerbal.trim() || undefined,
        rationale: edgeRationale.trim(),
        flip_direction: edgeFlip,
      });
      toast.success('Relationship updated');
      setEditingEdge(null);
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to update relationship');
    }
  };

  const jumpToPeer = (peerData, fallbackId) => {
    const target = peerData || nodesMap.get(fallbackId);
    if (!target) return;
    setSelectedNode({
      id: target.id,
      type: target.type,
      label: target.label,
      content: target.content || '',
      parent: target.parent,
      dbId: target.dbId,
      heading: target.heading || '',
      citations: target.citations || [],
    });
  };

  return (
    <div className={variant === 'drawer' ? 'kgms-inspector-drawer' : 'kgms-inspector-card'}>
      <div className="kgms-inspector-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', minWidth: 0 }}>
          {!isTopic && (
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 4,
                fontSize: 11,
                fontWeight: 600,
                padding: '2px 8px',
                borderRadius: 4,
                color: typeConfig.color,
                background: typeConfig.bg,
                border: `1px solid ${typeConfig.color}40`,
              }}
            >
              <IconComp size={12} /> {selectedNode.type}
            </span>
          )}
          {selectedNode.parent && (
            <span style={{ fontSize: 11, color: 'var(--text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              in <strong>{selectedNode.parent}</strong>
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {!isTopic && !isEditing && (
            <>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  useGraphStore.getState().setLinkingFrom({
                    id: selectedNode.id,
                    label: selectedNode.label,
                    type: selectedNode.type,
                  });
                  useGraphStore.getState().setActiveViewMode('graph');
                  setSelectedNode(null);
                  toast('Click any destination card on the Canvas to connect', { icon: '🔗' });
                }}
                title="Connect to another concept on Canvas"
              >
                <Link2 size={13} style={{ color: '#a78bfa' }} />
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={() => setIsEditing(true)}
                title="Refine concept in your own words"
              >
                <Edit3 size={13} />
              </button>
              <button
                className="btn btn-ghost btn-sm"
                onClick={handleDeleteNode}
                title="Delete concept"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setSelectedNode(null)}
            title="Close inspector"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {isEditing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 'var(--space-2)' }}>
            <input
              type="text"
              className="query-input"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
            />
            <select
              className="query-input"
              value={editType}
              onChange={(e) => setEditType(e.target.value)}
            >
              {Object.keys(NODE_TYPES).map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
          </div>
          <textarea
            rows={3}
            className="query-input"
            value={editContent}
            onChange={(e) => setEditContent(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--space-2)' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setIsEditing(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" onClick={handleSaveEdit}>
              <Check size={13} /> Save
            </button>
          </div>
        </div>
      ) : (
        <>
          <h4 style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)', margin: '4px 0 6px' }}>
            {selectedNode.label}
          </h4>
          {!isTopic && isStubContent(selectedNode.content) && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 11,
                color: 'var(--node-example)',
                background: 'rgba(245, 158, 11, 0.08)',
                border: '1px solid rgba(245, 158, 11, 0.25)',
                borderRadius: 4,
                padding: '4px 8px',
                marginBottom: 8,
              }}
            >
              <AlertCircle size={12} style={{ flexShrink: 0 }} />
              <span>Needs elaboration — write your own summary or research from trusted sources.</span>
            </div>
          )}
          {selectedNode.content && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 'var(--space-3)' }}>
              {selectedNode.content}
            </p>
          )}
          {selectedNode.citations?.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 'var(--space-3)' }}>
              {selectedNode.citations.map((c, idx) => (
                <a
                  key={idx}
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 11,
                    padding: '2px 8px',
                    borderRadius: 4,
                    background: 'rgba(34, 197, 94, 0.1)',
                    color: '#4ade80',
                    border: '1px solid rgba(34, 197, 94, 0.25)',
                    textDecoration: 'none',
                  }}
                  title={`${c.title} (${c.trustTier})`}
                >
                  <ShieldCheck size={11} /> {c.domain || c.provider} <ExternalLink size={10} />
                </a>
              ))}
            </div>
          )}
        </>
      )}

      {/* Connections with dynamic active/passive voice projection */}
      {(incoming.length > 0 || outgoing.length > 0) && (
        <div style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
          {outgoing.map((edge) => {
            const predColor = PREDICATES[edge.label]?.color || 'var(--accent-violet)';
            const verbal = getVerbalLabel(edge.label, edge.verbalLabel);
            return (
              <div key={edge.id} className="kgms-inspector-edge" title={edge.rationale || edge.label}>
                <span style={{ color: predColor, fontWeight: 600, fontSize: 11 }}>{verbal}</span>
                <ArrowRight size={11} style={{ opacity: 0.6, flexShrink: 0 }} />
                <button
                  type="button"
                  className="kgms-link-jump"
                  onClick={() => jumpToPeer(edge.peer, edge.target)}
                >
                  {edge.peer?.label || edge.target}
                </button>
                <button
                  type="button"
                  className="kgms-edge-remove"
                  onClick={() => openEdgeEditor(edge)}
                  title="Edit relationship"
                  style={{ marginRight: 2 }}
                >
                  <Edit3 size={11} />
                </button>
                <button
                  type="button"
                  className="kgms-edge-remove"
                  onClick={() => handleRemoveEdge(edge)}
                  title="Remove connection"
                  style={{ marginLeft: 0 }}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          {incoming.map((edge) => {
            const predColor = PREDICATES[edge.label]?.color || 'var(--accent-violet)';
            const passiveVerbal = getInverseVerbalLabel(edge.label);
            return (
              <div key={edge.id} className="kgms-inspector-edge" title={edge.rationale || `${edge.peer?.label || edge.source} ${getVerbalLabel(edge.label, edge.verbalLabel)} ${selectedNode.label}`}>
                <span style={{ color: predColor, fontWeight: 600, fontSize: 11 }}>{passiveVerbal}</span>
                <ArrowRight size={11} style={{ opacity: 0.6, flexShrink: 0 }} />
                <button
                  type="button"
                  className="kgms-link-jump"
                  onClick={() => jumpToPeer(edge.peer, edge.source)}
                >
                  {edge.peer?.label || edge.source}
                </button>
                <button
                  type="button"
                  className="kgms-edge-remove"
                  onClick={() => openEdgeEditor(edge)}
                  title="Edit relationship"
                  style={{ marginRight: 2 }}
                >
                  <Edit3 size={11} />
                </button>
                <button
                  type="button"
                  className="kgms-edge-remove"
                  onClick={() => handleRemoveEdge(edge)}
                  title="Remove connection"
                  style={{ marginLeft: 0 }}
                >
                  <X size={11} />
                </button>
              </div>
            );
          })}
          {editingEdge && (
            <div
              style={{
                marginTop: 8,
                padding: 8,
                background: 'var(--bg-primary)',
                borderRadius: 'var(--radius-sm)',
                border: '1px solid var(--surface-glass-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                <span>Edit Relationship</span>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setEdgeFlip((v) => !v)}
                  style={{ fontSize: 10, padding: '2px 6px' }}
                >
                  <ArrowLeftRight size={11} /> {edgeFlip ? 'Reversed' : 'Flip Direction'}
                </button>
              </div>
              <select
                className="query-input"
                value={edgePred}
                onChange={(e) => {
                  const nextPred = e.target.value;
                  setEdgePred(nextPred);
                  setEdgeVerbal(getVerbalLabel(nextPred));
                }}
                style={{ fontSize: 11, padding: '3px 6px' }}
              >
                {CANONICAL_PREDICATES.map((p) => (
                  <option key={p} value={p}>{PREDICATES[p]?.label} ({p})</option>
                ))}
              </select>
              <input
                type="text"
                className="query-input"
                placeholder="Verbal linking phrase..."
                value={edgeVerbal}
                onChange={(e) => setEdgeVerbal(e.target.value)}
                style={{ fontSize: 11, padding: '4px 6px' }}
              />
              <input
                type="text"
                className="query-input"
                placeholder="Rationale / explanation..."
                value={edgeRationale}
                onChange={(e) => setEdgeRationale(e.target.value)}
                style={{ fontSize: 11, padding: '4px 6px' }}
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingEdge(null)}>Cancel</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveEdgeEdit}>
                  <Check size={12} /> Save Edge
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Quick Actions */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() =>
            openCommandModal({
              mode: 'link',
              sourceId: isTopic ? `topic:${selectedNode.label}` : selectedNode.id,
              sourceLabel: isTopic ? `topic:${selectedNode.label}` : selectedNode.label,
            })
          }
        >
          <Link2 size={13} /> Connect from here
        </button>
        <button
          className="btn btn-secondary btn-sm"
          onClick={() =>
            openTrustedModal({
              noteId: matchingNote?.id || null,
              topicTitle: isTopic ? selectedNode.label : (selectedNode.parent || selectedNode.label),
              headings: isTopic ? [] : [selectedNode.label],
              existingContent: matchingNote?.content || '',
            })
          }
          style={{
            borderColor: 'rgba(34, 197, 94, 0.35)',
            color: '#4ade80',
          }}
        >
          <ShieldCheck size={13} /> {!isTopic && isStubContent(selectedNode.content) ? 'Generate / Elaborate' : 'Research'}
        </button>
        {matchingNote && (
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setActiveNote(matchingNote.id);
              if (onOpenNote) onOpenNote();
            }}
          >
            <ExternalLink size={13} /> Open Note
          </button>
        )}
      </div>
    </div>
  );
}
