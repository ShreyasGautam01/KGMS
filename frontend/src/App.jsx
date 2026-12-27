import { useState, useEffect, useCallback, useRef } from 'react';
import { FileText, Inbox, Search, Sparkles, Network, ListTree, Menu, X, Globe, Brain, PanelLeft, PanelRight, Maximize2, Minimize2, HelpCircle, Command, SlidersHorizontal } from 'lucide-react';
import { Toaster } from 'react-hot-toast';
import Sidebar from './components/Sidebar';
import GraphCanvas from './components/GraphCanvas';
import RelationshipView from './components/RelationshipView';
import NoteEditor from './components/NoteEditor';
import StagingInbox from './components/StagingInbox';
import QueryPanel from './components/QueryPanel';
import OptimizationPanel from './components/OptimizationPanel';
import CommandConnectBar from './components/CommandConnectBar';
import TrustedKnowledgeModal from './components/TrustedKnowledgeModal';
import ConceptInspector from './components/ConceptInspector';
import ActiveRecallView from './components/ActiveRecallView';
import { Modal } from './components/ui';
import useStagingStore from './stores/stagingStore';
import useNoteStore from './stores/noteStore';
import useGraphStore from './stores/graphStore';
import api, { checkBackendHealth } from './lib/api';

const DRAWER_TABS = [
  { id: 'editor', label: 'Note', icon: FileText },
  { id: 'staging', label: 'Staging', icon: Inbox },
  { id: 'query', label: 'Query', icon: Search },
  { id: 'optimize', label: 'Optimize', icon: Sparkles },
];

const SHORTCUTS = [
  { label: 'Universal Omnibar (Jump / Connect / Add)', keys: 'Ctrl + K' },
  { label: 'Toggle Left Notes Sidebar', keys: 'Ctrl + [' },
  { label: 'Toggle Slide-Over Drawer / Note Split', keys: 'Ctrl + ]' },
  { label: 'Toggle Zen Canvas Mode (Full Bleed)', keys: 'Ctrl + \\' },
  { label: 'Spatial Actions (Node / Topic / Edge)', keys: 'Right Click' },
  { label: 'Connect Two Cards Directly', keys: 'Drag Handles' },
  { label: 'Keyboard Shortcuts Reference', keys: '?' },
  { label: 'Dismiss Drawer / Popover / Link', keys: 'Esc' },
];

const readStored = (k, fallback, num = false) => {
  try {
    const raw = window.localStorage.getItem(k);
    if (raw === null) return fallback;
    if (!num) return raw === 'true';
    const v = Number(raw);
    return Number.isFinite(v) && v >= 200 && v <= 380 ? v : fallback;
  } catch { return fallback; }
};

export default function App() {
  const [backendOnline, setBackendOnline] = useState(false);
  const [apiConfig, setApiConfig] = useState({});
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [leftOpen, setLeftOpen] = useState(() => readStored('kgms_left_open', true));
  const [leftWidth, setLeftWidth] = useState(() => readStored('kgms_left_w', 248, true));
  const [resizingLeft, setResizingLeft] = useState(false);
  const [rightDrawer, setRightDrawer] = useState(null);
  const prevDrawerRef = useRef(null);
  const preZenLeftRef = useRef(true);

  const pendingCount = useStagingStore((s) => s.getPendingCount());
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);
  const stagingLoading = useStagingStore((s) => s.isLoading);
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const notesLoading = useNoteStore((s) => s.isLoading);
  const { loadGraph, activeViewMode: viewMode, setActiveViewMode: setViewMode, selectedNode, setSelectedNode, openCommandModal, openTrustedModal, isLoading: graphLoading } = useGraphStore();
  const dueRecallCount = useGraphStore((s) => s.getDueCount());
  const isLoading = notesLoading || graphLoading || stagingLoading;
  const isZen = !leftOpen && rightDrawer === null;

  useEffect(() => {
    try {
      window.localStorage.setItem('kgms_left_open', String(leftOpen));
      window.localStorage.setItem('kgms_left_w', String(leftWidth));
    } catch { /* ignore */ }
  }, [leftOpen, leftWidth]);

  useEffect(() => {
    if (selectedNode) {
      setRightDrawer((curr) => {
        if (curr !== 'inspector') prevDrawerRef.current = curr;
        return 'inspector';
      });
    } else {
      setRightDrawer((curr) => (curr === 'inspector' ? prevDrawerRef.current || null : curr));
    }
  }, [selectedNode]);

  const toggleZenMode = useCallback(() => {
    if (!leftOpen && rightDrawer === null) {
      setLeftOpen(preZenLeftRef.current ?? true);
    } else {
      preZenLeftRef.current = leftOpen;
      setLeftOpen(false);
      setRightDrawer(null);
      setSelectedNode(null);
    }
  }, [leftOpen, rightDrawer, setSelectedNode]);

  const toggleDrawerTab = useCallback((tabId) => {
    if (rightDrawer === tabId) {
      setRightDrawer(null);
      prevDrawerRef.current = null;
    } else {
      if (tabId !== 'inspector' && selectedNode) setSelectedNode(null);
      prevDrawerRef.current = tabId;
      setRightDrawer(tabId);
    }
  }, [rightDrawer, selectedNode, setSelectedNode]);

  const closeDrawer = useCallback(() => {
    if (selectedNode) setSelectedNode(null);
    prevDrawerRef.current = null;
    setRightDrawer(null);
  }, [selectedNode, setSelectedNode]);

  const startResizeLeft = useCallback((evt) => {
    evt.preventDefault();
    setResizingLeft(true);
    const onMove = (e) => setLeftWidth(Math.max(200, Math.min(380, e.clientX)));
    const onUp = () => {
      setResizingLeft(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }, []);

  const checkHealth = useCallback(async () => {
    const online = await checkBackendHealth();
    setBackendOnline(online);
    if (online) {
      try {
        const res = await api.get('/health');
        setApiConfig(res.data?.config || {});
      } catch { /* ignore */ }
    }
  }, []);

  useEffect(() => {
    checkHealth().then(() => { loadNotes(); loadGraph(); loadStagingItems(); });
    const id = setInterval(checkHealth, 30000);
    return () => clearInterval(id);
  }, [checkHealth, loadNotes, loadGraph, loadStagingItems]);

  useEffect(() => {
    const onKey = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const low = (e.key || '').toLowerCase();
      if (mod && low === 'k') { e.preventDefault(); openCommandModal({ mode: 'find' }); return; }
      if (mod && e.key === '[') { e.preventDefault(); setLeftOpen((v) => !v); return; }
      if (mod && e.key === ']') { e.preventDefault(); toggleDrawerTab(rightDrawer || 'editor'); return; }
      if (mod && e.key === '\\') { e.preventDefault(); toggleZenMode(); return; }
      const editing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || Boolean(e.target?.isContentEditable);
      if (!editing && !mod && e.key === '?') { e.preventDefault(); setShortcutsOpen((v) => !v); }
      else if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (rightDrawer && !useGraphStore.getState().commandModalOpen) closeDrawer();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openCommandModal, toggleDrawerTab, rightDrawer, toggleZenMode, shortcutsOpen, closeDrawer]);

  const openNoteInDrawer = useCallback(() => {
    setMobileSidebarOpen(false);
    if (viewMode === 'notes') return;
    setSelectedNode(null);
    prevDrawerRef.current = 'editor';
    setRightDrawer('editor');
  }, [viewMode, setSelectedNode]);

  return (
    <div className="app-layout app-layout-2zone" style={{ '--sidebar-width': leftOpen ? `${leftWidth}px` : '0px' }}>
      <Toaster position="bottom-right" toastOptions={{ style: { background: '#16181f', color: '#f1f3f5', border: '1px solid rgba(255, 255, 255, 0.1)', fontSize: '12px' } }} />
      {isLoading && <div className="global-loading-bar" />}
      {mobileSidebarOpen && <div className="drawer-backdrop" onClick={() => setMobileSidebarOpen(false)} />}

      <aside className={`sidebar-container ${mobileSidebarOpen ? 'open' : ''} ${!leftOpen ? 'collapsed-desktop' : ''}`}>
        <div className="drawer-mobile-close">
          <span>Notes Library</span>
          <button type="button" className="drawer-close-btn" onClick={() => setMobileSidebarOpen(false)}><X size={13} /> Close</button>
        </div>
        <Sidebar
          onCollapse={() => { setLeftOpen(false); setMobileSidebarOpen(false); }}
          onOpenNote={openNoteInDrawer}
          onNewNote={() => {
            setMobileSidebarOpen(false);
            if (viewMode !== 'notes') { prevDrawerRef.current = 'editor'; setRightDrawer('editor'); }
          }}
          backendOnline={backendOnline}
          apiConfig={apiConfig}
        />
        {leftOpen && (
          <div className={`pane-resizer pane-resizer-left${resizingLeft ? ' resizing' : ''}`} onMouseDown={startResizeLeft} onDoubleClick={() => setLeftWidth(248)} title="Drag to resize sidebar (double-click to reset)" />
        )}
      </aside>

      <main className="center-panel">
        <header className="center-header">
          <div className="kgms-header-left">
            <button type="button" className={`panel-toggle-btn desktop-panel-toggle${leftOpen ? ' active' : ''}`} onClick={() => setLeftOpen((v) => !v)} title={`${leftOpen ? 'Hide' : 'Show'} Notes Sidebar (Ctrl+[)`} aria-label="Toggle left sidebar">
              <PanelLeft size={15} />
            </button>
            <button type="button" className="mobile-toggle" onClick={() => setMobileSidebarOpen((v) => !v)} title="Open Notes Library" aria-label="Toggle notes sidebar">
              <Menu size={16} />
            </button>
            <div className="view-switcher" style={{ marginLeft: 2 }}>
              <button type="button" className={`view-tab ${viewMode === 'graph' ? 'active' : ''}`} onClick={() => setViewMode('graph')}><Network size={13} /> Canvas</button>
              <button type="button" className={`view-tab ${viewMode === 'notes' ? 'active' : ''}`} onClick={() => { setViewMode('notes'); if (rightDrawer === 'editor') setRightDrawer(null); }}><FileText size={13} /> Notes</button>
              <button type="button" className={`view-tab ${viewMode === 'hierarchy' || viewMode === 'table' ? 'active' : ''}`} onClick={() => setViewMode('hierarchy')}><ListTree size={13} /> Hierarchy</button>
              <button type="button" className={`view-tab ${viewMode === 'recall' ? 'active' : ''}`} onClick={() => setViewMode('recall')} title="Practice active recall over concepts">
                <Brain size={13} /> Recall
                {dueRecallCount > 0 && <span className="tab-badge">{dueRecallCount}</span>}
              </button>
            </div>
          </div>

          <div className="center-header-actions">
            <button type="button" className="kgms-omnibar-btn" onClick={() => openCommandModal({ mode: 'find' })} title="Universal Omnibar — Find notes/concepts, connect edges, or type commands (Ctrl+K)">
              <Command size={12} style={{ color: '#a78bfa', flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>Jump or connect…</span>
              <span className="shortcut-hint">⌘K</span>
            </button>
            <button type="button" className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrustedModal()} title="Research & generate knowledge from trusted academic sources">
              <Globe size={13} /><span className="research-label-full">Research</span>
            </button>
          </div>

          <div className="fx ai-c gap-5" style={{ marginLeft: 'auto' }}>
            {[['staging', Inbox, 'Staging', 'Review staged knowledge proposals', pendingCount], ['query', Search, 'Query', 'Semantic & Graph Cypher Query', 0], ['optimize', Sparkles, 'Optimize', 'AI Consolidation & Schema Diagnostics', 0]].map(([id, Icon, label, title, badge]) => (
              <button key={id} type="button" className={`kgms-drawer-chip${rightDrawer === id ? ' active' : ''}`} onClick={() => toggleDrawerTab(id)} title={title}>
                <Icon size={13} /><span className="drawer-chip-label">{label}</span>{badge > 0 && <span className="tab-badge">{badge}</span>}
              </button>
            ))}
            <button type="button" className={`panel-toggle-btn${rightDrawer === 'editor' ? ' active' : ''}`} onClick={() => toggleDrawerTab('editor')} title="Toggle Side Note Drawer (Ctrl+])" aria-label="Toggle Note Drawer"><PanelRight size={15} /></button>
            <button type="button" className={`panel-toggle-btn desktop-panel-toggle${isZen ? ' active' : ''}`} onClick={toggleZenMode} title="Toggle Zen Canvas Mode (Ctrl+\)" aria-label="Toggle Zen Mode">
              {isZen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
            <button type="button" className="panel-toggle-btn desktop-panel-toggle" onClick={() => setShortcutsOpen(true)} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts"><HelpCircle size={14} /></button>
          </div>
        </header>

        <div className="graph-canvas-wrapper">
          {viewMode === 'notes' ? <div className="kgms-notes-stage"><NoteEditor fullPage onSwitchTab={(tab) => { setViewMode('graph'); setRightDrawer(tab); }} /></div>
            : viewMode === 'hierarchy' || viewMode === 'table' ? <RelationshipView />
            : viewMode === 'recall' ? <ActiveRecallView />
            : <GraphCanvas onRevealEditor={openNoteInDrawer} onToggleZen={toggleZenMode} layoutTick={`${leftOpen}-${leftWidth}-${rightDrawer}`} />}
        </div>
      </main>

      {rightDrawer && (
        <aside className="kgms-slide-drawer" role="complementary" aria-label="Workspace Drawer">
          <div className="kgms-drawer-topbar">
            <div className="kgms-drawer-tabs">
              {selectedNode && (
                <button type="button" className={`kgms-drawer-tab${rightDrawer === 'inspector' ? ' active' : ''}`} onClick={() => setRightDrawer('inspector')}>
                  <SlidersHorizontal size={12} /><span>Inspector</span>
                </button>
              )}
              {DRAWER_TABS.map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" className={`kgms-drawer-tab${rightDrawer === id ? ' active' : ''}`} onClick={() => toggleDrawerTab(id)}>
                  <Icon size={12} /><span>{label}</span>{id === 'staging' && pendingCount > 0 && <span className="tab-badge">{pendingCount}</span>}
                </button>
              ))}
            </div>
            <div className="fx ai-c gap-4">
              {rightDrawer === 'editor' && (
                <button type="button" className="btn btn-ghost btn-sm" style={{ fontSize: 11, padding: '3px 7px' }} onClick={() => { setViewMode('notes'); setRightDrawer(null); }} title="Expand Note to Full Writing Studio">
                  <Maximize2 size={12} /> Expand
                </button>
              )}
              <button type="button" className="panel-toggle-btn" style={{ border: 'none', padding: 4 }} onClick={closeDrawer} title="Close drawer (Esc)" aria-label="Close drawer"><X size={15} /></button>
            </div>
          </div>
          <div className="kgms-drawer-body">
            {rightDrawer === 'inspector' && <ConceptInspector variant="drawer" onOpenNote={openNoteInDrawer} />}
            {rightDrawer === 'editor' && <NoteEditor onSwitchTab={setRightDrawer} />}
            {rightDrawer === 'staging' && <StagingInbox />}
            {rightDrawer === 'query' && <QueryPanel />}
            {rightDrawer === 'optimize' && <OptimizationPanel onSwitchTab={() => setRightDrawer('staging')} />}
          </div>
        </aside>
      )}

      <CommandConnectBar />
      <TrustedKnowledgeModal />

      <Modal open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} maxWidth={560} title="Keyboard Shortcuts & Spatial Controls">
        <div className="fx-col gap-12" style={{ padding: 'var(--space-4)' }}>
          <div className="kgms-shortcuts-grid">
            {SHORTCUTS.map((s) => (
              <div key={s.keys} className="kgms-shortcut-row">
                <span>{s.label}</span>
                <span className="kgms-shortcut-key">{s.keys}</span>
              </div>
            ))}
          </div>
          <p className="txt-tert" style={{ fontSize: 11.5, margin: 0, lineHeight: 1.5 }}>
            Tip: Hover any card or edge to reveal connection labels clearly without clutter. Click a Topic pill in the Canvas bar to isolate its whiteboard, or drag between card handles to connect.
          </p>
        </div>
      </Modal>
    </div>
  );
}
