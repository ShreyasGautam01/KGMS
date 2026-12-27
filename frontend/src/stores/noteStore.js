import { create } from 'zustand';
import { mockNotes } from '../lib/mockData';
import * as api from '../lib/api';
import { toPlainText, buildSectionsHtml } from '../lib/textUtils';
import useGraphStore from './graphStore';
import toast from 'react-hot-toast';

// Fix #14: Helper to identify locally-created notes (vs backend UUIDs)
const isLocalNote = (id) => id && id.startsWith('note_');

const useNoteStore = create((set, get) => ({
  // State
  notes: [],
  activeNoteId: null,
  draftTitle: '',
  draftContent: '',
  contentVersion: 0,
  searchQuery: '',
  sortBy: 'recent', // 'recent' | 'alpha'
  isLoading: false,
  saveStatus: 'saved', // 'saved' | 'unsaved' | 'saving' | 'error'

  // Computed
  getActiveNote: () => {
    const state = get();
    return state.notes.find((n) => n.id === state.activeNoteId) || null;
  },

  getFilteredNotes: () => {
    const state = get();
    let filtered = [...state.notes];

    // Search filter (strip HTML tags so formatting tags don't pollute matches)
    if (state.searchQuery.trim()) {
      const q = state.searchQuery.toLowerCase();
      filtered = filtered.filter(
        (n) =>
          (n.title || '').toLowerCase().includes(q) ||
          toPlainText(n.content || '').toLowerCase().includes(q)
      );
    }

    // Sort
    switch (state.sortBy) {
      case 'alpha':
        filtered.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case 'recent':
      default:
        filtered.sort(
          (a, b) => new Date(b.updatedAt || b.createdAt) - new Date(a.updatedAt || a.createdAt)
        );
        break;
    }

    return filtered;
  },

  // Actions
  loadNotes: async () => {
    set({ isLoading: true });
    if (api.isBackendOnline()) {
      try {
        const notes = await api.fetchNotes();
        if (notes) {
          set({ notes, isLoading: false });
          // Set active note if none selected and notes exist
          if (notes.length > 0 && !get().activeNoteId) {
            get().setActiveNote(notes[0].id);
          }
          return;
        }
      } catch (err) {
        console.error("Failed to load notes from API:", err);
        toast.error("Failed to load notes");
      }
    }
    // Fallback to mock
    set({ notes: mockNotes, isLoading: false });
    if (mockNotes.length > 0 && !get().activeNoteId) {
      get().setActiveNote(mockNotes[0].id);
    }
  },

  setActiveNote: (noteId) => {
    const note = get().notes.find((n) => n.id === noteId);
    set({
      activeNoteId: noteId,
      draftTitle: note?.title || '',
      draftContent: note?.content || '',
      saveStatus: 'saved',
    });
  },

  setSearchQuery: (query) => set({ searchQuery: query }),
  setSortBy: (sort) => set({ sortBy: sort }),

  updateDraftTitle: (title) => {
    const active = get().getActiveNote();
    const isChanged = active ? title !== (active.title || '') || get().draftContent !== (active.content || '') : false;
    set({ draftTitle: title, saveStatus: isChanged ? 'unsaved' : 'saved' });
  },
  updateDraftContent: (content) => {
    const active = get().getActiveNote();
    const isChanged = active ? get().draftTitle !== (active.title || '') || content !== (active.content || '') : false;
    set({ draftContent: content, saveStatus: isChanged ? 'unsaved' : 'saved' });
  },

  createNote: async () => {
    const tempId = `note_${Date.now()}`;
    const newNoteData = {
      title: 'Untitled Note',
      content: '',
      images: []
    };

    if (api.isBackendOnline()) {
      try {
        const serverNote = await api.createNote(newNoteData);
        if (serverNote) {
          set((state) => ({
            notes: [serverNote, ...state.notes],
            activeNoteId: serverNote.id,
            draftTitle: serverNote.title,
            draftContent: serverNote.content,
          }));
          useGraphStore.getState().loadGraph();
          return serverNote.id;
        }
      } catch (err) {
        console.error("Failed to create note on API:", err);
        toast.error(err.response?.data?.detail || "Failed to create note");
      }
    }

    // Local fallback
    const localNote = {
      id: tempId,
      ...newNoteData,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      processed: false,
    };
    set((state) => ({
      notes: [localNote, ...state.notes],
      activeNoteId: tempId,
      draftTitle: localNote.title,
      draftContent: '',
    }));
    return tempId;
  },

  saveNote: async ({ onlyIfDirty = false } = {}) => {
    const { activeNoteId, draftTitle, draftContent, notes } = get();
    if (!activeNoteId) return false;

    const currentNote = notes.find((n) => n.id === activeNoteId);
    if (!currentNote) return false;

    const nextTitle = draftTitle || 'Untitled Note';
    const isDirty = nextTitle !== (currentNote.title || '') || draftContent !== (currentNote.content || '');
    if (onlyIfDirty && !isDirty) {
      set({ saveStatus: 'saved' });
      return false;
    }

    const updatedNote = {
      ...currentNote,
      title: nextTitle,
      content: draftContent,
    };

    // Update local state first for instant responsiveness
    set((state) => ({
      saveStatus: 'saving',
      notes: state.notes.map((n) => (n.id === activeNoteId ? updatedNote : n)),
    }));

    // Fix #14: Use isLocalNote helper instead of prefix check
    if (api.isBackendOnline() && !isLocalNote(activeNoteId)) {
      try {
        const saved = await api.updateNote(activeNoteId, {
          title: updatedNote.title,
          content: updatedNote.content,
          images: updatedNote.images || [],
        });
        if (saved) {
          set((state) => ({
            saveStatus: 'saved',
            notes: state.notes.map((n) =>
              n.id === activeNoteId
                ? { ...n, ...saved, subNodeCount: saved.subNodeCount ?? n.subNodeCount }
                : n
            ),
          }));
        } else {
          set({ saveStatus: 'saved' });
        }
        useGraphStore.getState().loadGraph();
        return true;
      } catch (err) {
        console.error("Failed to save note on API:", err);
        set({ saveStatus: 'error' });
        toast.error(err.response?.data?.detail || "Failed to save note");
        return false;
      }
    }
    set({ saveStatus: 'saved' });
    return true;
  },

  deleteNote: async (noteId) => {
    const nextActiveId = get().activeNoteId === noteId ? null : get().activeNoteId;
    
    // Update local state first
    set((state) => ({
      notes: state.notes.filter((n) => n.id !== noteId),
      activeNoteId: nextActiveId,
    }));

    // Fix #14: Use isLocalNote helper instead of prefix check
    if (api.isBackendOnline() && !isLocalNote(noteId)) {
      try {
        await api.deleteNote(noteId);
        useGraphStore.getState().loadGraph();
      } catch (err) {
        console.error("Failed to delete note on API:", err);
        toast.error(err.response?.data?.detail || "Failed to delete note");
      }
    }
    
    // Load next active note if any
    const remaining = get().notes;
    if (nextActiveId) {
      get().setActiveNote(nextActiveId);
    } else if (remaining.length > 0) {
      get().setActiveNote(remaining[0].id);
    } else {
      set({ activeNoteId: null, draftTitle: '', draftContent: '' });
    }
  },

  addImageToNote: (noteId, imageUrl) => {
    // Just updates the local notes list.
    // In TipTap editor, images are saved inline in HTML or metadata.
    set((state) => ({
      notes: state.notes.map((n) =>
        n.id === noteId
          ? { ...n, images: [...(n.images || []), imageUrl] }
          : n
      ),
    }));
  },

  appendTrustedSectionsToNote: async ({ noteId, topicTitle, sections, sources }) => {
    const state = get();
    const cleanTopic = (topicTitle || '').trim();
    let target =
      (noteId && state.notes.find((n) => n.id === noteId)) ||
      (cleanTopic && state.notes.find((n) => (n.title || '').toLowerCase() === cleanTopic.toLowerCase())) ||
      state.getActiveNote();

    if (!target) {
      const createdId = await get().createNote();
      target = get().notes.find((n) => n.id === createdId);
    }
    if (!target) return null;

    const currentHtml = target.id === get().activeNoteId ? (get().draftContent || target.content || '') : (target.content || '');
    const mergedHtml = buildSectionsHtml(currentHtml, sections, sources);
    const shouldRename =
      cleanTopic &&
      !/^untitled note/i.test(cleanTopic) &&
      (!target.title || /^untitled note/i.test(target.title));
    const finalTitle = shouldRename ? cleanTopic : (target.id === get().activeNoteId && get().draftTitle ? get().draftTitle : target.title);

    set((s) => ({
      notes: s.notes.map((n) =>
        n.id === target.id ? { ...n, title: finalTitle, content: mergedHtml } : n
      ),
      activeNoteId: target.id,
      draftTitle: finalTitle,
      draftContent: mergedHtml,
      contentVersion: s.contentVersion + 1,
    }));

    if (api.isBackendOnline() && !isLocalNote(target.id)) {
      try {
        const saved = await api.updateNote(target.id, {
          title: finalTitle,
          content: mergedHtml,
          images: target.images || [],
        });
        if (saved) {
          set((s) => ({
            notes: s.notes.map((n) =>
              n.id === target.id ? { ...n, ...saved, subNodeCount: n.subNodeCount } : n
            ),
          }));
        }
        useGraphStore.getState().loadGraph();
      } catch (err) {
        console.error('Failed to persist trusted sections to note:', err);
        toast.error(err.response?.data?.detail || 'Failed to save generated sections');
      }
    }
    return target.id;
  },
}));

export default useNoteStore;
