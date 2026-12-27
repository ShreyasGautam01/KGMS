import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MiniMap,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ConnectionMode,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Network, Search, X, Link2, Focus, Layers } from 'lucide-react';
import toast from 'react-hot-toast';
import useGraphStore from '../stores/graphStore';
import useNoteStore from '../stores/noteStore';
import useStagingStore from '../stores/stagingStore';
import {
  getVerbalLabel,
  getPredicateMeta,
  PREDICATES,
  CANONICAL_PREDICATES,
} from '../lib/mockData';
import { computeCleanFlowLayout } from '../lib/elkGraphLayout';
import { flowNodeTypes } from './FlowNodes';
import SemanticEdge from './SemanticEdge';
import GraphControls from './GraphControls';
import GraphContextMenu from './GraphContextMenu';
import { consolidateNote, isBackendOnline } from '../lib/api';

const edgeTypes = { semantic: SemanticEdge };

function GraphCanvasInner({ onRevealEditor, onToggleZen, layoutTick }) {
  const { fitView, zoomIn, zoomOut } = useReactFlow();

  const getAllElements = useGraphStore((s) => s.getAllElements);
  const expandedTopics = useGraphStore((s) => s.expandedTopics);
  const highlightedNodes = useGraphStore((s) => s.highlightedNodes);
  const highlightedEdges = useGraphStore((s) => s.highlightedEdges);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const focusRequest = useGraphStore((s) => s.focusRequest);
  const focusedTopicId = useGraphStore((s) => s.focusedTopicId);
  const linkingFrom = useGraphStore((s) => s.linkingFrom);
  const canvasFilter = useGraphStore((s) => s.canvasFilter);
  const relayoutNonce = useGraphStore((s) => s.relayoutNonce);

  const topics = useGraphStore((s) => s.topics);
  const microBlocks = useGraphStore((s) => s.microBlocks);
  const graphEdges = useGraphStore((s) => s.edges);
  const backendElements = useGraphStore((s) => s.backendElements);

  const expandTopic = useGraphStore((s) => s.expandTopic);
  const collapseTopic = useGraphStore((s) => s.collapseTopic);
  const toggleTopic = useGraphStore((s) => s.toggleTopic);
  const expandAll = useGraphStore((s) => s.expandAll);
  const collapseAll = useGraphStore((s) => s.collapseAll);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const setFocusedTopicId = useGraphStore((s) => s.setFocusedTopicId);
  const setLinkingFrom = useGraphStore((s) => s.setLinkingFrom);
  const setCanvasFilter = useGraphStore((s) => s.setCanvasFilter);
  const triggerRelayout = useGraphStore((s) => s.triggerRelayout);
  const focusRecallTopic = useGraphStore((s) => s.focusRecallTopic);
  const focusNodeInGraph = useGraphStore((s) => s.focusNodeInGraph);
  const openCommandModal = useGraphStore((s) => s.openCommandModal);
  const createManualEdge = useGraphStore((s) => s.createManualEdge);
  const deleteManualEdge = useGraphStore((s) => s.deleteManualEdge);
  const deleteManualNode = useGraphStore((s) => s.deleteManualNode);

  // Canvas view preferences
  const [direction, setDirection] = useState('DOWN');
  const [labelMode, setLabelMode] = useState('smart'); // 'smart' | 'all'
  const [routing, setRouting] = useState('bezier'); // 'bezier' | 'orthogonal'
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
  const hasFitInitiallyRef = useRef(false);

  // Raw graph elements & Topic metadata for Scope Switcher
  const { rawNodes, rawEdges, topicSummaries, degreeMap } = useMemo(() => {
    const { nodes: rNodes = [], edges: rEdges = [] } = getAllElements();
    const counts = new Map();
    const deg = new Map();
    const topicList = [];

    rNodes.forEach((n) => {
      const d = n.data || {};
      if (d.type === 'Topic') {
        topicList.push({ id: d.id, label: d.label || d.title || d.id });
      } else if (d.parent) {
        counts.set(d.parent, (counts.get(d.parent) || 0) + 1);
      }
    });

    rEdges.forEach((e) => {
      const d = e.data || e;
      deg.set(d.source, (deg.get(d.source) || 0) + 1);
      deg.set(d.target, (deg.get(d.target) || 0) + 1);
    });

    const summaries = topicList
      .map((t) => ({ ...t, count: counts.get(t.id) || 0 }))
      .sort((a, b) => b.count - a.count);

    return { rawNodes: rNodes, rawEdges: rEdges, topicSummaries: summaries, degreeMap: deg };
  }, [topics, microBlocks, graphEdges, backendElements, getAllElements]);

  // Run asynchronous ELKjs + VPSC compound layout whenever structure/scope/direction changes
  useEffect(() => {
    let cancelled = false;
    computeCleanFlowLayout({
      rawNodes,
      rawEdges,
      expandedTopics,
      direction,
      focusedTopicId,
      focusedNodeScope: focusedNeighborhood,
      includeCrossLinksInFocus: includeCrossLinks,
    }).then((result) => {
      if (cancelled) return;
      setBaseLayout({ flowNodes: result.flowNodes, flowEdges: result.flowEdges });
      requestAnimationFrame(() => {
        fitView({ padding: 0.16, duration: hasFitInitiallyRef.current ? 240 : 0, maxZoom: 1.08 });
        hasFitInitiallyRef.current = true;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [
    rawNodes,
    rawEdges,
    expandedTopics,
    direction,
    focusedTopicId,
    focusedNeighborhood,
    includeCrossLinks,
    relayoutNonce,
    fitView,
  ]);

  // Re-fit smoothly on sidebar open/close transitions
  useEffect(() => {
    if (!hasFitInitiallyRef.current || baseLayout.flowNodes.length === 0) return;
    const timer = setTimeout(() => {
      fitView({ padding: 0.16, duration: 220, maxZoom: 1.08 });
    }, 220);
    return () => clearTimeout(timer);
  }, [layoutTick, fitView, baseLayout.flowNodes.length]);

  const findNoteByTitle = useCallback((topicTitle) => {
    if (!topicTitle) return null;
    const notes = useNoteStore.getState().notes || [];
    const norm = topicTitle.trim().toLowerCase();
    return notes.find((n) => (n.title || '').trim().toLowerCase() === norm) || null;
  }, []);

  const handleOpenNoteByTitle = useCallback(
    (topicTitle) => {
      const note = findNoteByTitle(topicTitle);
      if (note) {
        useNoteStore.getState().setActiveNote(note.id);
        onRevealEditor?.();
      } else {
        toast('No matching note found for this topic.');
      }
    },
    [findNoteByTitle, onRevealEditor]
  );

  // Sync interactive highlight / filter / hover states without recalculating ELK coordinates
  useEffect(() => {
    const q = (canvasFilter || '').trim().toLowerCase();
    const activeNodeId = hoveredNodeId || selectedNode?.id || null;

    // Identify filter matches
    const filterMatchedIds = new Set();
    if (q) {
      baseLayout.flowNodes.forEach((fn) => {
        const hay = `${fn.data?.label || ''} ${fn.data?.type || ''} ${fn.data?.content || ''}`.toLowerCase();
        if (hay.includes(q)) filterMatchedIds.add(fn.id);
      });
    }

    // Connected neighborhood when hovering or selecting a card
    const connectedNodeIds = new Set();
    const connectedEdgeIds = new Set();
    if (activeNodeId) {
      connectedNodeIds.add(activeNodeId);
      baseLayout.flowEdges.forEach((fe) => {
        if (fe.source === activeNodeId || fe.target === activeNodeId) {
          connectedEdgeIds.add(fe.id);
          connectedNodeIds.add(fe.source);
          connectedNodeIds.add(fe.target);
        }
      });
    }

    const hasGlobalFilter = Boolean(q) || (highlightedNodes && highlightedNodes.size > 0);
    const hasLocalFocus = Boolean(activeNodeId || hoveredEdgeId);

    const nextNodes = baseLayout.flowNodes.map((fn) => {
      const isTopic = fn.type === 'topicGroup';
      const isDirectFilterMatch = q ? filterMatchedIds.has(fn.id) : false;
      const isQueryMatch = highlightedNodes?.has(fn.id);
      const isNeighborhoodMember = activeNodeId ? connectedNodeIds.has(fn.id) : false;

      let isDimmed = false;
      if (q) {
        isDimmed = !isDirectFilterMatch && !isTopic;
      } else if (highlightedNodes && highlightedNodes.size > 0) {
        isDimmed = !isQueryMatch && !isTopic;
      } else if (activeNodeId && !isTopic) {
        isDimmed = !isNeighborhoodMember;
      } else if (hoveredEdgeId && !isTopic) {
        const hEdge = baseLayout.flowEdges.find((e) => e.id === hoveredEdgeId);
        isDimmed = hEdge ? fn.id !== hEdge.source && fn.id !== hEdge.target : false;
      }

      return {
        ...fn,
        selected: selectedNode?.id === fn.id,
        data: {
          ...fn.data,
          degree: degreeMap.get(fn.id) || 0,
          isHighlighted: Boolean(isDirectFilterMatch || isQueryMatch),
          isHovered: hoveredNodeId === fn.id,
          isLinkingSource: linkingFrom?.id === fn.id,
          isFocusedBoard: focusedTopicId === fn.id,
          isDimmed,
          onFocusTopic: (tId) => {
            setFocusedNeighborhood(null);
            expandTopic(tId);
            setFocusedTopicId(tId);
          },
          onExpandTopic: (tId) => expandTopic(tId),
          onCollapseTopic: (tId) => collapseTopic(tId),
          onOpenNote: handleOpenNoteByTitle,
        },
      };
    });

    const nextEdges = baseLayout.flowEdges.map((fe) => {
      const pred = (fe.data?.predicate || 'RELATES_TO').toUpperCase();
      const meta = getPredicateMeta(pred);
      const isConnected =
        connectedEdgeIds.has(fe.id) || hoveredEdgeId === fe.id || highlightedEdges?.has(fe.id);
      const isFilterEdge =
        q && (filterMatchedIds.has(fe.source) || filterMatchedIds.has(fe.target));
      const isDimmed =
        (hasGlobalFilter && !highlightedEdges?.has(fe.id) && !isFilterEdge) ||
        (hasLocalFocus && !isConnected);

      return {
        ...fe,
        markerEnd: {
          type: MarkerType.ArrowClosed,
          width: 14,
          height: 14,
          color: isConnected ? meta.color : pred === 'RELATES_TO' ? '#52525b' : meta.color,
        },
        data: {
          ...fe.data,
          routing,
          labelMode,
          isHovered: hoveredEdgeId === fe.id,
          isConnectedHighlight: isConnected || isFilterEdge,
          isDimmed,
        },
      };
    });

    setNodes(nextNodes);
    setEdges(nextEdges);
  }, [
    baseLayout,
    hoveredNodeId,
    hoveredEdgeId,
    selectedNode,
    highlightedNodes,
    highlightedEdges,
    canvasFilter,
    labelMode,
    routing,
    linkingFrom,
    focusedTopicId,
    degreeMap,
    expandTopic,
    collapseTopic,
    setFocusedTopicId,
    handleOpenNoteByTitle,
    setNodes,
    setEdges,
  ]);

  // Smooth zoom to requested node (from Note Pills, ⌘K Omnibar, Query Panel)
  useEffect(() => {
    if (!focusRequest?.nodeId) return;
    const allN = rawNodes.find((n) => n.data?.id === focusRequest.nodeId);
    if (allN?.data?.parent) {
      expandTopic(allN.data.parent);
    }
    if (focusedTopicId && allN?.data?.parent !== focusedTopicId) {
      setFocusedTopicId(null);
    }
    if (focusedNeighborhood) {
      setFocusedNeighborhood(null);
    }
    const timer = setTimeout(() => {
      fitView({ nodes: [{ id: focusRequest.nodeId }], duration: 320, padding: 0.85, maxZoom: 1.3 });
    }, 180);
    return () => clearTimeout(timer);
  }, [focusRequest, rawNodes, expandTopic, focusedTopicId, focusedNeighborhood, setFocusedTopicId, fitView]);

  // Escape closes quick-link or context menus
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      if (quickLinkTarget) {
        setQuickLinkTarget(null);
        setQuickLinkSource(null);
      } else if (linkingFrom) {
        setLinkingFrom(null);
      } else if (contextMenu) {
        setContextMenu(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [quickLinkTarget, linkingFrom, contextMenu, setLinkingFrom]);

  const handleNodeClick = useCallback(
    (evt, node) => {
      setContextMenu(null);
      const activeSource = linkingFrom;
      if (activeSource) {
        if (activeSource.id === node.id) {
          toast.error('Select a different target node or topic.');
          return;
        }
        setQuickLinkSource(activeSource);
        setQuickLinkTarget({
          target: { id: node.id, label: node.data?.label || node.id },
          x: evt.clientX || 320,
          y: evt.clientY || 240,
        });
        setQuickPredicate('ENABLES');
        setQuickRationale('');
        return;
      }

      if (node.type === 'conceptCard') {
        setSelectedNode(
          {
            id: node.id,
            type: node.data.type,
            content: node.data.content,
            label: node.data.label,
            parent: node.data.parent,
            heading: node.data.heading,
            citations: node.data.citations || [],
          },
          null
        );
      }
    },
    [linkingFrom, setSelectedNode]
  );

  const handleNodeDoubleClick = useCallback(
    (_evt, node) => {
      if (node.type === 'topicGroup') {
        if (!node.data.isExpanded && (node.data.childCount || 0) > 0) {
          expandTopic(node.id);
        } else {
          setFocusedNeighborhood(null);
          expandTopic(node.id);
          setFocusedTopicId(node.id);
        }
      }
    },
    [expandTopic, setFocusedTopicId]
  );

  const handleEdgeClick = useCallback(
    (_evt, edge) => {
      setContextMenu(null);
      const src = rawNodes.find((n) => n.data?.id === edge.source);
      if (src?.data) {
        setSelectedNode(
          {
            id: src.data.id,
            type: src.data.type,
            content: src.data.content,
            label: src.data.label || src.data.title,
            parent: src.data.parent,
            heading: src.data.heading,
            citations: src.data.citations || [],
          },
          edge.id
        );
      }
    },
    [rawNodes, setSelectedNode]
  );

  // Drag handle -> handle connection directly opens Inline Predicate Picker!
  const handleConnect = useCallback(
    (connection) => {
      if (!connection?.source || !connection?.target || connection.source === connection.target) return;
      const srcNode = nodes.find((n) => n.id === connection.source);
      const tgtNode = nodes.find((n) => n.id === connection.target);
      setQuickLinkSource({
        id: connection.source,
        label: srcNode?.data?.label || connection.source,
      });
      setQuickLinkTarget({
        target: {
          id: connection.target,
          label: tgtNode?.data?.label || connection.target,
        },
        x: window.innerWidth / 2 - 155,
        y: window.innerHeight / 2 - 110,
      });
      setQuickPredicate('ENABLES');
      setQuickRationale('');
    },
    [nodes]
  );

  // Native Spatial Right-Click Menus
  const handleNodeContextMenu = useCallback((evt, node) => {
    evt.preventDefault();
    if (node.type === 'topicGroup') {
      setContextMenu({
        kind: 'topic',
        x: evt.clientX,
        y: evt.clientY,
        target: {
          id: node.id,
          label: node.data.label,
          isExpanded: Boolean(node.data.isExpanded),
          childCount: node.data.childCount || 0,
        },
      });
    } else {
      setContextMenu({
        kind: 'node',
        x: evt.clientX,
        y: evt.clientY,
        target: {
          id: node.id,
          label: node.data.label,
          type: node.data.type,
          content: node.data.content,
          parent: node.data.parent,
          heading: node.data.heading,
          citations: node.data.citations || [],
        },
      });
    }
  }, []);

  const handleEdgeContextMenu = useCallback(
    (evt, edge) => {
      evt.preventDefault();
      const src = nodes.find((n) => n.id === edge.source);
      const tgt = nodes.find((n) => n.id === edge.target);
      const pred = (edge.data?.predicate || 'RELATES_TO').toUpperCase();
      setContextMenu({
        kind: 'edge',
        x: evt.clientX,
        y: evt.clientY,
        target: {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          sourceLabel: src?.data?.label || edge.source,
          targetLabel: tgt?.data?.label || edge.target,
          predicate: pred,
          label: getVerbalLabel(pred, edge.data?.verbalLabel),
          rationale: edge.data?.rationale || '',
        },
      });
    },
    [nodes]
  );

  const handlePaneContextMenu = useCallback((evt) => {
    evt.preventDefault();
    setContextMenu({ kind: 'canvas', x: evt.clientX, y: evt.clientY, target: null });
  }, []);

  const handleContextAction = useCallback(
    async (action, target) => {
      switch (action) {
        case 'node:inspect':
          setSelectedNode(target, null);
          break;
        case 'node:startLink':
          setLinkingFrom({ id: target.id, label: target.label, type: target.type });
          toast('Click any destination card or drag handles to connect (Esc to cancel)', { icon: '🔗' });
          break;
        case 'node:focusTopic':
          setFocusedTopicId(null);
          setFocusedNeighborhood({ id: target.id, label: target.label });
          break;
        case 'node:research': {
          const note = findNoteByTitle(target.parent);
          useGraphStore.getState().openTrustedModal({
            noteId: note?.id || null,
            topicTitle: target.label,
            existingContent: note?.content || '',
          });
          break;
        }
        case 'node:recall': {
          const matchTopic = topicSummaries.find(
            (t) => t.label.toLowerCase() === (target.parent || '').toLowerCase()
          );
          focusRecallTopic(matchTopic?.id || 'all');
          break;
        }
        case 'node:openNote':
          handleOpenNoteByTitle(target.parent);
          break;
        case 'node:copyTitle':
          try {
            await navigator.clipboard.writeText(target.label);
            toast.success(`Copied "${target.label}"`);
          } catch {
            toast.error('Clipboard unavailable');
          }
          break;
        case 'node:delete':
          if (window.confirm(`Delete concept "${target.label}"?`)) {
            await deleteManualNode(target.id);
            toast.success(`Deleted "${target.label}"`);
          }
          break;

        // Topic actions
        case 'topic:addConcept':
          openCommandModal({ mode: 'node', topicName: target.label });
          break;
        case 'topic:startLink':
          setLinkingFrom({ id: target.id, label: target.label, type: 'Topic' });
          toast('Click a destination node or topic to connect (Esc to cancel)', { icon: '🔗' });
          break;
        case 'topic:research': {
          const note = findNoteByTitle(target.label);
          useGraphStore.getState().openTrustedModal({
            noteId: note?.id || null,
            topicTitle: target.label,
            existingContent: note?.content || '',
          });
          break;
        }
        case 'topic:consolidate': {
          const note = findNoteByTitle(target.label);
          if (!note) {
            toast.error('No matching note found to consolidate.');
            break;
          }
          if (!isBackendOnline()) {
            toast.error('Backend offline.');
            break;
          }
          try {
            const res = await consolidateNote(note.id);
            await useStagingStore.getState().loadStagingItems();
            const count = res?.staged_count ?? res?.items?.length ?? 0;
            toast.success(
              count > 0
                ? `Extracted ${count} staging item(s) for "${target.label}"`
                : `Consolidated "${target.label}"`
            );
          } catch (err) {
            toast.error(`Consolidation failed: ${err.message}`);
          }
          break;
        }
        case 'topic:toggleExpand':
          toggleTopic(target.id);
          break;
        case 'topic:focus':
          setFocusedNeighborhood(null);
          expandTopic(target.id);
          setFocusedTopicId(target.id);
          break;
        case 'topic:openNote':
          handleOpenNoteByTitle(target.label);
          break;
        case 'topic:recall':
          focusRecallTopic(target.id);
          break;

        // Edge actions
        case 'edge:edit': {
          const el = rawNodes.find((n) => n.data?.id === target.source);
          if (el?.data) {
            setSelectedNode(
              {
                id: el.data.id,
                type: el.data.type,
                content: el.data.content,
                label: el.data.label || el.data.title,
                parent: el.data.parent,
                heading: el.data.heading,
                citations: el.data.citations || [],
              },
              target.id
            );
          }
          break;
        }
        case 'edge:flip':
          try {
            await deleteManualEdge({
              source_id: target.source,
              target_id: target.target,
              predicate: target.predicate,
            });
            await createManualEdge({
              source_id: target.target,
              target_id: target.source,
              predicate: target.predicate,
              rationale: target.rationale || '',
            });
            toast.success('Flipped edge direction');
          } catch (err) {
            toast.error(`Failed to flip edge: ${err.message}`);
          }
          break;
        case 'edge:jumpSource':
          focusNodeInGraph(target.source);
          break;
        case 'edge:jumpTarget':
          focusNodeInGraph(target.target);
          break;
        case 'edge:delete':
          try {
            await deleteManualEdge({
              source_id: target.source,
              target_id: target.target,
              predicate: target.predicate,
            });
            toast.success('Relationship deleted');
          } catch (err) {
            toast.error(`Delete failed: ${err.message}`);
          }
          break;

        // Canvas actions
        case 'canvas:newNode':
          openCommandModal({ mode: 'node' });
          break;
        case 'canvas:connect':
          openCommandModal({ mode: 'link' });
          break;
        case 'canvas:relayout':
          triggerRelayout();
          break;
        case 'canvas:fit':
          fitView({ padding: 0.14, duration: 280 });
          break;
        case 'canvas:expandAll':
          expandAll();
          break;
        case 'canvas:collapseAll':
          collapseAll();
          break;
        case 'canvas:toggleZen':
          onToggleZen?.();
          break;
        default:
          break;
      }
    },
    [
      setSelectedNode,
      setLinkingFrom,
      setFocusedTopicId,
      findNoteByTitle,
      topicSummaries,
      focusRecallTopic,
      handleOpenNoteByTitle,
      deleteManualNode,
      openCommandModal,
      toggleTopic,
      expandTopic,
      rawNodes,
      deleteManualEdge,
      createManualEdge,
      focusNodeInGraph,
      triggerRelayout,
      fitView,
      expandAll,
      collapseAll,
      onToggleZen,
    ]
  );

  const handleConfirmQuickLink = async (e) => {
    e.preventDefault();
    const src = quickLinkSource || linkingFrom;
    if (!src || !quickLinkTarget?.target) return;
    setIsLinkingSave(true);
    try {
      await createManualEdge({
        source_id: src.id,
        target_id: quickLinkTarget.target.id,
        predicate: quickPredicate,
        rationale: quickRationale.trim(),
      });
      toast.success(
        `Linked "${src.label}" ${getVerbalLabel(quickPredicate)} "${quickLinkTarget.target.label}"`
      );
      setQuickLinkTarget(null);
      setQuickLinkSource(null);
      setLinkingFrom(null);
    } catch (err) {
      toast.error(`Failed to create link: ${err.message}`);
    } finally {
      setIsLinkingSave(false);
    }
  };

  const activeFocusLabel = focusedTopicId
    ? topicSummaries.find((t) => t.id === focusedTopicId)?.label || focusedTopicId
    : focusedNeighborhood?.label || '';

  return (
    <div
      className="graph-panel"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Top-Left Canvas HUD: Node Filter + Heptabase Topic Board Chips */}
      {rawNodes.length > 0 && (
        <div className="kgms-canvas-hud-bar">
          <div className="kgms-canvas-search">
            <Search size={13} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} />
            <input
              type="text"
              placeholder="Filter concepts…"
              value={canvasFilter}
              onChange={(e) => setCanvasFilter(e.target.value)}
            />
            {canvasFilter && (
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: 2, display: 'inline-flex', color: 'var(--text-tertiary)' }}
                onClick={() => setCanvasFilter('')}
                title="Clear filter"
              >
                <X size={12} />
              </button>
            )}
          </div>

          {/* Board Scope Switcher */}
          <div className="kgms-board-pills">
            <button
              type="button"
              className={`kgms-board-pill${!focusedTopicId && !focusedNeighborhood ? ' active' : ''}`}
              onClick={() => {
                setFocusedTopicId(null);
                setFocusedNeighborhood(null);
              }}
              title="Show entire Knowledge Map"
            >
              <Layers size={11} />
              <span>All Topics</span>
            </button>
            {topicSummaries
              .filter((t) => t.count > 0)
              .slice(0, 4)
              .map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`kgms-board-pill${focusedTopicId === t.id ? ' active' : ''}`}
                  onClick={() => {
                    setFocusedNeighborhood(null);
                    expandTopic(t.id);
                    setFocusedTopicId(focusedTopicId === t.id ? null : t.id);
                  }}
                  title={`Focus board: ${t.label} (${t.count} concepts)`}
                >
                  <span>{t.label}</span>
                  <span className="kgms-board-count">{t.count}</span>
                </button>
              ))}
          </div>

          {(focusedTopicId || focusedNeighborhood) && (
            <div className="kgms-hud-pill">
              <Focus size={12} />
              <span>
                Board: <strong>{activeFocusLabel}</strong>
              </span>
              {focusedTopicId && (
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '1px 6px', fontSize: 10, color: '#a5f3fc' }}
                  onClick={() => setIncludeCrossLinks((v) => !v)}
                  title="Toggle 1-hop external links"
                >
                  {includeCrossLinks ? '1-hop On' : 'Isolated'}
                </button>
              )}
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '1px 5px', fontSize: 10, color: '#67e8f9', display: 'inline-flex', alignItems: 'center', gap: 2 }}
                onClick={() => {
                  setFocusedTopicId(null);
                  setFocusedNeighborhood(null);
                }}
              >
                <X size={11} /> Reset
              </button>
            </div>
          )}

          {linkingFrom && (
            <div className="kgms-hud-pill linking">
              <Link2 size={12} />
              <span>
                Linking from <strong>{linkingFrom.label}</strong> — click destination
              </span>
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '1px 5px', fontSize: 10, color: '#ddd6fe' }}
                onClick={() => {
                  setLinkingFrom(null);
                  setQuickLinkTarget(null);
                  setQuickLinkSource(null);
                }}
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      )}

      {rawNodes.length === 0 ? (
        <div className="graph-empty-state">
          <Network size={44} opacity={0.28} />
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-tertiary)' }}>
            Create notes and consolidate them — or open Omnibar (Ctrl+K) to build your graph.
          </p>
        </div>
      ) : (
        <div className="graph-container">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            nodeTypes={flowNodeTypes}
            edgeTypes={edgeTypes}
            connectionMode={ConnectionMode.Loose}
            onConnect={handleConnect}
            onNodeClick={handleNodeClick}
            onNodeDoubleClick={handleNodeDoubleClick}
            onEdgeClick={handleEdgeClick}
            onPaneClick={() => {
              setContextMenu(null);
              setQuickLinkTarget(null);
              setQuickLinkSource(null);
              setSelectedNode(null, null);
            }}
            onNodeMouseEnter={(_e, n) => setHoveredNodeId(n.id)}
            onNodeMouseLeave={() => setHoveredNodeId(null)}
            onEdgeMouseEnter={(_e, e) => setHoveredEdgeId(e.id)}
            onEdgeMouseLeave={() => setHoveredEdgeId(null)}
            onNodeContextMenu={handleNodeContextMenu}
            onEdgeContextMenu={handleEdgeContextMenu}
            onPaneContextMenu={handlePaneContextMenu}
            minZoom={0.18}
            maxZoom={2.4}
            proOptions={{ hideAttribution: true }}
            deleteKeyCode={null}
          >
            <Background
              variant={BackgroundVariant.Dots}
              gap={22}
              size={1.2}
              color="rgba(255, 255, 255, 0.08)"
            />
            {showMinimap && (
              <MiniMap
                pannable
                zoomable
                nodeColor={(n) => (n.type === 'topicGroup' ? 'rgba(139, 92, 246, 0.25)' : '#4c4f69')}
                maskColor="rgba(10, 11, 15, 0.72)"
                style={{
                  background: '#121319',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: 8,
                  bottom: 66,
                  right: 16,
                }}
              />
            )}
          </ReactFlow>
        </div>
      )}

      {/* Centered Bottom Floating Dock */}
      {rawNodes.length > 0 && (
        <GraphControls
          direction={direction}
          onChangeDirection={setDirection}
          labelMode={labelMode}
          onToggleLabelMode={() => setLabelMode((m) => (m === 'smart' ? 'all' : 'smart'))}
          routing={routing}
          onToggleRouting={() => setRouting((r) => (r === 'bezier' ? 'orthogonal' : 'bezier'))}
          showMinimap={showMinimap}
          onToggleMinimap={() => setShowMinimap((v) => !v)}
          onZoomIn={() => zoomIn({ duration: 180 })}
          onZoomOut={() => zoomOut({ duration: 180 })}
          onFit={() => fitView({ padding: 0.14, duration: 280 })}
          onExpandAll={expandAll}
          onCollapseAll={collapseAll}
        />
      )}

      {/* Right-Click Context Menu */}
      <GraphContextMenu
        menu={contextMenu}
        onClose={() => setContextMenu(null)}
        onAction={handleContextAction}
      />

      {/* Inline Quick-Link Popover */}
      {(quickLinkSource || linkingFrom) && quickLinkTarget && (
        <form
          className="kgms-quicklink-popover"
          style={{
            left: Math.max(12, Math.min(quickLinkTarget.x, window.innerWidth - 324)),
            top: Math.max(12, Math.min(quickLinkTarget.y, window.innerHeight - 230)),
          }}
          onSubmit={handleConfirmQuickLink}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#c4b5fd', display: 'flex', alignItems: 'center', gap: 5 }}>
              <Link2 size={12} /> Connect Concepts
            </span>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: 2 }}
              onClick={() => {
                setQuickLinkTarget(null);
                setQuickLinkSource(null);
              }}
            >
              <X size={13} />
            </button>
          </div>
          <div style={{ fontSize: 11.5, color: 'var(--text-secondary)', lineHeight: 1.4 }}>
            <strong style={{ color: 'var(--text-primary)' }}>
              {(quickLinkSource || linkingFrom).label}
            </strong>{' '}
            →{' '}
            <strong style={{ color: 'var(--text-primary)' }}>{quickLinkTarget.target.label}</strong>
          </div>
          <select
            className="form-select"
            style={{ width: '100%', padding: '6px 8px', fontSize: 12 }}
            value={quickPredicate}
            onChange={(e) => setQuickPredicate(e.target.value)}
          >
            {CANONICAL_PREDICATES.map((predKey) => {
              const meta = PREDICATES[predKey];
              return (
                <option key={predKey} value={predKey}>
                  {meta?.label || predKey} ({meta?.verbal || predKey})
                </option>
              );
            })}
          </select>
          <input
            type="text"
            className="form-input"
            style={{ width: '100%', padding: '6px 8px', fontSize: 12 }}
            placeholder="Optional rationale..."
            value={quickRationale}
            onChange={(e) => setQuickRationale(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setQuickLinkTarget(null);
                setQuickLinkSource(null);
              }}
            >
              Cancel
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={isLinkingSave}>
              {isLinkingSave ? 'Linking...' : 'Create Link'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export default function GraphCanvas(props) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
