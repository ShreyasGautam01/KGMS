import { create } from 'zustand';
import toast from 'react-hot-toast';
import * as api from '../lib/api';
import { apiDetail } from '../lib/api';
import { mockStagingItems } from '../lib/mockData';

const FILTERS = {
  nodes: (i) => i.type === 'node',
  edges: (i) => i.type === 'edge',
  deep: (i) => i.source === 'deep_optimization',
};

const useStagingStore = create((set, get) => ({
  items: [],
  dismissedIds: new Set(),
  filter: 'all',
  dismissingId: null,
  approvingIds: {},
  errorsById: {},
  highlightedItemId: null,
  isLoading: false,

  getPendingItems: () => {
    const { items, filter } = get();
    const pending = items.filter((i) => i.status === 'PENDING');
    return FILTERS[filter] ? pending.filter(FILTERS[filter]) : pending;
  },

  getPendingCount: () => get().items.filter((i) => i.status === 'PENDING').length,

  getFilterCounts: () => {
    const p = get().items.filter((i) => i.status === 'PENDING');
    return { all: p.length, nodes: p.filter(FILTERS.nodes).length, edges: p.filter(FILTERS.edges).length, deep: p.filter(FILTERS.deep).length };
  },

  loadStagingItems: async () => {
    set({ isLoading: true });
    if (api.isBackendOnline()) {
      try {
        const items = await api.fetchStagingItems();
        if (items) {
          set({
            items: items.map(({ id, type, status, source, createdAt, data, dependencyStatus = null }) => ({
              id, type, status, source, createdAt, data, dependencyStatus,
            })),
            isLoading: false,
          });
          return;
        }
      } catch (err) {
        console.error('Failed to load staging items from API:', err);
        toast.error('Failed to load staging items');
      }
    }
    set({ items: mockStagingItems, isLoading: false });
  },

  setFilter: (filter) => set({ filter }),

  focusStagingItem: (itemId) => {
    if (!itemId) return;
    set({ filter: 'all', highlightedItemId: itemId });
    setTimeout(() => document.getElementById(`staging-card-${itemId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
    setTimeout(() => set((s) => (s.highlightedItemId === itemId ? { highlightedItemId: null } : {})), 2200);
  },

  updateItem: async (itemId, updates) => {
    const prev = get().items.find((i) => i.id === itemId);
    if (api.isBackendOnline()) {
      try {
        const updated = await api.updateStagingItem(itemId, updates);
        if (updated) {
          const merged = { ...(updated.data || {}) };
          if (prev?.data) {
            merged.source ||= updates.flip_direction ? prev.data.target : prev.data.source;
            merged.target ||= updates.flip_direction ? prev.data.source : prev.data.target;
          }
          set((s) => ({ items: s.items.map((i) => (i.id === itemId ? { ...i, ...updated, data: merged } : i)) }));
          return { ...updated, data: merged };
        }
      } catch (err) {
        toast.error(apiDetail(err, 'Failed to update staged relationship'));
        return null;
      }
    }
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== itemId || i.type !== 'edge') return i;
        const d = { ...i.data, needsDirectionReview: false };
        if (updates.flip_direction) [d.source_id, d.target_id, d.source, d.target] = [d.target_id, d.source_id, d.target, d.source];
        if (updates.predicate) d.predicate = updates.predicate;
        if (updates.verbalLabel !== undefined) d.verbalLabel = updates.verbalLabel;
        if (updates.rationale !== undefined) d.rationale = updates.rationale;
        return { ...i, data: d };
      }),
    }));
    return get().items.find((i) => i.id === itemId) || null;
  },

  approveItem: async (itemId, { includeDependencies = false } = {}) => {
    const item = get().items.find((i) => i.id === itemId);
    if (!item || get().approvingIds[itemId]) return null;
    set((s) => {
      const nextErr = { ...s.errorsById };
      delete nextErr[itemId];
      return { approvingIds: { ...s.approvingIds, [itemId]: true }, errorsById: nextErr };
    });

    let approvedIds = [itemId];
    let message = '';
    if (api.isBackendOnline()) {
      try {
        const res = await api.approveStagingItem(itemId, { includeDependencies });
        if (res?.approved_ids?.length) approvedIds = res.approved_ids;
        message = res?.message || '';
      } catch (err) {
        const detail = apiDetail(err, 'Approval failed');
        toast.error(detail);
        set((s) => {
          const nextApp = { ...s.approvingIds };
          delete nextApp[itemId];
          return { approvingIds: nextApp, errorsById: { ...s.errorsById, [itemId]: detail } };
        });
        return null;
      }
    }

    const approvedSet = new Set(approvedIds);
    set((s) => {
      const nextApp = { ...s.approvingIds };
      delete nextApp[itemId];
      return { items: s.items.map((i) => (approvedSet.has(i.id) ? { ...i, status: 'APPROVED' } : i)), approvingIds: nextApp };
    });
    if (api.isBackendOnline()) await get().loadStagingItems();
    return { item, approvedIds, message };
  },

  dismissItem: async (itemId) => {
    set({ dismissingId: itemId });
    let dismissedIds = [itemId];
    let message = '';
    if (api.isBackendOnline()) {
      try {
        const res = await api.dismissStagingItem(itemId);
        if (res?.dismissed_ids?.length) dismissedIds = res.dismissed_ids;
        message = res?.message || '';
      } catch {
        toast.error('Failed to dismiss item');
        set({ dismissingId: null });
        return null;
      }
    }
    const dismissedSet = new Set(dismissedIds);
    setTimeout(async () => {
      set((s) => ({
        items: s.items.map((i) => (dismissedSet.has(i.id) ? { ...i, status: 'DISMISSED' } : i)),
        dismissedIds: new Set([...s.dismissedIds, ...dismissedIds]),
        dismissingId: null,
      }));
      if (api.isBackendOnline()) await get().loadStagingItems();
    }, 350);
    return { dismissedIds, message };
  },

  restoreNode: async (nodeId) => {
    if (!api.isBackendOnline() || !nodeId) return false;
    try {
      const res = await api.restoreStagingNode(nodeId);
      await get().loadStagingItems();
      if (res?.restored_id) get().focusStagingItem(res.restored_id);
      toast.success(res?.message || `Restored concept '${nodeId}' to Staging`);
      return true;
    } catch (err) {
      toast.error(apiDetail(err, 'Failed to restore concept'));
      return false;
    }
  },

  cleanupOrphans: async () => {
    if (!api.isBackendOnline()) return 0;
    try {
      const res = await api.cleanupOrphanedStagingEdges();
      await get().loadStagingItems();
      const cnt = res?.dismissed_ids?.length || 0;
      toast.success(res?.message || `Cleaned up ${cnt} orphaned connection(s)`);
      return cnt;
    } catch (err) {
      toast.error(apiDetail(err, 'Failed to clean up orphaned items'));
      return 0;
    }
  },

  addItems: (newItems) => set((s) => ({ items: [...newItems, ...s.items] })),
}));

export default useStagingStore;
