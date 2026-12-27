import { create } from 'zustand';
import {
  mockTopics,
  mockMicroBlocks,
  mockApprovedEdges,
  buildCytoscapeElements,
  CANONICAL_PREDICATES,
  normalizeClientPredicate,
} from '../lib/mockData';
import * as api from '../lib/api';
import { isStubContent } from '../lib/textUtils';
import toast from 'react-hot-toast';

const ALLOWED_PREDICATES = CANONICAL_PREDICATES;

const useGraphStore = create((set, get) => ({
  // State
  topics: mockTopics,
  microBlocks: mockMicroBlocks,
  edges: mockApprovedEdges,
  backendElements: null,
  expandedTopics: new Set(),
  _didAutoExpand: false,
  highlightedNodes: new Set(),
  highlightedEdges: new Set(),
  layoutMode: 'cose-bilkent', // 'cose-bilkent' | 'dagre' | 'circle'
  activeViewMode: 'graph', // 'graph' | 'hierarchy' | 'recall'
  selectedNode: null,
  selectedEdgeId: null,
  focusRequest: null, // { nodeId, ts }
  focusedTopicId: null,
  linkingFrom: null, // { id, label, type, parent } when connecting directly on canvas
  canvasFilter: '',
  relayoutNonce: 0,
  recallTopicFilter: 'all',
  isLoading: false,
  commandModalOpen: false,
  commandPrefill: null,
  trustedModalOpen: false,
  trustedModalPrefill: null,

  // Computed: Return ALL graph nodes & edges regardless of topic expansion
  getAllElements: () => {
    const state = get();
    if (api.isBackendOnline() && state.backendElements) {
      return {
        nodes: state.backendElements.nodes || [],
        edges: state.backendElements.edges || [],
      };
    }
    const topicIds = new Set(state.topics.map((t) => t.id));
    const all = buildCytoscapeElements(
      state.topics,
      state.microBlocks,
      state.edges,
      topicIds
    );
    return {
      nodes: all.filter((el) => !el.data.source),
      edges: all.filter((el) => !!el.data.source),
    };
  },

  // Computed: Get Cytoscape elements filtered by expandedTopics
  getElements: () => {
    const state = get();
    if (api.isBackendOnline() && state.backendElements) {
      const allNodes = state.backendElements.nodes || [];
      const allEdges = state.backendElements.edges || [];

      const filteredNodes = allNodes.filter((n) => {
        if (n.data.type === 'Topic') return true;
        const parent = n.data.parent;
        return parent ? state.expandedTopics.has(parent) : true;
      });

      const visibleNodeIds = new Set(filteredNodes.map((n) => n.data.id));
      const filteredEdges = allEdges.filter(
        (e) => visibleNodeIds.has(e.data.source) && visibleNodeIds.has(e.data.target)
      );

      return { nodes: filteredNodes, edges: filteredEdges };
    }
    return buildCytoscapeElements(
      state.topics,
      state.microBlocks,
      state.edges,
      state.expandedTopics
    );
  },

  // Actions
  loadGraph: async () => {
    set({ isLoading: true });
    if (api.isBackendOnline()) {
      try {
        const data = await api.fetchGraph();
        if (data) {
          const state = get();
          let nextExpanded = state.expandedTopics;
          let didAutoExpand = state._didAutoExpand;
          if (!didAutoExpand && nextExpanded.size === 0 && (data.nodes || []).length > 0) {
            const counts = new Map();
            (data.nodes || []).forEach((n) => {
              if (n.data?.type !== 'Topic' && n.data?.parent) {
                counts.set(n.data.parent, (counts.get(n.data.parent) || 0) + 1);
              }
            });
            let topId = null;
            let topCount = 0;
            counts.forEach((cnt, tId) => {
              if (cnt > topCount) {
                topCount = cnt;
                topId = tId;
              }
            });
            if (topId) {
              nextExpanded = new Set([topId]);
            }
            didAutoExpand = true;
          }
          set({
            backendElements: data,
            expandedTopics: nextExpanded,
            _didAutoExpand: didAutoExpand,
            isLoading: false,
          });
          return;
        }
      } catch (err) {
        console.error('Failed to load graph from API:', err);
        toast.error('Failed to load graph data');
      }
    }
    set({ backendElements: null, isLoading: false });
  },

  openCommandModal: (prefill = null) =>
    set({ commandModalOpen: true, commandPrefill: prefill }),

  closeCommandModal: () =>
    set({ commandModalOpen: false, commandPrefill: null }),

  openTrustedModal: (prefill = null) =>
    set({ trustedModalOpen: true, trustedModalPrefill: prefill }),

  closeTrustedModal: () =>
    set({ trustedModalOpen: false, trustedModalPrefill: null }),

  createManualNode: async ({ topic_name, type, title, content, citations = [] }) => {
    if (api.isBackendOnline()) {
      const created = await api.createManualNode({ topic_name, type, title, content, citations });
      await get().loadGraph();
      get().expandTopic(created?.data?.parent || topic_name);
      return created;
    }

    // Mock fallback
    let topic = get().topics.find(
      (t) => t.name.toLowerCase() === topic_name.trim().toLowerCase()
    );
    const nextTopics = [...get().topics];
    if (!topic) {
      topic = {
        id: `topic_${Date.now()}`,
        name: topic_name.trim(),
        noteId: null,
      };
      nextTopics.push(topic);
    }
    const newBlock = {
      id: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now()}`,
      topicId: topic.id,
      type,
      title,
      content,
      citations,
    };
    set((state) => ({
      topics: nextTopics,
      microBlocks: [...state.microBlocks, newBlock],
    }));
    get().expandTopic(topic.id);
    return { data: { ...newBlock, label: title, parent: topic.id } };
  },

  updateManualNode: async (nodeId, updates) => {
    if (api.isBackendOnline()) {
      const updated = await api.updateManualNode(nodeId, updates);
      await get().loadGraph();
      if (get().selectedNode?.id === nodeId && updated?.data) {
        set({
          selectedNode: {
            ...get().selectedNode,
            label: updated.data.label,
            type: updated.data.type,
            content: updated.data.content,
          },
        });
      }
      return updated;
    }

    set((state) => ({
      microBlocks: state.microBlocks.map((b) =>
        b.id === nodeId ? { ...b, ...updates } : b
      ),
      selectedNode:
        state.selectedNode?.id === nodeId
          ? {
              ...state.selectedNode,
              label: updates.title || state.selectedNode.label,
              type: updates.type || state.selectedNode.type,
              content: updates.content ?? state.selectedNode.content,
            }
          : state.selectedNode,
    }));
    return null;
  },

  deleteManualNode: async (nodeId) => {
    if (api.isBackendOnline()) {
      await api.deleteManualNode(nodeId);
      await get().loadGraph();
      if (get().selectedNode?.id === nodeId) {
        set({ selectedNode: null });
      }
      return;
    }
    set((state) => ({
      microBlocks: state.microBlocks.filter((b) => b.id !== nodeId),
      edges: state.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      selectedNode: state.selectedNode?.id === nodeId ? null : state.selectedNode,
    }));
  },

  createManualEdge: async ({ source_id, target_id, predicate, verbalLabel, rationale, flip_on_passive = true }) => {
    if (api.isBackendOnline()) {
      const created = await api.createManualEdge({
        source_id,
        target_id,
        predicate,
        verbalLabel,
        rationale,
        flip_on_passive,
      });
      await get().loadGraph();
      return created;
    }

    const norm = normalizeClientPredicate(predicate, source_id, target_id, verbalLabel);
    if (!ALLOWED_PREDICATES.includes(norm.predicate)) {
      throw new Error(`Invalid predicate: ${predicate}`);
    }
    const newEdge = {
      id: `edge_manual_${Date.now()}`,
      source: norm.source_id,
      target: norm.target_id,
      predicate: norm.predicate,
      verbalLabel: norm.verbalLabel,
      rationale: rationale || '',
    };
    set((state) => ({
      edges: [...state.edges, newEdge],
    }));
    return { data: { ...newEdge, label: norm.predicate, wasFlipped: norm.wasFlipped } };
  },

  updateManualEdge: async ({
    source_id,
    target_id,
    old_predicate,
    new_predicate,
    verbalLabel,
    rationale,
    flip_direction = false,
  }) => {
    if (api.isBackendOnline()) {
      const updated = await api.updateManualEdge({
        source_id,
        target_id,
        old_predicate,
        new_predicate,
        verbalLabel,
        rationale,
        flip_direction,
      });
      await get().loadGraph();
      return updated;
    }

    const norm = normalizeClientPredicate(
      new_predicate,
      flip_direction ? target_id : source_id,
      flip_direction ? source_id : target_id,
      verbalLabel
    );
    if (!ALLOWED_PREDICATES.includes(norm.predicate)) {
      throw new Error(`Invalid predicate: ${new_predicate}`);
    }
    const oldNorm = normalizeClientPredicate(old_predicate, source_id, target_id);
    const updatedEdge = {
      id: `${norm.source_id}-${norm.predicate}-${norm.target_id}`,
      source: norm.source_id,
      target: norm.target_id,
      predicate: norm.predicate,
      verbalLabel: norm.verbalLabel,
      rationale: rationale ?? '',
    };
    set((state) => ({
      edges: state.edges.map((e) =>
        e.source === source_id && e.target === target_id && e.predicate === oldNorm.predicate
          ? updatedEdge
          : e
      ),
    }));
    return { data: { ...updatedEdge, label: norm.predicate } };
  },

  deleteManualEdge: async ({ source_id, target_id, predicate }) => {
    if (api.isBackendOnline()) {
      await api.deleteManualEdge({ source_id, target_id, predicate });
      await get().loadGraph();
      return;
    }
    set((state) => ({
      edges: state.edges.filter(
        (e) => !(e.source === source_id && e.target === target_id && e.predicate === predicate)
      ),
    }));
  },

  reviewNode: async (nodeId, recalled) => {
    if (!nodeId) return null;
    if (api.isBackendOnline()) {
      try {
        const res = await api.reviewNode(nodeId, recalled);
        if (res) {
          set((state) => {
            if (!state.backendElements) return state;
            return {
              backendElements: {
                ...state.backendElements,
                nodes: (state.backendElements.nodes || []).map((n) =>
                  n.data.id === nodeId ? { ...n, data: { ...n.data, ...res } } : n
                ),
              },
            };
          });
          return res;
        }
      } catch (err) {
        console.error('Failed to persist review schedule:', err);
      }
    }

    // Offline SM-2 fallback in local state
    const now = new Date();
    let updatedMeta = null;
    set((state) => ({
      microBlocks: state.microBlocks.map((b) => {
        if (b.id !== nodeId) return b;
        const prevCount = b.reviewCount || 0;
        const prevInterval = b.intervalDays || 0;
        const prevEase = b.easeFactor || 2.5;
        const nextCount = recalled ? prevCount + 1 : 0;
        const nextInterval = !recalled
          ? 0
          : nextCount === 1
          ? 1
          : nextCount === 2
          ? 3
          : Math.max(1, Math.round(Math.max(1, prevInterval) * prevEase));
        const nextEase = Number(
          Math.min(3.0, Math.max(1.3, prevEase + (recalled ? 0.05 : -0.2))).toFixed(2)
        );
        const nextReview = new Date(now.getTime() + nextInterval * 86400000).toISOString();
        updatedMeta = {
          id: nodeId,
          reviewCount: nextCount,
          intervalDays: nextInterval,
          easeFactor: nextEase,
          lastReviewedAt: now.toISOString(),
          nextReviewAt: nextReview,
        };
        return { ...b, ...updatedMeta };
      }),
    }));
    return updatedMeta;
  },

  getDueCount: () => {
    const { nodes } = get().getAllElements();
    const nowMs = Date.now();
    return nodes.filter((n) => {
      if (n.data.type === 'Topic' || n.data.type === 'topic') return false;
      if (isStubContent(n.data.content)) return false;
      if (!n.data.nextReviewAt) return true;
      return new Date(n.data.nextReviewAt).getTime() <= nowMs;
    }).length;
  },

  runGraphCommand: async (commandText) => {
    if (api.isBackendOnline()) {
      const res = await api.runGraphCommand(commandText);
      await get().loadGraph();
      if (res?.node?.data?.parent) {
        get().expandTopic(res.node.data.parent);
      } else if (res?.edge?.data) {
        get().expandAll();
      }
      return res;
    }

    // Offline client-side parser mirroring backend command syntax
    const cmd = (commandText || '').trim();
    if (/^(\/(node|add)\b|node:)/i.test(cmd)) {
      const cleaned = cmd.replace(/^\/(node|add)\s+|^node:\s*/i, '');
      const parts = cleaned.split('|').map((s) => s.trim());
      if (parts.length !== 4 || parts.some((p) => !p)) {
        throw new Error('Use: /node <Topic> | <Definition|Feature|Pro|Con|Example> | <Title> | <Content>');
      }
      const [topic_name, type, title, content] = parts;
      const created = await get().createManualNode({ topic_name, type, title, content });
      return { status: 'success', action: 'create_node', message: `Created '${title}'`, node: created };
    }

    const cleaned = cmd.replace(/^\/(link|connect)\s+|^connect\s+/i, '');
    const bracketMatch = cleaned.match(/^(.*?)\s*-\[\s*([^\]]+)\s*\]->\s*(.+)$/);
    let src, pred, tgt;
    if (bracketMatch) {
      [, src, pred, tgt] = bracketMatch;
    } else {
      const parts = cleaned.split('->').map((s) => s.trim());
      if (parts.length !== 3 || parts.some((p) => !p)) {
        throw new Error('Use: <Source> -> <verbal phrase or PREDICATE> -> <Target>');
      }
      [src, pred, tgt] = parts;
    }
    const { nodes } = get().getAllElements();
    const findId = (ref) => {
      const lower = ref.toLowerCase();
      const hit = nodes.find(
        (n) => n.data.id.toLowerCase() === lower || (n.data.label || '').toLowerCase() === lower
      );
      return hit?.data.id;
    };
    const source_id = findId(src);
    const target_id = findId(tgt);
    if (!source_id || !target_id) {
      throw new Error('Could not find matching source or target in local mock graph.');
    }
    const edge = await get().createManualEdge({ source_id, target_id, predicate: pred });
    return { status: 'success', action: 'create_edge', message: `Connected ${src} -> ${tgt}`, edge };
  },

  expandTopic: (topicId) =>
    set((state) => {
      const next = new Set(state.expandedTopics);
      next.add(topicId);
      return { expandedTopics: next };
    }),

  collapseTopic: (topicId) =>
    set((state) => {
      const next = new Set(state.expandedTopics);
      next.delete(topicId);
      return { expandedTopics: next };
    }),

  toggleTopic: (topicId) =>
    set((state) => {
      const next = new Set(state.expandedTopics);
      if (next.has(topicId)) {
        next.delete(topicId);
      } else {
        next.add(topicId);
      }
      return { expandedTopics: next };
    }),

  expandAll: () =>
    set((state) => {
      const topicIds =
        api.isBackendOnline() && state.backendElements
          ? state.backendElements.nodes
              .filter((n) => n.data.type === 'Topic')
              .map((n) => n.data.id)
          : state.topics.map((t) => t.id);
      return { expandedTopics: new Set(topicIds) };
    }),

  collapseAll: () => set({ expandedTopics: new Set() }),

  setLayout: (mode) => set({ layoutMode: mode }),

  setActiveViewMode: (mode) => set({ activeViewMode: mode }),

  setFocusedTopicId: (topicId) => set({ focusedTopicId: topicId }),

  setLinkingFrom: (sourceInfo) => set({ linkingFrom: sourceInfo }),

  setCanvasFilter: (q) => set({ canvasFilter: q }),

  triggerRelayout: () => set((s) => ({ relayoutNonce: s.relayoutNonce + 1 })),

  focusRecallTopic: (topicId = 'all') =>
    set({ recallTopicFilter: topicId || 'all', activeViewMode: 'recall' }),

  setRecallTopicFilter: (topicId) => set({ recallTopicFilter: topicId || 'all' }),

  setSelectedNode: (node, edgeId = null) => set({ selectedNode: node, selectedEdgeId: edgeId }),

  focusNodeInGraph: (nodeId, edgeId = null) => {
    const { nodes } = get().getAllElements();
    const match = (nodes || []).find((n) => n.data?.id === nodeId);
    set({
      activeViewMode: 'graph',
      selectedEdgeId: edgeId,
      focusRequest: { nodeId, ts: Date.now() },
      ...(match
        ? {
            selectedNode: {
              id: match.data.id,
              type: match.data.type,
              content: match.data.fullContent ?? match.data.content,
              label: match.data.label,
              parent: match.data.parent,
              heading: match.data.heading,
              citations: match.data.citations || [],
            },
          }
        : {}),
    });
  },

  highlightQueryResult: (nodeIds, edgeIds) =>
    set({
      highlightedNodes: new Set(nodeIds || []),
      highlightedEdges: new Set(edgeIds || []),
    }),

  clearHighlights: () =>
    set({
      highlightedNodes: new Set(),
      highlightedEdges: new Set(),
    }),

  addMicroBlock: (block) =>
    set((state) => ({
      microBlocks: [...state.microBlocks, block],
    })),

  addEdge: (edge) =>
    set((state) => ({
      edges: [...state.edges, edge],
    })),
}));

export default useGraphStore;
