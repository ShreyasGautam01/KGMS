import { useState, useEffect, useMemo } from 'react';
import { X, Edit3, Trash2, Link2, Check, ExternalLink, ShieldCheck, AlertCircle, ArrowLeftRight } from 'lucide-react';
import toast from 'react-hot-toast';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import { apiDetail } from '../lib/api';
import { NODE_TYPES, getVerbalLabel } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';
import { CitationChips, EdgeRelationRow, PredicateSelect, TypeBadge } from './ui';

export default function ConceptInspector({ onOpenNote, variant = 'floating' }) {
  const {
    selectedNode, selectedEdgeId, setSelectedNode, getAllElements,
    updateManualNode, deleteManualNode, updateManualEdge, deleteManualEdge,
    openCommandModal, openTrustedModal, topics, microBlocks, edges: graphEdges, backendElements,
  } = useGraphStore();
  const { notes, setActiveNote } = useNoteStore();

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
    return {
      nodesMap: map,
      incoming: edges.filter((e) => e.data.target === selectedNode.id).map((e) => ({ ...e.data, peer: map.get(e.data.source) })),
      outgoing: edges.filter((e) => e.data.source === selectedNode.id).map((e) => ({ ...e.data, peer: map.get(e.data.target) })),
    };
  }, [selectedNode, getAllElements, topics, microBlocks, graphEdges, backendElements]);

  const openEdgeEditor = (edge) => {
    setEditingEdge(edge);
    setEdgePred(edge.label || edge.predicate || 'ENABLES');
    setEdgeVerbal(edge.verbalLabel || getVerbalLabel(edge.label));
    setEdgeRationale(edge.rationale || '');
    setEdgeFlip(false);
  };

  useEffect(() => {
    if (!selectedEdgeId || !selectedNode) return;
    const hit = [...outgoing, ...incoming].find((e) => e.id === selectedEdgeId);
    if (hit) openEdgeEditor(hit);
  }, [selectedEdgeId, selectedNode, outgoing, incoming]);

  if (!selectedNode) return null;
  const isTopic = selectedNode.type === 'Topic' || selectedNode.type === 'topic';
  const matchingNote = notes.find((n) => n.title === (selectedNode.parent || selectedNode.label) || n.id === selectedNode.dbId);

  const handleSaveEdit = async () => {
    if (!editTitle.trim() || !editContent.trim()) return;
    try {
      await updateManualNode(selectedNode.id, { title: editTitle.trim(), type: editType, content: editContent.trim() });
      toast.success('Concept updated');
      setIsEditing(false);
    } catch (err) { toast.error(apiDetail(err, 'Failed to update concept')); }
  };

  const handleDeleteNode = async () => {
    if (!window.confirm(`Delete concept "${selectedNode.label}"?`)) return;
    try {
      await deleteManualNode(selectedNode.id);
      await useNoteStore.getState().loadNotes();
      toast.success('Concept deleted');
    } catch (err) { toast.error(apiDetail(err, 'Failed to delete concept')); }
  };

  const handleRemoveEdge = async (edge) => {
    try {
      await deleteManualEdge({ source_id: edge.source, target_id: edge.target, predicate: edge.label });
      if (editingEdge?.id === edge.id) setEditingEdge(null);
      toast.success('Connection removed');
    } catch (err) { toast.error(apiDetail(err, 'Failed to remove connection')); }
  };

  const handleSaveEdgeEdit = async () => {
    if (!editingEdge) return;
    try {
      await updateManualEdge({
        source_id: editingEdge.source, target_id: editingEdge.target, old_predicate: editingEdge.label,
        new_predicate: edgePred, verbalLabel: edgeVerbal.trim() || undefined, rationale: edgeRationale.trim(), flip_direction: edgeFlip,
      });
      toast.success('Relationship updated');
      setEditingEdge(null);
    } catch (err) { toast.error(apiDetail(err, 'Failed to update relationship')); }
  };

  const jumpToPeer = (peerData, fallbackId) => {
    const t = peerData || nodesMap.get(fallbackId);
    if (t) setSelectedNode({ id: t.id, type: t.type, label: t.label, content: t.content || '', parent: t.parent, dbId: t.dbId, heading: t.heading || '', citations: t.citations || [] });
  };

  return (
    <div className={variant === 'drawer' ? 'kgms-inspector-drawer' : 'kgms-inspector-card'}>
      <div className="kgms-inspector-header">
        <div className="fx ai-c gap-8 minw-0">
          {!isTopic && <TypeBadge type={selectedNode.type} />}
          {selectedNode.parent && (
            <span className="txt-tert" style={{ fontSize: 11, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              in <strong>{selectedNode.parent}</strong>
            </span>
          )}
        </div>
        <div className="fx gap-4">
          {!isTopic && !isEditing && (
            <>
              <button className="btn btn-ghost btn-sm" onClick={() => {
                useGraphStore.getState().setLinkingFrom({ id: selectedNode.id, label: selectedNode.label, type: selectedNode.type });
                useGraphStore.getState().setActiveViewMode('graph');
                setSelectedNode(null);
                toast('Click any destination card on the Canvas to connect', { icon: '🔗' });
              }} title="Connect to another concept on Canvas"><Link2 size={13} style={{ color: '#a78bfa' }} /></button>
              <button className="btn btn-ghost btn-sm" onClick={() => setIsEditing(true)} title="Refine concept in your own words"><Edit3 size={13} /></button>
              <button className="btn btn-ghost btn-sm" onClick={handleDeleteNode} title="Delete concept"><Trash2 size={13} /></button>
            </>
          )}
          <button className="btn btn-ghost btn-sm" onClick={() => setSelectedNode(null)} title="Close inspector"><X size={14} /></button>
        </div>
      </div>

      {isEditing ? (
        <div className="fx-col gap-8" style={{ marginTop: 'var(--space-2)' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 'var(--space-2)' }}>
            <input type="text" className="query-input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
            <select className="query-input" value={editType} onChange={(e) => setEditType(e.target.value)}>
              {Object.keys(NODE_TYPES).map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <textarea rows={3} className="query-input" value={editContent} onChange={(e) => setEditContent(e.target.value)} />
          <div className="fx gap-8" style={{ justifyContent: 'flex-end' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setIsEditing(false)}>Cancel</button>
            <button className="btn btn-primary btn-sm" onClick={handleSaveEdit}><Check size={13} /> Save</button>
          </div>
        </div>
      ) : (
        <>
          <h4 style={{ fontSize: 'var(--text-base)', color: 'var(--text-primary)', margin: '4px 0 6px' }}>{selectedNode.label}</h4>
          {!isTopic && isStubContent(selectedNode.content) && (
            <div className="fx ai-c gap-6" style={{ fontSize: 11, color: 'var(--node-example)', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.25)', borderRadius: 4, padding: '4px 8px', marginBottom: 8 }}>
              <AlertCircle size={12} style={{ flexShrink: 0 }} />
              <span>Needs elaboration — write your own summary or research from trusted sources.</span>
            </div>
          )}
          {selectedNode.content && <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', lineHeight: 1.55, marginBottom: 'var(--space-3)' }}>{selectedNode.content}</p>}
          <CitationChips citations={selectedNode.citations} style={{ marginBottom: 'var(--space-3)' }} />
        </>
      )}

      {(incoming.length > 0 || outgoing.length > 0) && (
        <div style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
          {outgoing.map((edge) => (
            <EdgeRelationRow key={edge.id} compact edge={edge} direction="out" peerLabel={edge.peer?.label || edge.target} onJump={() => jumpToPeer(edge.peer, edge.target)} onEdit={() => openEdgeEditor(edge)} onRemove={() => handleRemoveEdge(edge)} />
          ))}
          {incoming.map((edge) => (
            <EdgeRelationRow key={edge.id} compact edge={edge} direction="in" peerLabel={edge.peer?.label || edge.source} selectedTitle={selectedNode.label} onJump={() => jumpToPeer(edge.peer, edge.source)} onEdit={() => openEdgeEditor(edge)} onRemove={() => handleRemoveEdge(edge)} />
          ))}
          {editingEdge && (
            <div className="fx-col gap-6" style={{ marginTop: 8, padding: 8, background: 'var(--bg-primary)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--surface-glass-border)' }}>
              <div className="fx jc-sb ai-c" style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-secondary)' }}>
                <span>Edit Relationship</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdgeFlip((v) => !v)} style={{ fontSize: 10, padding: '2px 6px' }}>
                  <ArrowLeftRight size={11} /> {edgeFlip ? 'Reversed' : 'Flip Direction'}
                </button>
              </div>
              <PredicateSelect value={edgePred} onChange={(e) => { setEdgePred(e.target.value); setEdgeVerbal(getVerbalLabel(e.target.value)); }} style={{ fontSize: 11, padding: '3px 6px' }} />
              <input type="text" className="query-input" placeholder="Verbal linking phrase..." value={edgeVerbal} onChange={(e) => setEdgeVerbal(e.target.value)} style={{ fontSize: 11, padding: '4px 6px' }} />
              <input type="text" className="query-input" placeholder="Rationale / explanation..." value={edgeRationale} onChange={(e) => setEdgeRationale(e.target.value)} style={{ fontSize: 11, padding: '4px 6px' }} />
              <div className="fx gap-6" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditingEdge(null)}>Cancel</button>
                <button type="button" className="btn btn-primary btn-sm" onClick={handleSaveEdgeEdit}><Check size={12} /> Save Edge</button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="fx fx-wrap gap-8" style={{ marginTop: 'var(--space-3)' }}>
        <button className="btn btn-secondary btn-sm" onClick={() => openCommandModal({ mode: 'link', sourceId: isTopic ? `topic:${selectedNode.label}` : selectedNode.id, sourceLabel: isTopic ? `topic:${selectedNode.label}` : selectedNode.label })}>
          <Link2 size={13} /> Connect from here
        </button>
        <button className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrustedModal({ noteId: matchingNote?.id || null, topicTitle: isTopic ? selectedNode.label : (selectedNode.parent || selectedNode.label), headings: isTopic ? [] : [selectedNode.label], existingContent: matchingNote?.content || '' })}>
          <ShieldCheck size={13} /> {!isTopic && isStubContent(selectedNode.content) ? 'Generate / Elaborate' : 'Research'}
        </button>
        {matchingNote && (
          <button className="btn btn-ghost btn-sm" onClick={() => { setActiveNote(matchingNote.id); onOpenNote?.(); }}>
            <ExternalLink size={13} /> Open Note
          </button>
        )}
      </div>
    </div>
  );
}
