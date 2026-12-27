import { useEffect, useCallback, useState, useRef, useMemo } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import toast from 'react-hot-toast';
import {
  Save, Sparkles, FileText, Calendar, Image as ImageIcon, Network, Loader, Globe,
  Bold, Italic, Heading1, Heading2, Heading3, List, ListOrdered, Quote, Code, Undo2, Redo2, FilePlus2, Inbox, X,
} from 'lucide-react';
import useNoteStore from '../stores/noteStore';
import useStagingStore from '../stores/stagingStore';
import useGraphStore from '../stores/graphStore';
import ImageUpload from './ImageUpload';
import { apiDetail, consolidateNote, isBackendOnline, uploadImage } from '../lib/api';
import { DARK_TOAST_STYLE } from './ui';

export default function NoteEditor({ onSwitchTab, fullPage = false }) {
  const { activeNoteId, getActiveNote, draftTitle, draftContent, contentVersion, updateDraftTitle, updateDraftContent, saveNote, saveStatus, addImageToNote, appendTrustedSectionsToNote } = useNoteStore();
  const { openTrustedModal, getAllElements, focusNodeInGraph, topics: graphTopics, microBlocks: graphMicroBlocks, backendElements } = useGraphStore();
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);

  const [showAllPills, setShowAllPills] = useState(false);
  const [isConsolidating, setIsConsolidating] = useState(false);
  const [showImageUpload, setShowImageUpload] = useState(false);
  const [images, setImages] = useState([]);
  const [consolidationBanner, setConsolidationBanner] = useState(null);
  const [sectionsIncluded, setSectionsIncluded] = useState(false);
  const titleInputRef = useRef(null);
  const isHydratingRef = useRef(false);

  const activeNote = getActiveNote();
  const noteConcepts = useMemo(() => {
    const key = (draftTitle || activeNote?.title || '').trim().toLowerCase();
    return key ? (getAllElements().nodes || []).filter((n) => n.data?.type !== 'Topic' && (n.data?.parent || '').trim().toLowerCase() === key) : [];
  }, [draftTitle, activeNote?.title, getAllElements, graphTopics, graphMicroBlocks, backendElements]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] } }),
      Placeholder.configure({ placeholder: 'Start writing your notes here... Use markdown-like formatting.' }),
    ],
    content: draftContent || '',
    onUpdate: ({ editor: ed }) => { if (!isHydratingRef.current) updateDraftContent(ed.getHTML()); },
  });

  useEffect(() => {
    if (!editor || !activeNote) return;
    const target = contentVersion > 0 ? draftContent : activeNote.content || '';
    if (editor.getHTML() !== target) {
      isHydratingRef.current = true;
      try { editor.commands.setContent(target || ''); } finally { isHydratingRef.current = false; }
    }
    setImages(activeNote.images || []);
  }, [activeNoteId, contentVersion, editor]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    setConsolidationBanner(null);
    setSectionsIncluded(false);
    if (activeNote && /^untitled note/i.test(activeNote.title || '') && !(activeNote.content || '').trim()) {
      setTimeout(() => { titleInputRef.current?.focus(); titleInputRef.current?.select(); }, 40);
    }
  }, [activeNoteId]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = useCallback(async () => {
    if ((await saveNote()) !== false) {
      toast.success('Note saved', { style: DARK_TOAST_STYLE, iconTheme: { primary: '#22c55e', secondary: '#18181b' }, duration: 1500 });
    }
  }, [saveNote]);

  useEffect(() => {
    if (!activeNoteId || saveStatus !== 'unsaved') return;
    const t = setTimeout(() => saveNote({ onlyIfDirty: true }), 1500);
    return () => clearTimeout(t);
  }, [activeNoteId, draftTitle, draftContent, saveStatus, saveNote]);

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 's') { e.preventDefault(); handleSave(); }
      if (e.key === 'Escape') {
        const g = useGraphStore.getState();
        if (!g.commandModalOpen && !g.trustedModalOpen) useNoteStore.setState({ activeNoteId: null });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [handleSave]);

  const handleConsolidate = useCallback(async () => {
    if (!activeNoteId) return;
    setIsConsolidating(true); setConsolidationBanner(null); setSectionsIncluded(false);
    if (isBackendOnline() && !activeNoteId.startsWith('note_')) {
      try {
        await saveNote();
        const res = await consolidateNote(activeNoteId);
        setConsolidationBanner(res);
        if (res?.added_to_staging > 0) {
          toast.success(res.message || 'Consolidation complete! Check the Staging Inbox.', { style: DARK_TOAST_STYLE, iconTheme: { primary: '#8b5cf6', secondary: '#18181b' }, duration: 4500 });
          await loadStagingItems();
        } else {
          toast(res?.message || 'No new suggestions produced.', { icon: '💡', style: DARK_TOAST_STYLE, duration: 5000 });
        }
      } catch (err) {
        console.error('Failed to consolidate note:', err);
        toast.error(apiDetail(err, 'Consolidation failed. Make sure API keys are filled.'), { style: DARK_TOAST_STYLE });
      }
    } else {
      await new Promise((r) => setTimeout(r, 1200));
      toast.success('Consolidation complete! (Mock fallback)', { style: DARK_TOAST_STYLE, iconTheme: { primary: '#8b5cf6', secondary: '#18181b' }, duration: 3000 });
    }
    setIsConsolidating(false);
  }, [activeNoteId, loadStagingItems, saveNote]);

  const handleImageAdd = useCallback(async (files) => {
    if (!activeNoteId) return;
    for (const file of files) {
      if (isBackendOnline() && !activeNoteId.startsWith('note_')) {
        try {
          const res = await uploadImage(activeNoteId, file);
          if (res?.imageUrl) {
            setImages((p) => [...p, res.imageUrl]);
            addImageToNote(activeNoteId, res.imageUrl);
            saveNote();
            toast.success('Image uploaded successfully');
          }
        } catch (err) { toast.error(apiDetail(err, 'Image upload failed')); }
      } else {
        const url = URL.createObjectURL(file);
        setImages((p) => [...p, url]);
        addImageToNote(activeNoteId, url);
      }
    }
  }, [activeNoteId, addImageToNote, saveNote]);

  const handleInsertBannerSections = useCallback(async () => {
    if (!consolidationBanner?.generated_sections?.length) return;
    await appendTrustedSectionsToNote({ noteId: activeNoteId, topicTitle: draftTitle || activeNote?.title || 'General', sections: consolidationBanner.generated_sections, sources: consolidationBanner.generated_sources || [] });
    setSectionsIncluded(true);
    toast.success('Included source-cited sections into your note');
  }, [consolidationBanner, appendTrustedSectionsToNote, activeNoteId, draftTitle, activeNote]);

  const handleImageRemove = useCallback((index) => {
    setImages((prev) => {
      const updated = prev.filter((_, i) => i !== index);
      if (activeNoteId && getActiveNote()) {
        useNoteStore.setState((s) => ({ notes: s.notes.map((n) => (n.id === activeNoteId ? { ...n, images: updated } : n)) }));
        saveNote();
      }
      return updated;
    });
  }, [activeNoteId, getActiveNote, saveNote]);

  useEffect(() => () => images.forEach((u) => u?.startsWith('blob:') && URL.revokeObjectURL(u)), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!activeNote) {
    return (
      <div className="empty-state" style={{ height: '100%' }}>
        <FileText size={40} /><p>Select a note from the sidebar to start editing, or create a new one.</p>
      </div>
    );
  }

  const plainText = editor ? editor.getText() : '';
  const wordCount = plainText ? plainText.trim().split(/\s+/).filter(Boolean).length : 0;
  const charCount = plainText ? plainText.length : 0;
  const openTrusted = (headings) => openTrustedModal({ noteId: activeNoteId, topicTitle: draftTitle || activeNote.title, headings, existingContent: draftContent });

  const TOOLS = editor ? [
    ['Heading 1', Heading1, () => editor.chain().focus().toggleHeading({ level: 1 }).run(), editor.isActive('heading', { level: 1 })],
    ['Heading 2', Heading2, () => editor.chain().focus().toggleHeading({ level: 2 }).run(), editor.isActive('heading', { level: 2 })],
    ['Heading 3', Heading3, () => editor.chain().focus().toggleHeading({ level: 3 }).run(), editor.isActive('heading', { level: 3 })],
    'sep',
    ['Bold', Bold, () => editor.chain().focus().toggleBold().run(), editor.isActive('bold')],
    ['Italic', Italic, () => editor.chain().focus().toggleItalic().run(), editor.isActive('italic')],
    ['Bullet List', List, () => editor.chain().focus().toggleBulletList().run(), editor.isActive('bulletList')],
    ['Numbered List', ListOrdered, () => editor.chain().focus().toggleOrderedList().run(), editor.isActive('orderedList')],
    ['Blockquote', Quote, () => editor.chain().focus().toggleBlockquote().run(), editor.isActive('blockquote')],
    ['Inline Code', Code, () => editor.chain().focus().toggleCode().run(), editor.isActive('code')],
    'sep',
    ['Undo', Undo2, () => editor.chain().focus().undo().run(), false, !editor.can().undo()],
    ['Redo', Redo2, () => editor.chain().focus().redo().run(), false, !editor.can().redo()],
  ] : [];

  const statusMeta = saveStatus === 'error'
    ? ['#f87171', 'rgba(239,68,68,0.12)', 'Save failed']
    : saveStatus === 'unsaved'
    ? ['#f59e0b', 'rgba(245,158,11,0.12)', 'Unsaved']
    : ['#4ade80', 'rgba(34,197,94,0.12)', saveStatus === 'saving' ? 'Saving…' : 'Saved'];

  return (
    <div className={`note-editor${fullPage ? ' note-editor-fullpage' : ''}`}>
      <div className="note-editor-header">
        <input ref={titleInputRef} type="text" value={draftTitle} onChange={(e) => updateDraftTitle(e.target.value)} placeholder="Topic / Note title (e.g. Gradient Descent)..." onBlur={() => saveNote({ onlyIfDirty: true })} />
        <div className="fx ai-c gap-8 txt-tert" style={{ marginTop: 'var(--space-2)', fontSize: 'var(--text-xs)' }}>
          <Calendar size={12} />
          <span>{new Date(activeNote.createdAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          {activeNote.processed && <span className="type-badge feature" style={{ marginLeft: 4 }}>Processed</span>}
        </div>
      </div>

      {editor && (
        <div className="editor-toolbar">
          {TOOLS.map((t, idx) => t === 'sep'
            ? <span key={`s${idx}`} className="editor-tool-sep" />
            : (() => {
                const [title, Icon, action, active, disabled] = t;
                return (
                  <button key={title} type="button" className={`editor-tool-btn ${active ? 'active' : ''}`} onClick={action} disabled={disabled} title={title}>
                    <Icon size={14} />
                  </button>
                );
              })()
          )}
        </div>
      )}

      {noteConcepts.length > 0 && (
        <div className="kgms-concept-pills">
          <span className="fx ai-c gap-4 txt-tert" style={{ fontSize: 10, fontWeight: 600 }}>
            <Network size={11} style={{ color: '#a78bfa' }} /> Concepts ({noteConcepts.length}):
          </span>
          {(showAllPills ? noteConcepts : noteConcepts.slice(0, 6)).map((c) => (
            <button key={c.data.id} type="button" className="kgms-concept-pill" onClick={() => focusNodeInGraph(c.data.id)} title={`Focus "${c.data.label || c.data.title}" on Graph Canvas`}>
              <span>{c.data.label || c.data.title}</span>
            </button>
          ))}
          {noteConcepts.length > 6 && (
            <button type="button" className="btn-ghost" style={{ fontSize: 10, color: '#a78bfa', padding: '1px 5px' }} onClick={() => setShowAllPills((v) => !v)}>
              {showAllPills ? 'Show less' : `+${noteConcepts.length - 6} more`}
            </button>
          )}
        </div>
      )}

      <div className="note-editor-body">
        {wordCount < 10 && !consolidationBanner && (
          <div className="fx jc-sb ai-c fx-wrap gap-8" style={{ padding: '8px 10px', marginBottom: 'var(--space-3)', borderRadius: 'var(--radius-sm)', background: 'rgba(34,197,94,0.06)', border: '1px solid rgba(34,197,94,0.2)', fontSize: 11, color: 'var(--text-secondary)' }}>
            <span>Add study notes below, or start directly from reputable sources:</span>
            <button type="button" className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrusted()} style={{ fontSize: 11, padding: '3px 9px' }}>
              <Globe size={12} /> Research &amp; Generate
            </button>
          </div>
        )}

        <EditorContent editor={editor} />

        {consolidationBanner && (
          <div className="fx-col gap-8" style={{
            marginTop: 'var(--space-4)', padding: '10px 12px', borderRadius: 'var(--radius-sm)',
            background: consolidationBanner.added_to_staging > 0 ? 'rgba(139,92,246,0.08)' : 'rgba(245,158,11,0.08)',
            border: `1px solid ${consolidationBanner.added_to_staging > 0 ? 'rgba(139,92,246,0.3)' : 'rgba(245,158,11,0.3)'}`,
          }}>
            <div className="fx jc-sb gap-8" style={{ alignItems: 'flex-start' }}>
              <span style={{ fontSize: 12, color: 'var(--text-primary)', lineHeight: 1.5 }}>{consolidationBanner.message}</span>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConsolidationBanner(null)} style={{ padding: 2 }} title="Dismiss"><X size={13} /></button>
            </div>
            <div className="fx fx-wrap gap-6">
              {consolidationBanner.added_to_staging > 0 && onSwitchTab && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => onSwitchTab('staging')} style={{ fontSize: 11 }}><Inbox size={12} /> Review in Staging Inbox</button>
              )}
              {consolidationBanner.generated_sections?.length > 0 && (
                <button type="button" className="btn btn-success btn-sm" onClick={handleInsertBannerSections} disabled={sectionsIncluded} style={{ fontSize: 11 }}>
                  <FilePlus2 size={12} /> {sectionsIncluded ? 'Included in Note' : 'Include Sections in Note'}
                </button>
              )}
              {(consolidationBanner.added_to_staging === 0 || consolidationBanner.status === 'elaboration_suggested') && (
                <button type="button" className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrusted(consolidationBanner.suggested_headings)} style={{ fontSize: 11 }}>
                  <Globe size={12} /> Research &amp; Generate from Trusted Sources
                </button>
              )}
            </div>
          </div>
        )}

        {showImageUpload && <ImageUpload images={images} onAdd={handleImageAdd} onRemove={handleImageRemove} />}
        {images.length > 0 && !showImageUpload && (
          <div className="image-preview-grid" style={{ marginTop: 'var(--space-4)' }}>
            {images.map((url, i) => <div key={i} className="image-preview-item"><img src={url} alt={`Note image ${i + 1}`} /></div>)}
          </div>
        )}
      </div>

      <div className="note-editor-footer">
        <div className="note-editor-footer-meta">
          <span>{wordCount} words</span><span>{charCount} chars</span>
          <span data-testid="note-save-status" style={{ fontSize: 10, padding: '1px 6px', borderRadius: 999, fontWeight: 600, color: statusMeta[0], background: statusMeta[1] }}>
            {statusMeta[2]}
          </span>
        </div>
        <div className="fx ai-c fx-wrap gap-8" style={{ marginLeft: 'auto', justifyContent: 'flex-end' }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setShowImageUpload((v) => !v)} title="Upload images">
            <ImageIcon size={14} />{images.length > 0 && <span className="txt-10" style={{ fontFamily: 'var(--font-mono)' }}>({images.length})</span>}
          </button>
          <button className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrusted()} title="Research & generate knowledge from trusted academic and reference sources">
            <Globe size={14} /> Research
          </button>
          <button className="btn btn-secondary btn-sm" onClick={handleSave}><Save size={14} /> Save</button>
          <button className="btn btn-primary btn-sm" onClick={handleConsolidate} disabled={isConsolidating || !activeNoteId} title="Extract atomic concepts/links from your note or auto-elaborate stubs">
            {isConsolidating ? <><Loader size={14} className="animate-spin" /> Consolidating...</> : <><Sparkles size={14} /> Consolidate</>}
          </button>
        </div>
      </div>
    </div>
  );
}
