import { Search, Plus, Network, FileText, Clock, Trash2, Download, PanelLeftClose } from 'lucide-react';
import toast from 'react-hot-toast';
import useNoteStore from '../stores/noteStore';
import useGraphStore from '../stores/graphStore';
import { exportKnowledgeBase, isBackendOnline } from '../lib/api';

function getRelativeTime(dateString) {
  if (!dateString) return '';
  const diffSec = Math.floor((Date.now() - new Date(dateString.endsWith('Z') ? dateString : `${dateString}Z`)) / 1000);
  if (diffSec < 60) return 'just now';
  for (const [div, unit] of [[60, 'm'], [3600, 'h'], [86400, 'd'], [604800, 'w'], [2592000, 'mo']]) {
    const val = Math.floor(diffSec / div);
    if (unit === 'm' && val < 60) return `${val}m ago`;
    if (unit === 'h' && val < 24) return `${val}h ago`;
    if (unit === 'd' && val < 7) return `${val}d ago`;
    if (unit === 'w' && val < 5) return `${val}w ago`;
    if (unit === 'mo' && val < 12) return `${val}mo ago`;
  }
  return `${Math.floor(diffSec / 31536000)}y ago`;
}

export default function Sidebar({ onCollapse, onOpenNote, onNewNote, backendOnline = false, apiConfig = {} }) {
  const { notes, activeNoteId, searchQuery, sortBy, setActiveNote, setSearchQuery, setSortBy, createNote, getFilteredNotes, deleteNote } = useNoteStore();
  const filteredNotes = getFilteredNotes();

  const handleExport = async (format) => {
    try {
      let blob;
      if (isBackendOnline()) {
        blob = await exportKnowledgeBase(format);
      } else {
        const { nodes, edges } = useGraphStore.getState().getAllElements();
        const payload = format === 'markdown'
          ? '# KGMS Knowledge Graph Study Guide\n\n' + nodes.filter((n) => n.data.type !== 'Topic' && n.data.type !== 'topic').map((n) => `- **[${n.data.type}] ${n.data.label}**: ${n.data.content || ''}`).join('\n')
          : JSON.stringify({ notes, nodes, edges }, null, 2);
        blob = new Blob([payload], { type: format === 'markdown' ? 'text/markdown;charset=utf-8' : 'application/json' });
      }
      const url = URL.createObjectURL(blob);
      const a = Object.assign(document.createElement('a'), { href: url, download: format === 'markdown' ? 'kgms-study-guide.md' : 'kgms-knowledge-graph.json' });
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
      <div className="panel-header" style={{ padding: 'var(--space-3)' }}>
        <div className="brand">
          <div className="brand-icon"><Network size={14} color="#fff" /></div>
          <span className="brand-name">KGMS</span>
        </div>
        <div className="fx ai-c gap-6">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={async () => { await createNote(); onNewNote?.(); }}
            title="Create New Note"
            style={{ padding: '4px 8px', fontSize: 11 }}
          >
            <Plus size={13} /> New
          </button>
          <select className="sort-select" value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort notes">
            <option value="recent">Recent</option>
            <option value="alpha">A–Z</option>
          </select>
          {onCollapse && (
            <button type="button" className="btn btn-ghost btn-sm desktop-panel-toggle" onClick={onCollapse} title="Close Notes Sidebar (Ctrl+[)" aria-label="Close Notes Sidebar" style={{ padding: 4 }}>
              <PanelLeftClose size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="sidebar-search">
        <div className="search-wrapper">
          <Search className="search-icon" size={16} />
          <input type="text" placeholder="Search notes…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
        </div>
      </div>

      <div className="panel-content">
        {filteredNotes.length === 0 ? (
          <div className="empty-state"><FileText size={40} /><p>No notes found. Create one to get started!</p></div>
        ) : filteredNotes.map((note) => (
          <div
            key={note.id}
            className={`note-card${note.id === activeNoteId ? ' active' : ''}`}
            onClick={() => { setActiveNote(note.id); onOpenNote?.(note); }}
          >
            <div className="note-card-title">{note.title}</div>
            <div className="note-card-meta">
              <Clock size={11} />
              <span>{getRelativeTime(note.updatedAt || note.createdAt)}</span>
              {note.subNodeCount > 0 && <span className="note-card-badge"><Network size={9} />{note.subNodeCount}</span>}
            </div>
            <button
              className="note-card-delete"
              onClick={(e) => { e.stopPropagation(); if (window.confirm(`Delete "${note.title}"?`)) deleteNote(note.id); }}
              title="Delete note"
            >
              <Trash2 size={12} />
            </button>
          </div>
        ))}
      </div>

      <div style={{ padding: 'var(--space-2) var(--space-3)', borderTop: '1px solid var(--surface-glass-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
        <div className="fx jc-sb ai-c">
          <span style={{ fontSize: 10, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', fontWeight: 600 }}>Export Knowledge</span>
          <span className="kgms-status-chip" title={`Gemini: ${apiConfig.gemini_configured ? 'OK' : 'Off'} | Groq: ${apiConfig.groq_configured ? 'OK' : 'Off'} | Cohere: ${apiConfig.cohere_configured ? 'OK' : 'Off'}`}>
            <span className={`usage-dot ${backendOnline ? 'healthy' : 'error'}`} />
            <span style={{ color: backendOnline ? '#4ade80' : '#f87171', fontSize: 10, fontWeight: 500 }}>
              {backendOnline ? 'Connected' : 'Mock Mode'}
            </span>
          </span>
        </div>
        <div className="fx gap-8">
          <button className="btn btn-ghost btn-sm f1" onClick={() => handleExport('markdown')} title="Export Study Guide as Markdown (.md)" style={{ fontSize: 11 }}><Download size={12} /> Study .md</button>
          <button className="btn btn-ghost btn-sm f1" onClick={() => handleExport('json')} title="Export full Knowledge Graph as JSON (.json)" style={{ fontSize: 11 }}><Download size={12} /> Graph .json</button>
        </div>
      </div>
    </aside>
  );
}
