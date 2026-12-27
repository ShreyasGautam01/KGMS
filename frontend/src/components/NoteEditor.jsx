import { useEffect, useCallback, useState, useRef, useMemo } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import useNoteStore from '../stores/noteStore';
import useStagingStore from '../stores/stagingStore';
import useGraphStore from '../stores/graphStore';
import ImageUpload from './ImageUpload';
import {
  Save,
  Sparkles,
  FileText,
  Calendar,
  Image as ImageIcon,
  Network,
  Loader,
  Globe,
  Bold,
  Italic,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Code,
  Undo2,
  Redo2,
  FilePlus2,
  Inbox,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { consolidateNote, isBackendOnline, uploadImage } from '../lib/api';

export default function NoteEditor({ onSwitchTab, fullPage = false }) {
  const {
    activeNoteId,
    getActiveNote,
    draftTitle,
    draftContent,
    contentVersion,
    updateDraftTitle,
    updateDraftContent,
    saveNote,
    saveStatus,
    addImageToNote,
    appendTrustedSectionsToNote,
  } = useNoteStore();

  const openTrustedModal = useGraphStore((s) => s.openTrustedModal);
  const getAllElements = useGraphStore((s) => s.getAllElements);
  const focusNodeInGraph = useGraphStore((s) => s.focusNodeInGraph);
  const graphTopics = useGraphStore((s) => s.topics);
  const graphMicroBlocks = useGraphStore((s) => s.microBlocks);
  const backendElements = useGraphStore((s) => s.backendElements);
  const [showAllPills, setShowAllPills] = useState(false);

  const [isConsolidating, setIsConsolidating] = useState(false);
  const [showImageUpload, setShowImageUpload] = useState(false);
  const [images, setImages] = useState([]);
  const [consolidationBanner, setConsolidationBanner] = useState(null);
  const [sectionsIncluded, setSectionsIncluded] = useState(false);
  const titleInputRef = useRef(null);
  const isHydratingEditorRef = useRef(false);

  const activeNote = getActiveNote();

  const noteConcepts = useMemo(() => {
    const titleKey = (draftTitle || activeNote?.title || '').trim().toLowerCase();
    if (!titleKey) return [];
    const { nodes } = getAllElements();
    return (nodes || []).filter(
      (n) =>
        n.data?.type !== 'Topic' &&
        (n.data?.parent || '').trim().toLowerCase() === titleKey
    );
  }, [draftTitle, activeNote?.title, getAllElements, graphTopics, graphMicroBlocks, backendElements]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Placeholder.configure({
        placeholder: 'Start writing your notes here... Use markdown-like formatting.',
      }),
    ],
    content: draftContent || '',
    onUpdate: ({ editor }) => {
      if (isHydratingEditorRef.current) return;
      updateDraftContent(editor.getHTML());
    },
  });

  // Update editor content when active note changes OR trusted sections are appended externally
  useEffect(() => {
    if (editor && activeNote) {
      const targetContent = contentVersion > 0 ? draftContent : (activeNote.content || '');
      if (editor.getHTML() !== targetContent) {
        isHydratingEditorRef.current = true;
        try {
          editor.commands.setContent(targetContent || '');
        } finally {
          isHydratingEditorRef.current = false;
        }
      }
      setImages(activeNote.images || []);
    }
  }, [activeNoteId, contentVersion, editor]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setConsolidationBanner(null);
    setSectionsIncluded(false);
    if (activeNote && /^untitled note/i.test(activeNote.title || '') && !(activeNote.content || '').trim()) {
      setTimeout(() => {
        titleInputRef.current?.focus();
        titleInputRef.current?.select();
      }, 40);
    }
  }, [activeNoteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = useCallback(async () => {
    const saved = await saveNote();
    if (saved !== false) {
      toast.success('Note saved', {
        style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        iconTheme: { primary: '#22c55e', secondary: '#18181b' },
        duration: 1500,
      });
    }
  }, [saveNote]);

  // Debounced auto-save only when draft differs from stored note
  useEffect(() => {
    if (!activeNoteId || saveStatus !== 'unsaved') return;
    const t = setTimeout(() => {
      saveNote({ onlyIfDirty: true });
    }, 1500);
    return () => clearTimeout(t);
  }, [activeNoteId, draftTitle, draftContent, saveStatus, saveNote]);

  // Keyboard shortcuts (Ctrl+S, Escape)
  useEffect(() => {
    const handleKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') {
        e.preventDefault();
        handleSave();
      }
      if (e.key === 'Escape') {
        const g = useGraphStore.getState();
        if (g.commandModalOpen || g.trustedModalOpen) return;
        useNoteStore.setState({ activeNoteId: null });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSave]);

  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);

  const handleConsolidate = useCallback(async () => {
    if (!activeNoteId) return;
    setIsConsolidating(true);
    setConsolidationBanner(null);
    setSectionsIncluded(false);

    if (isBackendOnline() && !activeNoteId.startsWith('note_')) {
      try {
        await saveNote();
        const res = await consolidateNote(activeNoteId);
        setConsolidationBanner(res);
        if (res?.added_to_staging > 0) {
          toast.success(res.message || 'Consolidation complete! Check the Staging Inbox.', {
            style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
            iconTheme: { primary: '#8b5cf6', secondary: '#18181b' },
            duration: 4500,
          });
          await loadStagingItems();
        } else {
          toast(res?.message || 'No new suggestions produced.', {
            icon: '💡',
            style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
            duration: 5000,
          });
        }
      } catch (err) {
        console.error("Failed to consolidate note:", err);
        toast.error(err.response?.data?.detail || "Consolidation failed. Make sure API keys are filled.", {
          style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        });
      }
    } else {
      // Mock fallback
      await new Promise((resolve) => setTimeout(resolve, 1200));
      toast.success('Consolidation complete! (Mock fallback)', {
        style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        iconTheme: { primary: '#8b5cf6', secondary: '#18181b' },
        duration: 3000,
      });
    }

    setIsConsolidating(false);
  }, [activeNoteId, loadStagingItems, saveNote]);

  const handleImageAdd = useCallback(async (files) => {
    if (!activeNoteId) return;

    for (const file of files) {
      if (isBackendOnline() && !activeNoteId.startsWith('note_')) {
        try {
          const res = await uploadImage(activeNoteId, file);
          if (res && res.imageUrl) {
            setImages((prev) => [...prev, res.imageUrl]);
            addImageToNote(activeNoteId, res.imageUrl);
            saveNote();
            toast.success("Image uploaded successfully");
          }
        } catch (err) {
          console.error("Failed to upload image:", err);
          toast.error(err.response?.data?.detail || "Image upload failed");
        }
      } else {
        const localUrl = URL.createObjectURL(file);
        setImages((prev) => [...prev, localUrl]);
        addImageToNote(activeNoteId, localUrl);
      }
    }
  }, [activeNoteId, addImageToNote, saveNote]);

  const handleInsertBannerSections = useCallback(async () => {
    if (!consolidationBanner?.generated_sections?.length) return;
    await appendTrustedSectionsToNote({
      noteId: activeNoteId,
      topicTitle: draftTitle || activeNote?.title || 'General',
      sections: consolidationBanner.generated_sections,
      sources: consolidationBanner.generated_sources || [],
    });
    setSectionsIncluded(true);
    toast.success('Included source-cited sections into your note');
  }, [consolidationBanner, appendTrustedSectionsToNote, activeNoteId, draftTitle, activeNote]);

  const handleImageRemove = useCallback((index) => {
    setImages((prev) => {
      const updated = prev.filter((_, i) => i !== index);
      // Update the note's images in the store and persist
      if (activeNoteId) {
        const note = getActiveNote();
        if (note) {
          useNoteStore.setState((state) => ({
            notes: state.notes.map(n =>
              n.id === activeNoteId ? { ...n, images: updated } : n
            )
          }));
          saveNote();
        }
      }
      return updated;
    });
  }, [activeNoteId, getActiveNote, saveNote]);

  // Fix #24: Revoke blob URLs on unmount only (not on every images change)
  useEffect(() => {
    return () => {
      images.forEach(url => {
        if (url && url.startsWith('blob:')) {
          URL.revokeObjectURL(url);
        }
      });
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!activeNote) {
    return (
      <div className="empty-state" style={{ height: '100%' }}>
        <FileText size={40} />
        <p>Select a note from the sidebar to start editing, or create a new one.</p>
      </div>
    );
  }

  const plainText = editor ? editor.getText() : '';
  const wordCount = plainText ? plainText.trim().split(/\s+/).filter(Boolean).length : 0;
  const charCount = plainText ? plainText.length : 0;

  return (
    <div className={`note-editor${fullPage ? ' note-editor-fullpage' : ''}`}>
      {/* Header */}
      <div className="note-editor-header">
        <input
          ref={titleInputRef}
          type="text"
          value={draftTitle}
          onChange={(e) => updateDraftTitle(e.target.value)}
          placeholder="Topic / Note title (e.g. Gradient Descent)..."
          onBlur={() => saveNote({ onlyIfDirty: true })}
        />
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 'var(--space-2)',
          marginTop: 'var(--space-2)',
          fontSize: 'var(--text-xs)',
          color: 'var(--text-tertiary)',
        }}>
          <Calendar size={12} />
          <span>{new Date(activeNote.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          {activeNote.processed && (
            <span className="type-badge feature" style={{ marginLeft: 4 }}>
              Processed
            </span>
          )}
        </div>
      </div>

      {/* Formatting Toolbar */}
      {editor && (
        <div className="editor-toolbar">
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('heading', { level: 1 }) ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
            title="Heading 1"
          >
            <Heading1 size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('heading', { level: 2 }) ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
            title="Heading 2"
          >
            <Heading2 size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('heading', { level: 3 }) ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
            title="Heading 3"
          >
            <Heading3 size={14} />
          </button>
          <span className="editor-tool-sep" />
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('bold') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleBold().run()}
            title="Bold"
          >
            <Bold size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('italic') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleItalic().run()}
            title="Italic"
          >
            <Italic size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('bulletList') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
            title="Bullet List"
          >
            <List size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('orderedList') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
            title="Numbered List"
          >
            <ListOrdered size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('blockquote') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
            title="Blockquote"
          >
            <Quote size={14} />
          </button>
          <button
            type="button"
            className={`editor-tool-btn ${editor.isActive('code') ? 'active' : ''}`}
            onClick={() => editor.chain().focus().toggleCode().run()}
            title="Inline Code"
          >
            <Code size={14} />
          </button>
          <span className="editor-tool-sep" />
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => editor.chain().focus().undo().run()}
            disabled={!editor.can().undo()}
            title="Undo"
          >
            <Undo2 size={14} />
          </button>
          <button
            type="button"
            className="editor-tool-btn"
            onClick={() => editor.chain().focus().redo().run()}
            disabled={!editor.can().redo()}
            title="Redo"
          >
            <Redo2 size={14} />
          </button>
        </div>
      )}

      {/* Linked Concepts Strip (reduces split-attention between Note & Graph) */}
      {noteConcepts.length > 0 && (
        <div className="kgms-concept-pills">
          <span
            style={{
              fontSize: 10,
              color: 'var(--text-tertiary)',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
              fontWeight: 600,
            }}
          >
            <Network size={11} style={{ color: '#a78bfa' }} />
            Concepts ({noteConcepts.length}):
          </span>
          {(showAllPills ? noteConcepts : noteConcepts.slice(0, 6)).map((c) => (
            <button
              key={c.data.id}
              type="button"
              className="kgms-concept-pill"
              onClick={() => focusNodeInGraph(c.data.id)}
              title={`Focus "${c.data.label || c.data.title}" on Graph Canvas`}
            >
              <span>{c.data.label || c.data.title}</span>
            </button>
          ))}
          {noteConcepts.length > 6 && (
            <button
              type="button"
              className="btn-ghost"
              style={{ fontSize: 10, color: '#a78bfa', padding: '1px 5px' }}
              onClick={() => setShowAllPills((v) => !v)}
            >
              {showAllPills ? 'Show less' : `+${noteConcepts.length - 6} more`}
            </button>
          )}
        </div>
      )}

      {/* Editor body */}
      <div className="note-editor-body">
        {wordCount < 10 && !consolidationBanner && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 'var(--space-2)',
              flexWrap: 'wrap',
              padding: '8px 10px',
              marginBottom: 'var(--space-3)',
              borderRadius: 'var(--radius-sm)',
              background: 'rgba(34, 197, 94, 0.06)',
              border: '1px solid rgba(34, 197, 94, 0.2)',
              fontSize: 11,
              color: 'var(--text-secondary)',
            }}
          >
            <span>Add study notes below, or start directly from reputable sources:</span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                openTrustedModal({
                  noteId: activeNoteId,
                  topicTitle: draftTitle || activeNote.title,
                  existingContent: draftContent,
                })
              }
              style={{
                fontSize: 11,
                padding: '3px 9px',
                borderColor: 'rgba(34, 197, 94, 0.35)',
                color: '#4ade80',
              }}
            >
              <Globe size={12} /> Research &amp; Generate
            </button>
          </div>
        )}

        <EditorContent editor={editor} />

        {consolidationBanner && (
          <div
            style={{
              marginTop: 'var(--space-4)',
              padding: '10px 12px',
              borderRadius: 'var(--radius-sm)',
              background:
                consolidationBanner.added_to_staging > 0
                  ? 'rgba(139, 92, 246, 0.08)'
                  : 'rgba(245, 158, 11, 0.08)',
              border:
                consolidationBanner.added_to_staging > 0
                  ? '1px solid rgba(139, 92, 246, 0.3)'
                  : '1px solid rgba(245, 158, 11, 0.3)',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.5 }}>
                {consolidationBanner.message}
              </span>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => setConsolidationBanner(null)}
                style={{ padding: 2 }}
                title="Dismiss"
              >
                <X size={13} />
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {consolidationBanner.added_to_staging > 0 && onSwitchTab && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onSwitchTab('staging')}
                  style={{ fontSize: 11 }}
                >
                  <Inbox size={12} /> Review in Staging Inbox
                </button>
              )}
              {consolidationBanner.generated_sections?.length > 0 && (
                <button
                  type="button"
                  className="btn btn-success btn-sm"
                  onClick={handleInsertBannerSections}
                  disabled={sectionsIncluded}
                  style={{ fontSize: 11 }}
                >
                  <FilePlus2 size={12} /> {sectionsIncluded ? 'Included in Note' : 'Include Sections in Note'}
                </button>
              )}
              {(consolidationBanner.added_to_staging === 0 || consolidationBanner.status === 'elaboration_suggested') && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    openTrustedModal({
                      noteId: activeNoteId,
                      topicTitle: draftTitle || activeNote.title,
                      headings: consolidationBanner.suggested_headings,
                      existingContent: draftContent,
                    })
                  }
                  style={{ fontSize: 11, borderColor: 'rgba(34, 197, 94, 0.35)', color: '#4ade80' }}
                >
                  <Globe size={12} /> Research &amp; Generate from Trusted Sources
                </button>
              )}
            </div>
          </div>
        )}

        {/* Image section */}
        {showImageUpload && (
          <ImageUpload
            images={images}
            onAdd={handleImageAdd}
            onRemove={handleImageRemove}
          />
        )}

        {images.length > 0 && !showImageUpload && (
          <div className="image-preview-grid" style={{ marginTop: 'var(--space-4)' }}>
            {images.map((url, i) => (
              <div key={i} className="image-preview-item">
                <img src={url} alt={`Note image ${i + 1}`} />
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="note-editor-footer">
        <div className="note-editor-footer-meta">
          <span>{wordCount} words</span>
          <span>{charCount} chars</span>
          <span
            data-testid="note-save-status"
            style={{
              fontSize: 10,
              padding: '1px 6px',
              borderRadius: 999,
              fontWeight: 600,
              color: saveStatus === 'error' ? '#f87171' : saveStatus === 'unsaved' ? '#f59e0b' : '#4ade80',
              background:
                saveStatus === 'error'
                  ? 'rgba(239, 68, 68, 0.12)'
                  : saveStatus === 'unsaved'
                  ? 'rgba(245, 158, 11, 0.12)'
                  : 'rgba(34, 197, 94, 0.12)',
            }}
          >
            {saveStatus === 'saving' ? 'Saving…' : saveStatus === 'unsaved' ? 'Unsaved' : saveStatus === 'error' ? 'Save failed' : 'Saved'}
          </span>
        </div>

        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap', marginLeft: 'auto', justifyContent: 'flex-end' }}>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setShowImageUpload(!showImageUpload)}
            title="Upload images"
          >
            <ImageIcon size={14} />
            {images.length > 0 && (
              <span style={{ fontSize: 10, fontFamily: 'var(--font-mono)' }}>({images.length})</span>
            )}
          </button>
          <button
            className="btn btn-secondary btn-sm"
            onClick={() =>
              openTrustedModal({
                noteId: activeNoteId,
                topicTitle: draftTitle || activeNote.title,
                existingContent: draftContent,
              })
            }
            title="Research & generate knowledge from trusted academic and reference sources"
            style={{ borderColor: 'rgba(34, 197, 94, 0.3)', color: '#4ade80' }}
          >
            <Globe size={14} /> Research
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleSave}>
            <Save size={14} /> Save
          </button>
          <button
            className="btn btn-primary btn-sm"
            onClick={handleConsolidate}
            disabled={isConsolidating || !activeNoteId}
            title="Extract atomic concepts/links from your note or auto-elaborate stubs"
          >
            {isConsolidating ? (
              <><Loader size={14} className="animate-spin" /> Consolidating...</>
            ) : (
              <><Sparkles size={14} /> Consolidate</>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
