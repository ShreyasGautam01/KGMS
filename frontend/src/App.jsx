import { useState, useEffect, useCallback, useRef } from 'react';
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
import useStagingStore from './stores/stagingStore';
import useNoteStore from './stores/noteStore';
import useGraphStore from './stores/graphStore';
import { checkBackendHealth } from './lib/api';
import api from './lib/api';
import {
  FileText,
  Inbox,
  Search,
  Sparkles,
  Network,
  ListTree,
  Menu,
  X,
  Globe,
  Brain,
  PanelLeft,
  PanelRight,
  Maximize2,
  Minimize2,
  HelpCircle,
  Command,
  SlidersHorizontal,
} from 'lucide-react';
import { Toaster } from 'react-hot-toast';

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

function readStoredBool(key, fallback) {
  try {
    const raw = window.localStorage.getItem(key);
    return raw === null ? fallback : raw === 'true';
  } catch {
    return fallback;
  }
}

function readStoredWidth(key, fallback, min, max) {
  try {
    const val = Number(window.localStorage.getItem(key));
    if (!Number.isFinite(val) || val < min || val > max) return fallback;
    return val;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [backendOnline, setBackendOnline] = useState(false);
  const [apiConfig, setApiConfig] = useState({});
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);

  // Left navigation sidebar (collapsible + resizable)
  const [leftOpen, setLeftOpen] = useState(() => readStoredBool('kgms_left_open', true));
  const [leftWidth, setLeftWidth] = useState(() => readStoredWidth('kgms_left_w', 248, 200, 380));
  const [resizingLeft, setResizingLeft] = useState(false);

  // On-demand Right Slide-Over Contextual Drawer (closed by default so Graph/Notes get maximum room)
  const [rightDrawer, setRightDrawer] = useState(null); // null | 'editor' | 'staging' | 'query' | 'optimize' | 'inspector'
  const prevNonInspectorDrawerRef = useRef(null);
  const preZenLeftRef = useRef(true);

  const pendingCount = useStagingStore((s) => s.getPendingCount());
  const loadNotes = useNoteStore((s) => s.loadNotes);
  const loadGraph = useGraphStore((s) => s.loadGraph);
  const viewMode = useGraphStore((s) => s.activeViewMode);
  const setViewMode = useGraphStore((s) => s.setActiveViewMode);
  const selectedNode = useGraphStore((s) => s.selectedNode);
  const setSelectedNode = useGraphStore((s) => s.setSelectedNode);
  const openCommandModal = useGraphStore((s) => s.openCommandModal);
  const openTrustedModal = useGraphStore((s) => s.openTrustedModal);
  const dueRecallCount = useGraphStore((s) => s.getDueCount());
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);

  const notesLoading = useNoteStore((s) => s.isLoading);
  const graphLoading = useGraphStore((s) => s.isLoading);
  const stagingLoading = useStagingStore((s) => s.isLoading);
  const isLoading = notesLoading || graphLoading || stagingLoading;

  const isZen = !leftOpen && rightDrawer === null;

  useEffect(() => {
    try {
      window.localStorage.setItem('kgms_left_open', String(leftOpen));
      window.localStorage.setItem('kgms_left_w', String(leftWidth));
    } catch {
      // Ignore storage limits
    }
  }, [leftOpen, leftWidth]);

  // Automatically open Slide-Over Inspector when a card/edge is selected
  useEffect(() => {
    if (selectedNode) {
      setRightDrawer((curr) => {
        if (curr !== 'inspector') {
          prevNonInspectorDrawerRef.current = curr;
        }
        return 'inspector';
      });
    } else {
      setRightDrawer((curr) => (curr === 'inspector' ? prevNonInspectorDrawerRef.current || null : curr));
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

  const toggleDrawerTab = useCallback(
    (tabId) => {
      if (rightDrawer === tabId) {
        setRightDrawer(null);
        prevNonInspectorDrawerRef.current = null;
      } else {
        if (tabId !== 'inspector' && selectedNode) {
          setSelectedNode(null);
        }
        prevNonInspectorDrawerRef.current = tabId;
        setRightDrawer(tabId);
      }
    },
    [rightDrawer, selectedNode, setSelectedNode]
  );

  const closeDrawer = useCallback(() => {
    if (selectedNode) setSelectedNode(null);
    prevNonInspectorDrawerRef.current = null;
    setRightDrawer(null);
  }, [selectedNode, setSelectedNode]);

  const startResizeLeft = useCallback((evt) => {
    evt.preventDefault();
    setResizingLeft(true);
    const onMouseMove = (moveEvt) => {
      setLeftWidth(Math.max(200, Math.min(380, moveEvt.clientX)));
    };
    const onMouseUp = () => {
      setResizingLeft(false);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  }, []);

  const checkHealth = useCallback(async () => {
    const online = await checkBackendHealth();
    setBackendOnline(online);
    if (online) {
      try {
        const res = await api.get('/health');
        setApiConfig(res.data.config || {});
      } catch {
        // Ignore transient health details
      }
    }
  }, []);

  useEffect(() => {
    checkHealth().then(() => {
      loadNotes();
      loadGraph();
      loadStagingItems();
    });
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, [checkHealth, loadNotes, loadGraph, loadStagingItems]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e) => {
      const mod = e.ctrlKey || e.metaKey;
      const lower = (e.key || '').toLowerCase();

      if (mod && lower === 'k') {
        e.preventDefault();
        openCommandModal({ mode: 'find' });
        return;
      }
      if (mod && e.key === '[') {
        e.preventDefault();
        setLeftOpen((v) => !v);
        return;
      }
      if (mod && e.key === ']') {
        e.preventDefault();
        toggleDrawerTab(rightDrawer || 'editor');
        return;
      }
      if (mod && e.key === '\\') {
        e.preventDefault();
        toggleZenMode();
        return;
      }

      const tag = e.target?.tagName;
      const isEditingText =
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        Boolean(e.target?.isContentEditable);

      if (!isEditingText && !mod && e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
      } else if (e.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (rightDrawer && !useGraphStore.getState().commandModalOpen) closeDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openCommandModal, toggleDrawerTab, rightDrawer, toggleZenMode, shortcutsOpen, closeDrawer]);

  const handleOpenNoteFromContext = useCallback(() => {
    setMobileSidebarOpen(false);
    if (viewMode === 'notes') return;
    setSelectedNode(null);
    prevNonInspectorDrawerRef.current = 'editor';
    setRightDrawer('editor');
  }, [viewMode, setSelectedNode]);

  const gridStyle = {
    '--sidebar-width': leftOpen ? `${leftWidth}px` : '0px',
  };

  return (
    <div className="app-layout app-layout-2zone" style={gridStyle}>
      <Toaster
        position="bottom-right"
        toastOptions={{
          style: {
            background: '#16181f',
            color: '#f1f3f5',
            border: '1px solid rgba(255, 255, 255, 0.1)',
            fontSize: '12px',
          },
        }}
      />
      {isLoading && <div className="global-loading-bar" />}

      {mobileSidebarOpen && (
        <div className="drawer-backdrop" onClick={() => setMobileSidebarOpen(false)} />
      )}

      {/* Zone 1: Left Navigation Rail (Notes, Search, Exports, Status) */}
      <aside
        className={`sidebar-container ${mobileSidebarOpen ? 'open' : ''} ${
          !leftOpen ? 'collapsed-desktop' : ''
        }`}
      >
        <div className="drawer-mobile-close">
          <span>Notes Library</span>
          <button
            type="button"
            className="drawer-close-btn"
            onClick={() => setMobileSidebarOpen(false)}
          >
            <X size={13} /> Close
          </button>
        </div>
        <Sidebar
          onCollapse={() => {
            setLeftOpen(false);
            setMobileSidebarOpen(false);
          }}
          onOpenNote={handleOpenNoteFromContext}
          onNewNote={() => {
            setMobileSidebarOpen(false);
            if (viewMode !== 'notes') {
              prevNonInspectorDrawerRef.current = 'editor';
              setRightDrawer('editor');
            }
          }}
          backendOnline={backendOnline}
          apiConfig={apiConfig}
        />
        {leftOpen && (
          <div
            className={`pane-resizer pane-resizer-left${resizingLeft ? ' resizing' : ''}`}
            onMouseDown={startResizeLeft}
            onDoubleClick={() => setLeftWidth(248)}
            title="Drag to resize sidebar (double-click to reset)"
          />
        )}
      </aside>

      {/* Zone 2: Full-Stage Primary Workspace */}
      <main className="center-panel">
        <header className="center-header">
          <div className="kgms-header-left">
            <button
              type="button"
              className={`panel-toggle-btn desktop-panel-toggle${leftOpen ? ' active' : ''}`}
              onClick={() => setLeftOpen((v) => !v)}
              title={`${leftOpen ? 'Hide' : 'Show'} Notes Sidebar (Ctrl+[)`}
              aria-label="Toggle left sidebar"
            >
              <PanelLeft size={15} />
            </button>

            <button
              type="button"
              className="mobile-toggle"
              onClick={() => setMobileSidebarOpen((v) => !v)}
              title="Open Notes Library"
              aria-label="Toggle notes sidebar"
            >
              <Menu size={16} />
            </button>

            {/* Primary Mode Switcher */}
            <div className="view-switcher" style={{ marginLeft: 2 }}>
              <button
                type="button"
                className={`view-tab ${viewMode === 'graph' ? 'active' : ''}`}
                onClick={() => setViewMode('graph')}
              >
                <Network size={13} /> Canvas
              </button>
              <button
                type="button"
                className={`view-tab ${viewMode === 'notes' ? 'active' : ''}`}
                onClick={() => {
                  setViewMode('notes');
                  if (rightDrawer === 'editor') setRightDrawer(null);
                }}
              >
                <FileText size={13} /> Notes
              </button>
              <button
                type="button"
                className={`view-tab ${viewMode === 'hierarchy' || viewMode === 'table' ? 'active' : ''}`}
                onClick={() => setViewMode('hierarchy')}
              >
                <ListTree size={13} /> Hierarchy
              </button>
              <button
                type="button"
                className={`view-tab ${viewMode === 'recall' ? 'active' : ''}`}
                onClick={() => setViewMode('recall')}
                title="Practice active recall over concepts"
              >
                <Brain size={13} /> Recall
                {dueRecallCount > 0 && <span className="tab-badge">{dueRecallCount}</span>}
              </button>
            </div>
          </div>

          {/* Command & Research Pill */}
          <div className="center-header-actions">
            <button
              type="button"
              className="kgms-omnibar-btn"
              onClick={() => openCommandModal({ mode: 'find' })}
              title="Universal Omnibar — Find notes/concepts, connect edges, or type commands (Ctrl+K)"
            >
              <Command size={12} style={{ color: '#a78bfa', flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                Jump or connect…
              </span>
              <span className="shortcut-hint">⌘K</span>
            </button>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => openTrustedModal()}
              title="Research & generate knowledge from trusted academic sources"
              style={{ borderColor: 'rgba(34, 197, 94, 0.3)', color: '#4ade80' }}
            >
              <Globe size={13} />
              <span className="research-label-full">Research</span>
            </button>
          </div>

          {/* Right Contextual Drawer Triggers */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginLeft: 'auto' }}>
            <button
              type="button"
              className={`kgms-drawer-chip${rightDrawer === 'staging' ? ' active' : ''}`}
              onClick={() => toggleDrawerTab('staging')}
              title="Review staged knowledge proposals"
            >
              <Inbox size={13} />
              <span className="drawer-chip-label">Staging</span>
              {pendingCount > 0 && <span className="tab-badge">{pendingCount}</span>}
            </button>

            <button
              type="button"
              className={`kgms-drawer-chip${rightDrawer === 'query' ? ' active' : ''}`}
              onClick={() => toggleDrawerTab('query')}
              title="Semantic & Graph Cypher Query"
            >
              <Search size={13} />
              <span className="drawer-chip-label">Query</span>
            </button>

            <button
              type="button"
              className={`kgms-drawer-chip${rightDrawer === 'optimize' ? ' active' : ''}`}
              onClick={() => toggleDrawerTab('optimize')}
              title="AI Consolidation & Schema Diagnostics"
            >
              <Sparkles size={13} />
              <span className="drawer-chip-label">Optimize</span>
            </button>

            <button
              type="button"
              className={`panel-toggle-btn${rightDrawer === 'editor' ? ' active' : ''}`}
              onClick={() => toggleDrawerTab('editor')}
              title="Toggle Side Note Drawer (Ctrl+])"
              aria-label="Toggle Note Drawer"
            >
              <PanelRight size={15} />
            </button>

            <button
              type="button"
              className={`panel-toggle-btn desktop-panel-toggle${isZen ? ' active' : ''}`}
              onClick={toggleZenMode}
              title="Toggle Zen Canvas Mode (Ctrl+\)"
              aria-label="Toggle Zen Mode"
            >
              {isZen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>

            <button
              type="button"
              className="panel-toggle-btn desktop-panel-toggle"
              onClick={() => setShortcutsOpen(true)}
              title="Keyboard shortcuts (?)"
              aria-label="Keyboard shortcuts"
            >
              <HelpCircle size={14} />
            </button>
          </div>
        </header>

        {/* Primary Stage Content */}
        <div className="graph-canvas-wrapper">
          {viewMode === 'notes' ? (
            <div className="kgms-notes-stage">
              <NoteEditor fullPage />
            </div>
          ) : viewMode === 'hierarchy' || viewMode === 'table' ? (
            <RelationshipView />
          ) : viewMode === 'recall' ? (
            <ActiveRecallView />
          ) : (
            <GraphCanvas
              onRevealEditor={handleOpenNoteFromContext}
              onToggleZen={toggleZenMode}
              layoutTick={`${leftOpen}-${leftWidth}-${rightDrawer}`}
            />
          )}
        </div>
      </main>

      {/* Slide-Over Contextual Drawer Sheet (Never crushes main workspace!) */}
      {rightDrawer && (
        <aside className="kgms-slide-drawer" role="complementary" aria-label="Workspace Drawer">
          <div className="kgms-drawer-topbar">
            <div className="kgms-drawer-tabs">
              {selectedNode && (
                <button
                  type="button"
                  className={`kgms-drawer-tab${rightDrawer === 'inspector' ? ' active' : ''}`}
                  onClick={() => setRightDrawer('inspector')}
                >
                  <SlidersHorizontal size={12} />
                  <span>Inspector</span>
                </button>
              )}
              {DRAWER_TABS.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    className={`kgms-drawer-tab${rightDrawer === t.id ? ' active' : ''}`}
                    onClick={() => toggleDrawerTab(t.id)}
                  >
                    <Icon size={12} />
                    <span>{t.label}</span>
                    {t.id === 'staging' && pendingCount > 0 && (
                      <span className="tab-badge">{pendingCount}</span>
                    )}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              {rightDrawer === 'editor' && (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ fontSize: 11, padding: '3px 7px' }}
                  onClick={() => {
                    setViewMode('notes');
                    setRightDrawer(null);
                  }}
                  title="Expand Note to Full Writing Studio"
                >
                  <Maximize2 size={12} /> Expand
                </button>
              )}
              <button
                type="button"
                className="panel-toggle-btn"
                style={{ border: 'none', padding: '4px' }}
                onClick={closeDrawer}
                title="Close drawer (Esc)"
                aria-label="Close drawer"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          <div className="kgms-drawer-body">
            {rightDrawer === 'inspector' && (
              <ConceptInspector variant="drawer" onOpenNote={handleOpenNoteFromContext} />
            )}
            {rightDrawer === 'editor' && <NoteEditor />}
            {rightDrawer === 'staging' && <StagingInbox />}
            {rightDrawer === 'query' && <QueryPanel />}
            {rightDrawer === 'optimize' && <OptimizationPanel />}
          </div>
        </aside>
      )}

      <CommandConnectBar />
      <TrustedKnowledgeModal />

      {/* Keyboard Shortcuts Reference Modal */}
      {shortcutsOpen && (
        <div className="kgms-modal-backdrop" onClick={() => setShortcutsOpen(false)}>
          <div className="kgms-modal-card" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="kgms-modal-header">
              <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>
                Keyboard Shortcuts &amp; Spatial Controls
              </span>
              <button type="button" className="btn-ghost" onClick={() => setShortcutsOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div style={{ padding: 'var(--space-4)', display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="kgms-shortcuts-grid">
                {SHORTCUTS.map((s) => (
                  <div key={s.keys} className="kgms-shortcut-row">
                    <span>{s.label}</span>
                    <span className="kgms-shortcut-key">{s.keys}</span>
                  </div>
                ))}
              </div>
              <p style={{ fontSize: 11.5, color: 'var(--text-tertiary)', margin: 0, lineHeight: 1.5 }}>
                Tip: Hover any card or edge to reveal connection labels clearly without clutter. Click a Topic pill in the Canvas bar to isolate its whiteboard, or drag between card handles to connect.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
