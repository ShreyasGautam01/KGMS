import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  ReactFlow, ReactFlowProvider, Background, BackgroundVariant, MiniMap,
  useNodesState, useEdgesState, useReactFlow, ConnectionMode, MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Network, Search, X, Link2, Focus, Layers } from 'lucide-react';
import toast from 'react-hot-toast';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import useStagingStore from '../stores/stagingStore';
import { apiDetail, consolidateNote, isBackendOnline } from '../lib/api';
import { getVerbalLabel, getPredicateMeta } from '../lib/mockData';
import { computeCleanFlowLayout } from '../lib/elkGraphLayout';
import { flowNodeTypes } from './FlowNodes';
import SemanticEdge from './SemanticEdge';
import GraphControls from './GraphControls';
import GraphContextMenu from './GraphContextMenu';
import { PredicateSelect } from './ui';

const edgeTypes = { semantic: SemanticEdge };
const toSelected = (d) => ({
  id: d.id, type: d.type, content: d.content, label: d.label || d.title,
  parent: d.parent, heading: d.heading, citations: d.citations || [],
});

function GraphCanvasInner({ onRevealEditor, onToggleZen, layoutTick }) {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const {
    topics, microBlocks, edges: graphEdges, backendElements, expandedTopics, highlightedNodes, highlightedEdges,
    selectedNode, focusRequest, focusedTopicId, linkingFrom, canvasFilter, relayoutNonce,
    getAllElements, expandTopic, collapseTopic, toggleTopic, expandAll, collapseAll,
    setSelectedNode, setFocusedTopicId, setLinkingFrom, setCanvasFilter, triggerRelayout,
    focusRecallTopic, focusNodeInGraph, openCommandModal, createManualEdge, deleteManualEdge, deleteManualNode,
  } = useGraphStore();

  const [direction, setDirection] = useState('DOWN');
  const [labelMode, setLabelMode] = useState('smart');
  const [routing, setRouting] = useState('bezier');
  const [showMinimap, setShowMinimap] = useState(false);
  const [includeCrossLinks, setIncludeCrossLinks] = useState(true);
  const [focusedNeighborhood, setFocusedNeighborhood] = useState(null);
  const [hoveredNodeId, setHoveredNodeId] = useState(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [quickLinkTarget, setQuickLinkTarget] = useState(null);
  const [quickLinkSource, setQuickLinkSource] = useState(null);
  const [quickPredicate, setQuickPredicate] = useState('ENABLES');
  const [quickRationale, setQuickRationale] = useState('');
  const [isLinkingSave, setIsLinkingSave] = useState(false);
  const [baseLayout, setBaseLayout] = useState({ flowNodes: [], flowEdges: [] });
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const hasFitRef = useRef(false);

  const { rawNodes, rawEdges, topicSummaries, degreeMap } = useMemo(() => {
    const { nodes: rNodes = [], edges: rEdges = [] } = getAllElements();
    const counts = new Map(), deg = new Map(), topicList = [];
    rNodes.forEach(({ data: d = {} }) => {
      if (d.type === 'Topic') topicList.push({ id: d.id, label: d.label || d.title || d.id });
      else if (d.parent) counts.set(d.parent, (counts.get(d.parent) || 0) + 1);
    });
    rEdges.forEach((e) => {
      const d = e.data || e;
      deg.set(d.source, (deg.get(d.source) || 0) + 1);
      deg.set(d.target, (deg.get(d.target) || 0) + 1);
    });
    return {
      rawNodes: rNodes, rawEdges: rEdges, degreeMap: deg,
      topicSummaries: topicList.map((t) => ({ ...t, count: counts.get(t.id) || 0 })).sort((a, b) => b.count - a.count),
    };
  }, [topics, microBlocks, graphEdges, backendElements, getAllElements]);

  useEffect(() => {
    let cancelled = false;
    computeCleanFlowLayout({
      rawNodes, rawEdges, expandedTopics, direction, focusedTopicId,
      focusedNodeScope: focusedNeighborhood, includeCrossLinksInFocus: includeCrossLinks,
    }).then((result) => {
      if (cancelled) return;
      setBaseLayout({ flowNodes: result.flowNodes, flowEdges: result.flowEdges });
      requestAnimationFrame(() => {
        fitView({ padding: 0.16, duration: hasFitRef.current ? 240 : 0, maxZoom: 1.08 });
        hasFitRef.current = true;
      });
    });
    return () => { cancelled = true; };
  }, [rawNodes, rawEdges, expandedTopics, direction, focusedTopicId, focusedNeighborhood, includeCrossLinks, relayoutNonce, fitView]);

  useEffect(() => {
    if (!hasFitRef.current || !baseLayout.flowNodes.length) return;
    const t = setTimeout(() => fitView({ padding: 0.16, duration: 220, maxZoom: 1.08 }), 220);
    return () => clearTimeout(t);
  }, [layoutTick, fitView, baseLayout.flowNodes.length]);

  const findNoteByTitle = useCallback((title) => {
    const norm = title?.trim().toLowerCase();
    return norm ? (useNoteStore.getState().notes || []).find((n) => (n.title || '').trim().toLowerCase() === norm) || null : null;
  }, []);

  const handleOpenNoteByTitle = useCallback((title) => {
    const note = findNoteByTitle(title);
    if (note) { useNoteStore.getState().setActiveNote(note.id); onRevealEditor?.(); }
    else toast('No matching note found for this topic.');
  }, [findNoteByTitle, onRevealEditor]);

  useEffect(() => {
    const q = (canvasFilter || '').trim().toLowerCase();
    const activeNodeId = hoveredNodeId || selectedNode?.id || null;
    const filterIds = new Set();
    if (q) {
      baseLayout.flowNodes.forEach((fn) => {
        if (`${fn.data?.label || ''} ${fn.data?.type || ''} ${fn.data?.content || ''}`.toLowerCase().includes(q)) filterIds.add(fn.id);
      });
    }
    const connNodes = new Set(), connEdges = new Set();
    if (activeNodeId) {
      connNodes.add(activeNodeId);
      baseLayout.flowEdges.forEach((fe) => {
        if (fe.source === activeNodeId || fe.target === activeNodeId) {
          connEdges.add(fe.id); connNodes.add(fe.source); connNodes.add(fe.target);
        }
      });
    }
    const hEdge = hoveredEdgeId ? baseLayout.flowEdges.find((e) => e.id === hoveredEdgeId) : null;
    const hasGlobal = Boolean(q) || highlightedNodes?.size > 0;
    const hasLocal = Boolean(activeNodeId || hoveredEdgeId);

    setNodes(baseLayout.flowNodes.map((fn) => {
      const isTopic = fn.type === 'topicGroup';
      const isDirect = q ? filterIds.has(fn.id) : false;
      const isQuery = highlightedNodes?.has(fn.id);
      let isDimmed = false;
      if (q) isDimmed = !isDirect && !isTopic;
      else if (highlightedNodes?.size) isDimmed = !isQuery && !isTopic;
      else if (activeNodeId && !isTopic) isDimmed = !connNodes.has(fn.id);
      else if (hEdge && !isTopic) isDimmed = fn.id !== hEdge.source && fn.id !== hEdge.target;

      return {
        ...fn,
        selected: selectedNode?.id === fn.id,
        data: {
          ...fn.data,
          degree: degreeMap.get(fn.id) || 0,
          isHighlighted: Boolean(isDirect || isQuery),
          isHovered: hoveredNodeId === fn.id,
          isLinkingSource: linkingFrom?.id === fn.id,
          isFocusedBoard: focusedTopicId === fn.id,
          isDimmed,
          onFocusTopic: (id) => { setFocusedNeighborhood(null); expandTopic(id); setFocusedTopicId(id); },
          onExpandTopic: expandTopic,
          onCollapseTopic: collapseTopic,
          onOpenNote: handleOpenNoteByTitle,
        },
      };
    }));

    setEdges(baseLayout.flowEdges.map((fe) => {
      const pred = (fe.data?.predicate || 'RELATES_TO').toUpperCase();
      const meta = getPredicateMeta(pred);
      const isConnected = connEdges.has(fe.id) || hoveredEdgeId === fe.id || highlightedEdges?.has(fe.id);
      const isFilterEdge = q && (filterIds.has(fe.source) || filterIds.has(fe.target));
      return {
        ...fe,
        markerEnd: { type: MarkerType.ArrowClosed, width: 14, height: 14, color: isConnected ? meta.color : pred === 'RELATES_TO' ? '#52525b' : meta.color },
        data: { ...fe.data, routing, labelMode, isHovered: hoveredEdgeId === fe.id, isConnectedHighlight: isConnected || isFilterEdge, isDimmed: (hasGlobal && !highlightedEdges?.has(fe.id) && !isFilterEdge) || (hasLocal && !isConnected) },
      };
    }));
  }, [baseLayout, hoveredNodeId, hoveredEdgeId, selectedNode, highlightedNodes, highlightedEdges, canvasFilter, labelMode, routing, linkingFrom, focusedTopicId, degreeMap, expandTopic, collapseTopic, setFocusedTopicId, handleOpenNoteByTitle, setNodes, setEdges]);

  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    const allN = rawNodes.find((n) => n.data?.id === focusRequest.nodeId);
    if (allN?.data?.parent) expandTopic(allN.data.parent);
    if (focusedTopicId && allN?.data?.parent !== focusedTopicId) setFocusedTopicId(null);
    if (focusedNeighborhood) setFocusedNeighborhood(null);
    const t = setTimeout(() => fitView({ nodes: [{ id: focusRequest.nodeId }], duration: 320, padding: 0.85, maxZoom: 1.3 }), 180);
    return () => clearTimeout(t);
  }, [focusRequest, rawNodes, expandTopic, focusedTopicId, focusedNeighborhood, setFocusedTopicId, fitView]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (quickLinkTarget) { setQuickLinkTarget(null); setQuickLinkSource(null); }
      else if (linkingFrom) setLinkingFrom(null);
      else if (contextMenu) setContextMenu(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quickLinkTarget, linkingFrom, contextMenu, setLinkingFrom]);

  const openQuickLink = (src, tgt, x, y) => {
    setQuickLinkSource(src);
    setQuickLinkTarget({ target: tgt, x, y });
    setQuickPredicate('ENABLES');
    setQuickRationale('');
  };

  const handleNodeClick = useCallback((evt, node) => {
    setContextMenu(null);
    if (linkingFrom) {
      if (linkingFrom.id === node.id) { toast.error('Select a different target node or topic.'); return; }
      openQuickLink(linkingFrom, { id: node.id, label: node.data?.label || node.id }, evt.clientX || 320, evt.clientY || 240);
      return;
    }
    if (node.type === 'conceptCard') setSelectedNode(toSelected({ id: node.id, ...node.data }), null);
  }, [linkingFrom, setSelectedNode]);

  const handleNodeDoubleClick = useCallback((_e, node) => {
    if (node.type !== 'topicGroup') return;
    if (!node.data.isExpanded && (node.data.childCount || 0) > 0) expandTopic(node.id);
    else { setFocusedNeighborhood(null); expandTopic(node.id); setFocusedTopicId(node.id); }
  }, [expandTopic, setFocusedTopicId]);

  const handleEdgeClick = useCallback((_e, edge) => {
    setContextMenu(null);
    const src = rawNodes.find((n) => n.data?.id === edge.source);
    if (src?.data) setSelectedNode(toSelected(src.data), edge.id);
  }, [rawNodes, setSelectedNode]);

  const handleConnect = useCallback((c) => {
    if (!c?.source || !c?.target || c.source === c.target) return;
    const labelOf = (id) => nodes.find((n) => n.id === id)?.data?.label || id;
    openQuickLink({ id: c.source, label: labelOf(c.source) }, { id: c.target, label: labelOf(c.target) }, window.innerWidth / 2 - 155, window.innerHeight / 2 - 110);
  }, [nodes]);

  const handleContextAction = useCallback(async (action, target) => {
    const startLink = (id, label, type) => {
      setLinkingFrom({ id, label, type });
      toast(type === 'Topic' ? 'Click a destination node or topic to connect (Esc to cancel)' : 'Click any destination card or drag handles to connect (Esc to cancel)', { icon: '🔗' });
    };
    const openResearch = (topicTitle) => {
      const note = findNoteByTitle(topicTitle);
      useGraphStore.getState().openTrustedModal({ noteId: note?.id || null, topicTitle, existingContent: note?.content || '' });
    };
    const ACTIONS = {
      'node:inspect': () => setSelectedNode(target, null),
      'node:startLink': () => startLink(target.id, target.label, target.type),
      'node:focusTopic': () => { setFocusedTopicId(null); setFocusedNeighborhood({ id: target.id, label: target.label }); },
      'node:research': () => openResearch(target.label),
      'node:recall': () => focusRecallTopic(topicSummaries.find((t) => t.label.toLowerCase() === (target.parent || '').toLowerCase())?.id || 'all'),
      'node:openNote': () => handleOpenNoteByTitle(target.parent),
      'node:copyTitle': async () => { try { await navigator.clipboard.writeText(target.label); toast.success(`Copied "${target.label}"`); } catch { toast.error('Clipboard unavailable'); } },
      'node:delete': async () => { if (window.confirm(`Delete concept "${target.label}"?`)) { await deleteManualNode(target.id); toast.success(`Deleted "${target.label}"`); } },
      'topic:addConcept': () => openCommandModal({ mode: 'node', topicName: target.label }),
      'topic:startLink': () => startLink(target.id, target.label, 'Topic'),
      'topic:research': () => openResearch(target.label),
      'topic:consolidate': async () => {
        const note = findNoteByTitle(target.label);
        if (!note) return toast.error('No matching note found to consolidate.');
        if (!isBackendOnline()) return toast.error('Backend offline.');
        try {
          const res = await consolidateNote(note.id);
          await useStagingStore.getState().loadStagingItems();
          const cnt = res?.added_to_staging ?? res?.staged_count ?? 0;
          toast.success(cnt > 0 ? `Extracted ${cnt} staging item(s) for "${target.label}"` : `Consolidated "${target.label}"`);
        } catch (err) { toast.error(`Consolidation failed: ${apiDetail(err, err.message)}`); }
      },
      'topic:toggleExpand': () => toggleTopic(target.id),
      'topic:focus': () => { setFocusedNeighborhood(null); expandTopic(target.id); setFocusedTopicId(target.id); },
      'topic:openNote': () => handleOpenNoteByTitle(target.label),
      'topic:recall': () => focusRecallTopic(target.id),
      'edge:edit': () => { const el = rawNodes.find((n) => n.data?.id === target.source); if (el?.data) setSelectedNode(toSelected(el.data), target.id); },
      'edge:flip': async () => {
        try {
          await deleteManualEdge({ source_id: target.source, target_id: target.target, predicate: target.predicate });
          await createManualEdge({ source_id: target.target, target_id: target.source, predicate: target.predicate, rationale: target.rationale || '' });
          toast.success('Flipped edge direction');
        } catch (err) { toast.error(`Failed to flip edge: ${err.message}`); }
      },
      'edge:jumpSource': () => focusNodeInGraph(target.source),
      'edge:jumpTarget': () => focusNodeInGraph(target.target),
      'edge:delete': async () => {
        try {
          await deleteManualEdge({ source_id: target.source, target_id: target.target, predicate: target.predicate });
          toast.success('Relationship deleted');
        } catch (err) { toast.error(`Delete failed: ${err.message}`); }
      },
      'canvas:newNode': () => openCommandModal({ mode: 'node' }),
      'canvas:connect': () => openCommandModal({ mode: 'link' }),
      'canvas:relayout': triggerRelayout,
      'canvas:fit': () => fitView({ padding: 0.14, duration: 280 }),
      'canvas:expandAll': expandAll,
      'canvas:collapseAll': collapseAll,
      'canvas:toggleZen': () => onToggleZen?.(),
    };
    await ACTIONS[action]?.();
  }, [setSelectedNode, setLinkingFrom, setFocusedTopicId, findNoteByTitle, topicSummaries, focusRecallTopic, handleOpenNoteByTitle, deleteManualNode, openCommandModal, toggleTopic, expandTopic, rawNodes, deleteManualEdge, createManualEdge, focusNodeInGraph, triggerRelayout, fitView, expandAll, collapseAll, onToggleZen]);

  const handleConfirmQuickLink = async (e) => {
    e.preventDefault();
    const src = quickLinkSource || linkingFrom;
    if (!src || !quickLinkTarget?.target) return;
    setIsLinkingSave(true);
    try {
      await createManualEdge({ source_id: src.id, target_id: quickLinkTarget.target.id, predicate: quickPredicate, rationale: quickRationale.trim() });
      toast.success(`Linked "${src.label}" ${getVerbalLabel(quickPredicate)} "${quickLinkTarget.target.label}"`);
      setQuickLinkTarget(null); setQuickLinkSource(null); setLinkingFrom(null);
    } catch (err) {
      toast.error(`Failed to create link: ${err.message}`);
    } finally { setIsLinkingSave(false); }
  };

  const activeFocusLabel = focusedTopicId ? topicSummaries.find((t) => t.id === focusedTopicId)?.label || focusedTopicId : focusedNeighborhood?.label || '';

  return (
    <div className="graph-panel" onContextMenu={(e) => e.preventDefault()}>
      {rawNodes.length > 0 && (
        <div className="kgms-canvas-hud-bar">
          <div className="kgms-canvas-search">
            <Search size={13} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <input type="text" placeholder="Filter concepts…" value={canvasFilter} onChange={(e) => setCanvasFilter(e.target.value)} />
            {canvasFilter && (
              <button type="button" className="btn-ghost" style={{ padding: 2, display: 'inline-flex', color: 'var(--text-tertiary)' }} onClick={() => setCanvasFilter('')} title="Clear filter">
                <X size={12} />
              </button>
            )}
          </div>

          <div className="kgms-board-pills">
            <button type="button" className={`kgms-board-pill${!focusedTopicId && !focusedNeighborhood ? ' active' : ''}`} onClick={() => { setFocusedTopicId(null); setFocusedNeighborhood(null); }} title="Show entire Knowledge Map">
              <Layers size={11} /><span>All Topics</span>
            </button>
            {topicSummaries.filter((t) => t.count > 0).slice(0, 4).map((t) => (
              <button key={t.id} type="button" className={`kgms-board-pill${focusedTopicId === t.id ? ' active' : ''}`} onClick={() => { setFocusedNeighborhood(null); expandTopic(t.id); setFocusedTopicId(focusedTopicId === t.id ? null : t.id); }} title={`Focus board: ${t.label} (${t.count} concepts)`}>
                <span>{t.label}</span><span className="kgms-board-count">{t.count}</span>
              </button>
            ))}
          </div>

          {(focusedTopicId || focusedNeighborhood) && (
            <div className="kgms-hud-pill">
              <Focus size={12} /><span>Board: <strong>{activeFocusLabel}</strong></span>
              {focusedTopicId && <button type="button" className="btn-ghost" style={{ padding: '1px 6px', fontSize: 10, color: '#a5f3fc' }} onClick={() => setIncludeCrossLinks((v) => !v)} title="Toggle 1-hop external links">{includeCrossLinks ? '1-hop On' : 'Isolated'}</button>}
              <button type="button" className="btn-ghost fx ai-c" style={{ padding: '1px 5px', fontSize: 10, color: '#67e8f9', gap: 2 }} onClick={() => { setFocusedTopicId(null); setFocusedNeighborhood(null); }}><X size={11} /> Reset</button>
            </div>
          )}

          {linkingFrom && (
            <div className="kgms-hud-pill linking">
              <Link2 size={12} /><span>Linking from <strong>{linkingFrom.label}</strong> — click destination</span>
              <button type="button" className="btn-ghost" style={{ padding: '1px 5px', fontSize: 10, color: '#ddd6fe' }} onClick={() => { setLinkingFrom(null); setQuickLinkTarget(null); setQuickLinkSource(null); }}>Cancel</button>
            </div>
          )}
        </div>
      )}

      {rawNodes.length === 0 ? (
        <div className="graph-empty-state">
          <Network size={44} opacity={0.28} />
          <p className="txt-tert" style={{ fontSize: 'var(--text-sm)' }}>Create notes and consolidate them — or open Omnibar (Ctrl+K) to build your graph.</p>
        </div>
      ) : (
        <div className="graph-container">
          <ReactFlow
            nodes={nodes} edges={edges} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            nodeTypes={flowNodeTypes} edgeTypes={edgeTypes} connectionMode={ConnectionMode.Loose}
            onConnect={handleConnect} onNodeClick={handleNodeClick} onNodeDoubleClick={handleNodeDoubleClick} onEdgeClick={handleEdgeClick}
            onPaneClick={() => { setContextMenu(null); setQuickLinkTarget(null); setQuickLinkSource(null); setSelectedNode(null, null); }}
            onNodeMouseEnter={(_e, n) => setHoveredNodeId(n.id)} onNodeMouseLeave={() => setHoveredNodeId(null)}
            onEdgeMouseEnter={(_e, e) => setHoveredEdgeId(e.id)} onEdgeMouseLeave={() => setHoveredEdgeId(null)}
            onNodeContextMenu={(evt, n) => {
              evt.preventDefault();
              setContextMenu(n.type === 'topicGroup'
                ? { kind: 'topic', x: evt.clientX, y: evt.clientY, target: { id: n.id, label: n.data.label, isExpanded: Boolean(n.data.isExpanded), childCount: n.data.childCount || 0 } }
                : { kind: 'node', x: evt.clientX, y: evt.clientY, target: toSelected({ id: n.id, ...n.data }) });
            }}
            onEdgeContextMenu={(evt, edge) => {
              evt.preventDefault();
              const labelOf = (id) => nodes.find((n) => n.id === id)?.data?.label || id;
              const pred = (edge.data?.predicate || 'RELATES_TO').toUpperCase();
              setContextMenu({
                kind: 'edge', x: evt.clientX, y: evt.clientY,
                target: { id: edge.id, source: edge.source, target: edge.target, sourceLabel: labelOf(edge.source), targetLabel: labelOf(edge.target), predicate: pred, label: getVerbalLabel(pred, edge.data?.verbalLabel), rationale: edge.data?.rationale || '' },
              });
            }}
            onPaneContextMenu={(evt) => { evt.preventDefault(); setContextMenu({ kind: 'canvas', x: evt.clientX, y: evt.clientY, target: null }); }}
            minZoom={0.18} maxZoom={2.4} proOptions={{ hideAttribution: true }} deleteKeyCode={null}
          >
            <Background variant={BackgroundVariant.Dots} gap={22} size={1.2} color="rgba(255, 255, 255, 0.08)" />
            {showMinimap && (
              <MiniMap pannable zoomable nodeColor={(n) => (n.type === 'topicGroup' ? 'rgba(139, 92, 246, 0.25)' : '#4c4f69')} maskColor="rgba(10, 11, 15, 0.72)" style={{ background: '#121319', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 8, bottom: 66, right: 16 }} />
            )}
          </ReactFlow>
        </div>
      )}

      {rawNodes.length > 0 && (
        <GraphControls
          direction={direction} onChangeDirection={setDirection}
          labelMode={labelMode} onToggleLabelMode={() => setLabelMode((m) => (m === 'smart' ? 'all' : 'smart'))}
          routing={routing} onToggleRouting={() => setRouting((r) => (r === 'bezier' ? 'orthogonal' : 'bezier'))}
          showMinimap={showMinimap} onToggleMinimap={() => setShowMinimap((v) => !v)}
          onZoomIn={() => zoomIn({ duration: 180 })} onZoomOut={() => zoomOut({ duration: 180 })} onFit={() => fitView({ padding: 0.14, duration: 280 })}
          onExpandAll={expandAll} onCollapseAll={collapseAll}
        />
      )}

      <GraphContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} onAction={handleContextAction} />

      {(quickLinkSource || linkingFrom) && quickLinkTarget && (
        <form
          className="kgms-quicklink-popover"
          style={{ left: Math.max(12, Math.min(quickLinkTarget.x, window.innerWidth - 324)), top: Math.max(12, Math.min(quickLinkTarget.y, window.innerHeight - 230)) }}
          onSubmit={handleConfirmQuickLink}
        >
          <div className="fx jc-sb ai-c">
            <span className="fx ai-c gap-5" style={{ fontSize: 11, fontWeight: 700, color: '#c4b5fd' }}><Link2 size={12} /> Connect Concepts</span>
            <button type="button" className="btn-ghost" style={{ padding: 2 }} onClick={() => { setQuickLinkTarget(null); setQuickLinkSource(null); }}><X size={13} /></button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            <strong style={{ color: 'var(--text-primary)' }}>{(quickLinkSource || linkingFrom).label}</strong> → <strong style={{ color: 'var(--text-primary)' }}>{quickLinkTarget.target.label}</strong>
          </div>
          <PredicateSelect className="form-select" format="verbal" style={{ width: '100%', padding: '6px 8px', fontSize: 12 }} value={quickPredicate} onChange={(e) => setQuickPredicate(e.target.value)} />
          <input type="text" className="form-input" style={{ width: '100%', padding: '6px 8px', fontSize: 12 }} placeholder="Optional rationale..." value={quickRationale} onChange={(e) => setQuickRationale(e.target.value)} />
          <div className="fx gap-6" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setQuickLinkTarget(null); setQuickLinkSource(null); }}>Cancel</button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={isLinkingSave}>{isLinkingSave ? 'Linking...' : 'Create Link'}</button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function GraphCanvas(props) {
  return <ReactFlowProvider><GraphCanvasInner {...props} /></ReactFlowProvider>;
}
