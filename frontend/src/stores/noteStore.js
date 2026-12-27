import { create } from 'zustand';
import toast from 'react-hot-toast';
import * as api from '../lib/api';
import { apiDetail } from '../lib/api';
import { mockNotes } from '../lib/mockData';
import { buildSectionsHtml, toPlainText } from '../lib/textUtils';
import useGraphStore from './graphStore';

const isLocalNote = (id) => id && id.startsWith('note_');

const useNoteStore = create((set, get) => ({
  notes: [],
  activeNoteId: null,
  draftTitle: '',
  draftContent: '',
  contentVersion: 0,
  searchQuery: '',
  sortBy: 'recent',
  isLoading: false,
  saveStatus: 'saved',

  getActiveNote: () => get().notes.find((n) => n.id === get().activeNoteId) || null,

  getFilteredNotes: () => {
    const { notes, searchQuery, sortBy } = get();
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? notes.filter((n) => (n.title || '').toLowerCase().includes(q) || toPlainText(n.content || '').toLowerCase().includes(q))
      : [...notes];
    return sortBy === 'alpha'
      ? filtered.sort((a, b) => a.title.localeCompare(b.title))
      : filtered.sort((a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt));
  },

  loadNotes: async () => {
    set({ isLoading: true });
    let list = mockNotes;
    if (api.isBackendOnline()) {
      try {
        list = (await api.fetchNotes()) || mockNotes;
      } catch (err) {
        console.error('Failed to load notes from API:', err);
        toast.error('Failed to load notes');
      }
    }
    set({ notes: list, isLoading: false });
    if (list.length > 0 && !get().activeNoteId) get().setActiveNote(list[0].id);
  },

  setActiveNote: (noteId) => {
    const note = get().notes.find((n) => n.id === noteId);
    set({ activeNoteId: noteId, draftTitle: note?.title || '', draftContent: note?.content || '', saveStatus: 'saved' });
  },

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setSortBy: (sortBy) => set({ sortBy }),

  updateDraftTitle: (draftTitle) => {
    const active = get().getActiveNote();
    const dirty = active ? draftTitle !== (active.title || '') || get().draftContent !== (active.content || '') : false;
    set({ draftTitle, saveStatus: dirty ? 'unsaved' : 'saved' });
  },

  updateDraftContent: (draftContent) => {
    const active = get().getActiveNote();
    const dirty = active ? get().draftTitle !== (active.title || '') || draftContent !== (active.content || '') : false;
    set({ draftContent, saveStatus: dirty ? 'unsaved' : 'saved' });
  },

  createNote: async () => {
    const payload = { title: 'Untitled Note', content: '', images: [] };
    if (api.isBackendOnline()) {
      try {
        const created = await api.createNote(payload);
        if (created) {
          set((s) => ({ notes: [created, ...s.notes], activeNoteId: created.id, draftTitle: created.title, draftContent: created.content }));
          useGraphStore.getState().loadGraph();
          return created.id;
        }
      } catch (err) {
        console.error('Failed to create note on API:', err);
        toast.error(apiDetail(err, 'Failed to create note'));
      }
    }
    const id = `note_${Date.now()}`;
    const now = new Date().toISOString();
    set((s) => ({
      notes: [{ id, ...payload, createdAt: now, updatedAt: now, processed: false }, ...s.notes],
      activeNoteId: id,
      draftTitle: payload.title,
      draftContent: '',
    }));
    return id;
  },

  saveNote: async ({ onlyIfDirty = false } = {}) => {
    const { activeNoteId, draftTitle, draftContent, notes } = get();
    const cur = activeNoteId && notes.find((n) => n.id === activeNoteId);
    if (!cur) return false;
    const nextTitle = draftTitle || 'Untitled Note';
    if (onlyIfDirty && nextTitle === (cur.title || '') && draftContent === (cur.content || '')) {
      set({ saveStatus: 'saved' });
      return false;
    }
    const updated = { ...cur, title: nextTitle, content: draftContent };
    set((s) => ({ saveStatus: 'saving', notes: s.notes.map((n) => (n.id === activeNoteId ? updated : n)) }));

    if (api.isBackendOnline() && !isLocalNote(activeNoteId)) {
      try {
        const saved = await api.updateNote(activeNoteId, { title: updated.title, content: updated.content, images: updated.images || [] });
        if (saved) {
          set((s) => ({
            saveStatus: 'saved',
            notes: s.notes.map((n) => (n.id === activeNoteId ? { ...n, ...saved, subNodeCount: saved.subNodeCount ?? n.subNodeCount } : n)),
          }));
        } else {
          set({ saveStatus: 'saved' });
        }
        useGraphStore.getState().loadGraph();
        return true;
      } catch (err) {
        console.error('Failed to save note on API:', err);
        set({ saveStatus: 'error' });
        toast.error(apiDetail(err, 'Failed to save note'));
        return false;
      }
    }
    set({ saveStatus: 'saved' });
    return true;
  },

  deleteNote: async (noteId) => {
    const nextActiveId = get().activeNoteId === noteId ? null : get().activeNoteId;
    set((s) => ({ notes: s.notes.filter((n) => n.id !== noteId), activeNoteId: nextActiveId }));
    if (api.isBackendOnline() && !isLocalNote(noteId)) {
      try {
        await api.deleteNote(noteId);
        useGraphStore.getState().loadGraph();
      } catch (err) {
        console.error('Failed to delete note on API:', err);
        toast.error(apiDetail(err, 'Failed to delete note'));
      }
    }
    const remaining = get().notes;
    if (nextActiveId) get().setActiveNote(nextActiveId);
    else if (remaining.length) get().setActiveNote(remaining[0].id);
    else set({ activeNoteId: null, draftTitle: '', draftContent: '' });
  },

  addImageToNote: (noteId, imageUrl) =>
    set((s) => ({ notes: s.notes.map((n) => (n.id === noteId ? { ...n, images: [...(n.images || []), imageUrl] } : n)) })),

  appendTrustedSectionsToNote: async ({ noteId, topicTitle, sections, sources }) => {
    const state = get();
    const clean = (topicTitle || '').trim();
    let target =
      (noteId && state.notes.find((n) => n.id === noteId)) ||
      (clean && state.notes.find((n) => (n.title || '').toLowerCase() === clean.toLowerCase())) ||
      state.getActiveNote();
    if (!target) {
      const createdId = await get().createNote();
      target = get().notes.find((n) => n.id === createdId);
    }
    if (!target) return null;

    const currentHtml = target.id === get().activeNoteId ? get().draftContent || target.content || '' : target.content || '';
    const mergedHtml = buildSectionsHtml(currentHtml, sections, sources);
    const shouldRename = clean && !/^untitled note/i.test(clean) && (!target.title || /^untitled note/i.test(target.title));
    const finalTitle = shouldRename ? clean : target.id === get().activeNoteId && get().draftTitle ? get().draftTitle : target.title;

    set((s) => ({
      notes: s.notes.map((n) => (n.id === target.id ? { ...n, title: finalTitle, content: mergedHtml } : n)),
      activeNoteId: target.id,
      draftTitle: finalTitle,
      draftContent: mergedHtml,
      contentVersion: s.contentVersion + 1,
    }));

    if (api.isBackendOnline() && !isLocalNote(target.id)) {
      try {
        const saved = await api.updateNote(target.id, { title: finalTitle, content: mergedHtml, images: target.images || [] });
        if (saved) {
          set((s) => ({
            notes: s.notes.map((n) => (n.id === target.id ? { ...n, ...saved, subNodeCount: n.subNodeCount } : n)),
          }));
        }
        useGraphStore.getState().loadGraph();
      } catch (err) {
        console.error('Failed to persist trusted sections to note:', err);
        toast.error(apiDetail(err, 'Failed to save generated sections'));
      }
    }
    return target.id;
  },
}));

export default useNoteStore;
