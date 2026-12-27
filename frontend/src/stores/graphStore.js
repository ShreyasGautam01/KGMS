import { create } from 'zustand';
import toast from 'react-hot-toast';
import * as api from '../lib/api';
import { buildCytoscapeElements, CANONICAL_PREDICATES, mockApprovedEdges, mockMicroBlocks, mockTopics, normalizeClientPredicate } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';

const toggleSet = (setObj, id) => {
  const next = new Set(setObj);
  next.has(id) ? next.delete(id) : next.add(id);
  return next;
};

const useGraphStore = create((set, get) => ({
  topics: mockTopics,
  microBlocks: mockMicroBlocks,
  edges: mockApprovedEdges,
  backendElements: null,
  expandedTopics: new Set(),
  _didAutoExpand: false,
  highlightedNodes: new Set(),
  highlightedEdges: new Set(),
  activeViewMode: 'graph',
  selectedNode: null,
  selectedEdgeId: null,
  focusRequest: null,
  focusedTopicId: null,
  linkingFrom: null,
  canvasFilter: '',
  relayoutNonce: 0,
  recallTopicFilter: 'all',
  isLoading: false,
  commandModalOpen: false,
  commandPrefill: null,
  trustedModalOpen: false,
  trustedModalPrefill: null,

  getAllElements: () => {
    const state = get();
    if (api.isBackendOnline() && state.backendElements) {
      return { nodes: state.backendElements.nodes || [], edges: state.backendElements.edges || [] };
    }
    const all = buildCytoscapeElements(state.topics, state.microBlocks, state.edges, new Set(state.topics.map((t) => t.id)));
    return { nodes: all.filter((el) => !el.data.source), edges: all.filter((el) => !!el.data.source) };
  },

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
              if (n.data?.type !== 'Topic' && n.data?.parent) counts.set(n.data.parent, (counts.get(n.data.parent) || 0) + 1);
            });
            const [topId] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] || [];
            if (topId) nextExpanded = new Set([topId]);
            didAutoExpand = true;
          }
          set({ backendElements: data, expandedTopics: nextExpanded, _didAutoExpand: didAutoExpand, isLoading: false });
          return;
        }
      } catch (err) {
        console.error('Failed to load graph from API:', err);
        toast.error('Failed to load graph data');
      }
    }
    set({ backendElements: null, isLoading: false });
  },

  openCommandModal: (commandPrefill = null) => set({ commandModalOpen: true, commandPrefill }),
  closeCommandModal: () => set({ commandModalOpen: false, commandPrefill: null }),
  openTrustedModal: (trustedModalPrefill = null) => set({ trustedModalOpen: true, trustedModalPrefill }),
  closeTrustedModal: () => set({ trustedModalOpen: false, trustedModalPrefill: null }),

  createManualNode: async ({ topic_name, type, title, content, citations = [] }) => {
    if (api.isBackendOnline()) {
      const created = await api.createManualNode({ topic_name, type, title, content, citations });
      await get().loadGraph();
      get().expandTopic(created?.data?.parent || topic_name);
      return created;
    }
    const nextTopics = [...get().topics];
    let topic = nextTopics.find((t) => t.name.toLowerCase() === topic_name.trim().toLowerCase());
    if (!topic) {
      topic = { id: `topic_${Date.now()}`, name: topic_name.trim(), noteId: null };
      nextTopics.push(topic);
    }
    const newBlock = { id: `${title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now()}`, topicId: topic.id, type, title, content, citations };
    set((s) => ({ topics: nextTopics, microBlocks: [...s.microBlocks, newBlock] }));
    get().expandTopic(topic.id);
    return { data: { ...newBlock, label: title, parent: topic.id } };
  },

  updateManualNode: async (nodeId, updates) => {
    if (api.isBackendOnline()) {
      const updated = await api.updateManualNode(nodeId, updates);
      await get().loadGraph();
      if (get().selectedNode?.id === nodeId && updated?.data) {
        set({ selectedNode: { ...get().selectedNode, label: updated.data.label, type: updated.data.type, content: updated.data.content } });
      }
      return updated;
    }
    set((s) => ({
      microBlocks: s.microBlocks.map((b) => (b.id === nodeId ? { ...b, ...updates } : b)),
      selectedNode: s.selectedNode?.id === nodeId
        ? { ...s.selectedNode, label: updates.title || s.selectedNode.label, type: updates.type || s.selectedNode.type, content: updates.content ?? s.selectedNode.content }
        : s.selectedNode,
    }));
    return null;
  },

  deleteManualNode: async (nodeId) => {
    if (api.isBackendOnline()) {
      await api.deleteManualNode(nodeId);
      await get().loadGraph();
      if (get().selectedNode?.id === nodeId) set({ selectedNode: null });
      return;
    }
    set((s) => ({
      microBlocks: s.microBlocks.filter((b) => b.id !== nodeId),
      edges: s.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
      selectedNode: s.selectedNode?.id === nodeId ? null : s.selectedNode,
    }));
  },

  createManualEdge: async ({ source_id, target_id, predicate, verbalLabel, rationale, flip_on_passive = true }) => {
    if (api.isBackendOnline()) {
      const created = await api.createManualEdge({ source_id, target_id, predicate, verbalLabel, rationale, flip_on_passive });
      await get().loadGraph();
      return created;
    }
    const norm = normalizeClientPredicate(predicate, source_id, target_id, verbalLabel);
    if (!CANONICAL_PREDICATES.includes(norm.predicate)) throw new Error(`Invalid predicate: ${predicate}`);
    const newEdge = { id: `edge_manual_${Date.now()}`, source: norm.source_id, target: norm.target_id, predicate: norm.predicate, verbalLabel: norm.verbalLabel, rationale: rationale || '' };
    set((s) => ({ edges: [...s.edges, newEdge] }));
    return { data: { ...newEdge, label: norm.predicate, wasFlipped: norm.wasFlipped } };
  },

  updateManualEdge: async ({ source_id, target_id, old_predicate, new_predicate, verbalLabel, rationale, flip_direction = false }) => {
    if (api.isBackendOnline()) {
      const updated = await api.updateManualEdge({ source_id, target_id, old_predicate, new_predicate, verbalLabel, rationale, flip_direction });
      await get().loadGraph();
      return updated;
    }
    const norm = normalizeClientPredicate(new_predicate, flip_direction ? target_id : source_id, flip_direction ? source_id : target_id, verbalLabel);
    if (!CANONICAL_PREDICATES.includes(norm.predicate)) throw new Error(`Invalid predicate: ${new_predicate}`);
    const oldNorm = normalizeClientPredicate(old_predicate, source_id, target_id);
    const updatedEdge = { id: `${norm.source_id}-${norm.predicate}-${norm.target_id}`, source: norm.source_id, target: norm.target_id, predicate: norm.predicate, verbalLabel: norm.verbalLabel, rationale: rationale ?? '' };
    set((s) => ({ edges: s.edges.map((e) => (e.source === source_id && e.target === target_id && e.predicate === oldNorm.predicate ? updatedEdge : e)) }));
    return { data: { ...updatedEdge, label: norm.predicate } };
  },

  deleteManualEdge: async ({ source_id, target_id, predicate }) => {
    if (api.isBackendOnline()) {
      await api.deleteManualEdge({ source_id, target_id, predicate });
      await get().loadGraph();
      return;
    }
    set((s) => ({ edges: s.edges.filter((e) => !(e.source === source_id && e.target === target_id && e.predicate === predicate)) }));
  },

  reviewNode: async (nodeId, recalled) => {
    if (!nodeId) return null;
    if (api.isBackendOnline()) {
      try {
        const res = await api.reviewNode(nodeId, recalled);
        if (res) {
          set((s) => (!s.backendElements ? s : {
            backendElements: { ...s.backendElements, nodes: (s.backendElements.nodes || []).map((n) => (n.data.id === nodeId ? { ...n, data: { ...n.data, ...res } } : n)) },
          }));
          return res;
        }
      } catch (err) {
        console.error('Failed to persist review schedule:', err);
      }
    }
    const now = new Date();
    let updatedMeta = null;
    set((s) => ({
      microBlocks: s.microBlocks.map((b) => {
        if (b.id !== nodeId) return b;
        const nextCount = recalled ? (b.reviewCount || 0) + 1 : 0;
        const prevInterval = b.intervalDays || 0;
        const prevEase = b.easeFactor || 2.5;
        const nextInterval = !recalled ? 0 : nextCount === 1 ? 1 : nextCount === 2 ? 3 : Math.max(1, Math.round(Math.max(1, prevInterval) * prevEase));
        const nextEase = Number(Math.min(3.0, Math.max(1.3, prevEase + (recalled ? 0.05 : -0.2))).toFixed(2));
        updatedMeta = { id: nodeId, reviewCount: nextCount, intervalDays: nextInterval, easeFactor: nextEase, lastReviewedAt: now.toISOString(), nextReviewAt: new Date(now.getTime() + nextInterval * 86400000).toISOString() };
        return { ...b, ...updatedMeta };
      }),
    }));
    return updatedMeta;
  },

  getDueCount: () => {
    const nowMs = Date.now();
    return get().getAllElements().nodes.filter((n) => {
      if (n.data.type === 'Topic' || n.data.type === 'topic' || isStubContent(n.data.content)) return false;
      return !n.data.nextReviewAt || new Date(n.data.nextReviewAt).getTime() <= nowMs;
    }).length;
  },

  runGraphCommand: async (commandText) => {
    if (api.isBackendOnline()) {
      const res = await api.runGraphCommand(commandText);
      await get().loadGraph();
      if (res?.node?.data?.parent) get().expandTopic(res.node.data.parent);
      else if (res?.edge?.data) get().expandAll();
      return res;
    }
    const cmd = (commandText || '').trim();
    if (/^(\/(node|add)\b|node:)/i.test(cmd)) {
      const parts = cmd.replace(/^\/(node|add)\s+|^node:\s*/i, '').split('|').map((s) => s.trim());
      if (parts.length !== 4 || parts.some((p) => !p)) throw new Error('Use: /node <Topic> | <Definition|Feature|Pro|Con|Example> | <Title> | <Content>');
      const [topic_name, type, title, content] = parts;
      const created = await get().createManualNode({ topic_name, type, title, content });
      return { status: 'success', action: 'create_node', message: `Created '${title}'`, node: created };
    }
    const cleaned = cmd.replace(/^\/(link|connect)\s+|^connect\s+/i, '');
    const bm = cleaned.match(/^(.*?)\s*-\[\s*([^\]]+)\s*\]->\s*(.+)$/);
    const [src, pred, tgt] = bm ? bm.slice(1) : cleaned.split('->').map((s) => s.trim());
    if (!bm && (!src || !pred || !tgt)) throw new Error('Use: <Source> -> <verbal phrase or PREDICATE> -> <Target>');
    const { nodes } = get().getAllElements();
    const findId = (ref) => nodes.find((n) => n.data.id.toLowerCase() === ref.toLowerCase() || (n.data.label || '').toLowerCase() === ref.toLowerCase())?.data.id;
    const source_id = findId(src), target_id = findId(tgt);
    if (!source_id || !target_id) throw new Error('Could not find matching source or target in local mock graph.');
    const edge = await get().createManualEdge({ source_id, target_id, predicate: pred });
    return { status: 'success', action: 'create_edge', message: `Connected ${src} -> ${tgt}`, edge };
  },

  expandTopic: (id) => set((s) => ({ expandedTopics: new Set(s.expandedTopics).add(id) })),
  collapseTopic: (id) => set((s) => { const n = new Set(s.expandedTopics); n.delete(id); return { expandedTopics: n }; }),
  toggleTopic: (id) => set((s) => ({ expandedTopics: toggleSet(s.expandedTopics, id) })),
  expandAll: () => set((s) => ({
    expandedTopics: new Set(api.isBackendOnline() && s.backendElements ? s.backendElements.nodes.filter((n) => n.data.type === 'Topic').map((n) => n.data.id) : s.topics.map((t) => t.id)),
  })),
  collapseAll: () => set({ expandedTopics: new Set() }),
  setActiveViewMode: (activeViewMode) => set({ activeViewMode }),
  setFocusedTopicId: (focusedTopicId) => set({ focusedTopicId }),
  setLinkingFrom: (linkingFrom) => set({ linkingFrom }),
  setCanvasFilter: (canvasFilter) => set({ canvasFilter }),
  triggerRelayout: () => set((s) => ({ relayoutNonce: s.relayoutNonce + 1 })),
  focusRecallTopic: (topicId = 'all') => set({ recallTopicFilter: topicId || 'all', activeViewMode: 'recall' }),
  setRecallTopicFilter: (topicId) => set({ recallTopicFilter: topicId || 'all' }),
  setSelectedNode: (selectedNode, selectedEdgeId = null) => set({ selectedNode, selectedEdgeId }),

  focusNodeInGraph: (nodeId, edgeId = null) => {
    const match = (get().getAllElements().nodes || []).find((n) => n.data?.id === nodeId);
    set({
      activeViewMode: 'graph',
      selectedEdgeId: edgeId,
      focusRequest: { nodeId, ts: Date.now() },
      ...(match ? {
        selectedNode: {
          id: match.data.id, type: match.data.type, content: match.data.fullContent ?? match.data.content,
          label: match.data.label, parent: match.data.parent, heading: match.data.heading, citations: match.data.citations || [],
        },
      } : {}),
    });
  },

  highlightQueryResult: (nodeIds, edgeIds) => set({ highlightedNodes: new Set(nodeIds || []), highlightedEdges: new Set(edgeIds || []) }),
  clearHighlights: () => set({ highlightedNodes: new Set(), highlightedEdges: new Set() }),
  addMicroBlock: (block) => set((s) => ({ microBlocks: [...s.microBlocks, block] })),
  addEdge: (edge) => set((s) => ({ edges: [...s.edges, edge] })),
}));

export default useGraphStore;
