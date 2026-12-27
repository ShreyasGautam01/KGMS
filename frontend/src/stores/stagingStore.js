import { create } from 'zustand';
import { mockStagingItems } from '../lib/mockData';
import * as api from '../lib/api';
import toast from 'react-hot-toast';

const useStagingStore = create((set, get) => ({
  // State
  items: [],
  dismissedIds: new Set(),
  filter: 'all', // 'all' | 'nodes' | 'edges' | 'deep'
  dismissingId: null, // for animation
  approvingIds: {}, // map of itemId -> true while approve request is in flight
  errorsById: {}, // map of itemId -> error message on approval/dismiss failure
  highlightedItemId: null,
  isLoading: false,

  // Computed
  getPendingItems: () => {
    const state = get();
    let pending = state.items.filter((item) => item.status === 'PENDING');

    switch (state.filter) {
      case 'nodes':
        pending = pending.filter((item) => item.type === 'node');
        break;
      case 'edges':
        pending = pending.filter((item) => item.type === 'edge');
        break;
      case 'deep':
        pending = pending.filter((item) => item.source === 'deep_optimization');
        break;
      default:
        break;
    }

    return pending;
  },

  getPendingCount: () => {
    return get().items.filter((item) => item.status === 'PENDING').length;
  },

  getFilterCounts: () => {
    const items = get().items.filter((item) => item.status === 'PENDING');
    return {
      all: items.length,
      nodes: items.filter((i) => i.type === 'node').length,
      edges: items.filter((i) => i.type === 'edge').length,
      deep: items.filter((i) => i.source === 'deep_optimization').length,
    };
  },

  // Actions
  loadStagingItems: async () => {
    set({ isLoading: true });
    if (api.isBackendOnline()) {
      try {
        const items = await api.fetchStagingItems();
        if (items) {
          // Backend returns staging items with .id, .type, .status, .source, and .data (already parsed JSON dict)
          // We map data to match the camelCase structure of mock data if needed
          const mappedItems = items.map(item => ({
            id: item.id,
            type: item.type,
            status: item.status,
            source: item.source,
            createdAt: item.createdAt,
            data: item.data,
            dependencyStatus: item.dependencyStatus || null,
          }));
          set({ items: mappedItems, isLoading: false });
          return;
        }
      } catch (err) {
        console.error("Failed to load staging items from API:", err);
        toast.error("Failed to load staging items");
      }
    }
    // Fallback to mock
    set({ items: mockStagingItems, isLoading: false });
  },

  setFilter: (filter) => set({ filter }),

  focusStagingItem: (itemId) => {
    if (!itemId) return;
    set({ filter: 'all', highlightedItemId: itemId });
    setTimeout(() => {
      const el = document.getElementById(`staging-card-${itemId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 60);
    setTimeout(() => {
      set((s) => (s.highlightedItemId === itemId ? { highlightedItemId: null } : {}));
    }, 2200);
  },

  updateItem: async (itemId, updates) => {
    const prev = get().items.find((i) => i.id === itemId);
    if (api.isBackendOnline()) {
      try {
        const updated = await api.updateStagingItem(itemId, updates);
        if (updated) {
          const mergedData = { ...(updated.data || {}) };
          if (prev?.data) {
            if (!mergedData.source) {
              mergedData.source = updates.flip_direction ? prev.data.target : prev.data.source;
            }
            if (!mergedData.target) {
              mergedData.target = updates.flip_direction ? prev.data.source : prev.data.target;
            }
          }
          set((s) => ({
            items: s.items.map((i) =>
              i.id === itemId ? { ...i, ...updated, data: mergedData } : i
            ),
          }));
          return { ...updated, data: mergedData };
        }
      } catch (err) {
        const detail = err.response?.data?.detail || 'Failed to update staged relationship';
        toast.error(detail);
        return null;
      }
    }

    // Offline fallback refinement
    set((s) => ({
      items: s.items.map((i) => {
        if (i.id !== itemId || i.type !== 'edge') return i;
        const d = { ...i.data };
        if (updates.flip_direction) {
          const tmpId = d.source_id;
          d.source_id = d.target_id;
          d.target_id = tmpId;
          const tmpObj = d.source;
          d.source = d.target;
          d.target = tmpObj;
        }
        if (updates.predicate) d.predicate = updates.predicate;
        if (updates.verbalLabel !== undefined) d.verbalLabel = updates.verbalLabel;
        if (updates.rationale !== undefined) d.rationale = updates.rationale;
        d.needsDirectionReview = false;
        return { ...i, data: d };
      }),
    }));
    return get().items.find((i) => i.id === itemId) || null;
  },

  approveItem: async (itemId, { includeDependencies = false } = {}) => {
    const state = get();
    const item = state.items.find((i) => i.id === itemId);
    if (!item || state.approvingIds[itemId]) return null;

    set((s) => {
      const nextErrors = { ...s.errorsById };
      delete nextErrors[itemId];
      return {
        approvingIds: { ...s.approvingIds, [itemId]: true },
        errorsById: nextErrors,
      };
    });

    let approvedIds = [itemId];
    let actionMsg = '';

    if (api.isBackendOnline()) {
      try {
        const res = await api.approveStagingItem(itemId, { includeDependencies });
        if (Array.isArray(res?.approved_ids) && res.approved_ids.length > 0) {
          approvedIds = res.approved_ids;
        }
        actionMsg = res?.message || '';
      } catch (err) {
        console.error("Failed to approve staging item on API:", err);
        const detail =
          err.response?.data?.detail ||
          (err.response?.status ? `Approval failed (HTTP ${err.response.status})` : err.message) ||
          "Failed to approve item";
        toast.error(detail);
        set((s) => {
          const nextApproving = { ...s.approvingIds };
          delete nextApproving[itemId];
          return {
            approvingIds: nextApproving,
            errorsById: { ...s.errorsById, [itemId]: detail },
          };
        });
        return null;
      }
    }

    const approvedSet = new Set(approvedIds);
    set((s) => {
      const nextApproving = { ...s.approvingIds };
      delete nextApproving[itemId];
      return {
        items: s.items.map((i) =>
          approvedSet.has(i.id) ? { ...i, status: 'APPROVED' } : i
        ),
        approvingIds: nextApproving,
      };
    });

    if (api.isBackendOnline()) {
      await get().loadStagingItems();
    }

    return { item, approvedIds, message: actionMsg };
  },

  dismissItem: async (itemId) => {
    set({ dismissingId: itemId });
    let dismissedIds = [itemId];
    let actionMsg = '';

    if (api.isBackendOnline()) {
      try {
        const res = await api.dismissStagingItem(itemId);
        if (Array.isArray(res?.dismissed_ids) && res.dismissed_ids.length > 0) {
          dismissedIds = res.dismissed_ids;
        }
        actionMsg = res?.message || '';
      } catch (err) {
        console.error("Failed to dismiss staging item on API:", err);
        toast.error("Failed to dismiss item");
        set({ dismissingId: null });
        return null;
      }
    }

    const dismissedSet = new Set(dismissedIds);
    setTimeout(async () => {
      set((state) => ({
        items: state.items.map((i) =>
          dismissedSet.has(i.id) ? { ...i, status: 'DISMISSED' } : i
        ),
        dismissedIds: new Set([...state.dismissedIds, ...dismissedIds]),
        dismissingId: null,
      }));
      if (api.isBackendOnline()) {
        await get().loadStagingItems();
      }
    }, 350);

    return { dismissedIds, message: actionMsg };
  },

  restoreNode: async (nodeId) => {
    if (!api.isBackendOnline() || !nodeId) return false;
    try {
      const res = await api.restoreStagingNode(nodeId);
      await get().loadStagingItems();
      if (res?.restored_id) {
        get().focusStagingItem(res.restored_id);
      }
      toast.success(res?.message || `Restored concept '${nodeId}' to Staging`);
      return true;
    } catch (err) {
      toast.error(err.response?.data?.detail || 'Failed to restore concept');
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
      toast.error(err.response?.data?.detail || 'Failed to clean up orphaned items');
      return 0;
    }
  },

  // Add new items (from consolidation)
  addItems: (newItems) =>
    set((state) => ({
      items: [...newItems, ...state.items],
    })),
}));

export default useStagingStore;
