import { Search, Plus, Network, FileText, Clock, Trash2, Download, PanelLeftClose } from 'lucide-react';
import useNoteStore from '../stores/noteStore';
import useGraphStore from '../stores/graphStore';
import { exportKnowledgeBase, isBackendOnline } from '../lib/api';
import toast from 'react-hot-toast';

/**
 * Convert an ISO date string to a human-readable relative time string.
 * Handles seconds, minutes, hours, days, weeks, months, and years.
 */
function getRelativeTime(dateString) {
  if (!dateString) return '';
  const now = new Date();
  const normalizedDate = dateString.endsWith('Z') ? dateString : `${dateString}Z`;
  const date = new Date(normalizedDate);
  const diffMs = now - date;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr / 24);
  const diffWeek = Math.floor(diffDay / 7);
  const diffMonth = Math.floor(diffDay / 30);
  const diffYear = Math.floor(diffDay / 365);

  if (diffSec < 60) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffHr < 24) return `${diffHr}h ago`;
  if (diffDay < 7) return `${diffDay}d ago`;
  if (diffWeek < 5) return `${diffWeek}w ago`;
  if (diffMonth < 12) return `${diffMonth}mo ago`;
  return `${diffYear}y ago`;
}

export default function Sidebar({
  onCollapse,
  onOpenNote,
  onNewNote,
  backendOnline = false,
  apiConfig = {},
}) {
  const notes = useNoteStore((s) => s.notes);
  const activeNoteId = useNoteStore((s) => s.activeNoteId);
  const searchQuery = useNoteStore((s) => s.searchQuery);
  const sortBy = useNoteStore((s) => s.sortBy);
  const setActiveNote = useNoteStore((s) => s.setActiveNote);
  const setSearchQuery = useNoteStore((s) => s.setSearchQuery);
  const setSortBy = useNoteStore((s) => s.setSortBy);
  const createNote = useNoteStore((s) => s.createNote);
  const getFilteredNotes = useNoteStore((s) => s.getFilteredNotes);
  const deleteNote = useNoteStore((s) => s.deleteNote);

  const filteredNotes = getFilteredNotes();

  const handleExport = async (format) => {
    try {
      let blob;
      if (isBackendOnline()) {
        blob = await exportKnowledgeBase(format);
      } else {
        const { nodes, edges } = useGraphStore.getState().getAllElements();
        const payload =
          format === 'markdown'
            ? `# KGMS Knowledge Graph Study Guide\n\n` +
              nodes
                .filter((n) => n.data.type !== 'Topic' && n.data.type !== 'topic')
                .map((n) => `- **[${n.data.type}] ${n.data.label}**: ${n.data.content || ''}`)
                .join('\n')
            : JSON.stringify({ notes, nodes, edges }, null, 2);
        blob = new Blob([payload], {
          type: format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json',
        });
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = format === 'markdown' ? 'kgms-study-guide.md' : 'kgms-knowledge-graph.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${format === 'markdown' ? 'Study Guide (.md)' : 'Graph (.json)'}`);
    } catch (err) {
      console.error('Export failed:', err);
      toast.error('Export failed');
    }
  };

  return (
    <aside className="panel sidebar">
      {/* Header — Brand */}
      <div className="panel-header" style={{ padding: 'var(--space-3) var(--space-3)' }}>
        <div className="brand">
          <div className="brand-icon">
            <Network size={14} color="#fff" />
          </div>
          <span className="brand-name">KGMS</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={async () => {
              await createNote();
              onNewNote?.();
            }}
            title="Create New Note"
            style={{ padding: '4px 8px', fontSize: 11 }}
          >
            <Plus size={13} /> New
          </button>
          <select
            className="sort-select"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort notes"
          >
            <option value="recent">Recent</option>
            <option value="alpha">A–Z</option>
          </select>
          {onCollapse && (
            <button
              type="button"
              className="btn btn-ghost btn-sm desktop-panel-toggle"
              onClick={onCollapse}
              title="Close Notes Sidebar (Ctrl+[)"
              aria-label="Close Notes Sidebar"
              style={{ padding: '4px' }}
            >
              <PanelLeftClose size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Search bar */}
      <div className="sidebar-search">
        <div className="search-wrapper">
          <Search className="search-icon" size={16} />
          <input
            type="text"
            placeholder="Search notes…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
        </div>
      </div>

      {/* Note list */}
      <div className="panel-content">
        {filteredNotes.length === 0 ? (
          <div className="empty-state">
            <FileText size={40} />
            <p>No notes found. Create one to get started!</p>
          </div>
        ) : (
          filteredNotes.map((note) => {
            const isActive = note.id === activeNoteId;
            // Fix #16: Use backend-provided subNodeCount instead of mock data
            const blockCount = note.subNodeCount || 0;

            return (
              <div
                key={note.id}
                className={`note-card${isActive ? ' active' : ''}`}
                onClick={() => {
                  setActiveNote(note.id);
                  onOpenNote?.(note);
                }}
              >
                <div className="note-card-title">{note.title}</div>
                <div className="note-card-meta">
                  <Clock size={11} />
                  {/* Fix #16: Use updatedAt with fallback to createdAt */}
                  <span>{getRelativeTime(note.updatedAt || note.createdAt)}</span>
                  {blockCount > 0 && (
                    <span className="note-card-badge">
                      <Network size={9} />
                      {blockCount}
                    </span>
                  )}
                </div>
                {/* Fix #22: Delete button with confirmation */}
                <button
                  className="note-card-delete"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (window.confirm(`Delete "${note.title}"?`)) {
                      deleteNote(note.id);
                    }
                  }}
                  title="Delete note"
                >
                  <Trash2 size={12} />
                </button>
              </div>
            );
          })
        )}
      </div>

      {/* Export & Connection Footer */}
      <div
        style={{
          padding: 'var(--space-2) var(--space-3)',
          borderTop: '1px solid var(--surface-glass-border)',
          display: 'flex',
          flexDirection: 'column',
          gap: 6,
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span
            style={{
              fontSize: 10,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
              color: 'var(--text-muted)',
              fontWeight: 600,
            }}
          >
            Export Knowledge
          </span>
          <span
            className="kgms-status-chip"
            title={`Gemini: ${apiConfig.gemini_configured ? 'OK' : 'Off'} | Groq: ${
              apiConfig.groq_configured ? 'OK' : 'Off'
            } | Cohere: ${apiConfig.cohere_configured ? 'OK' : 'Off'}`}
          >
            <span className={`usage-dot ${backendOnline ? 'healthy' : 'error'}`} />
            <span style={{ color: backendOnline ? '#4ade80' : '#f87171', fontSize: 10, fontWeight: 500 }}>
              {backendOnline ? 'Connected' : 'Mock Mode'}
            </span>
          </span>
        </div>
        <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => handleExport('markdown')}
            title="Export Study Guide as Markdown (.md)"
            style={{ flex: 1, fontSize: 11 }}
          >
            <Download size={12} /> Study .md
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => handleExport('json')}
            title="Export full Knowledge Graph as JSON (.json)"
            style={{ flex: 1, fontSize: 11 }}
          >
            <Download size={12} /> Graph .json
          </button>
        </div>
      </div>
    </aside>
  );
}
