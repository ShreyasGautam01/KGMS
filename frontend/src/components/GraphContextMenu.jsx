import { useEffect, useRef } from 'react';
import {
  Edit3,
  Link2,
  Crosshair,
  ShieldCheck,
  Brain,
  ExternalLink,
  Copy,
  Trash2,
  PlusCircle,
  Sparkles,
  Expand,
  Shrink,
  Maximize,
  LayoutGrid,
  ArrowLeftRight,
  Focus,
  Maximize2,
} from 'lucide-react';

/**
 * Spatial right-click context menu for Concept Nodes, Topic Containers, Edges, and Blank Canvas.
 * Implements Shneiderman's Direct Manipulation & Nielsen's Progressive Disclosure.
 */
export default function GraphContextMenu({ menu, onClose, onAction }) {
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menu) return;
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    const handlePointerDown = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('mousedown', handlePointerDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const { kind, x, y, target } = menu;
  const menuWidth = 236;
  const estHeight = 320;
  const safeX = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 12));
  const safeY = Math.max(8, Math.min(y, window.innerHeight - estHeight - 12));

  const renderHeader = () => {
    if (kind === 'node') {
      return (
        <div className="kgms-ctx-header">
          <span className="kgms-ctx-kicker">{target?.type || 'Concept'}</span>
          <span className="kgms-ctx-title">{target?.label}</span>
        </div>
      );
    }
    if (kind === 'topic') {
      return (
        <div className="kgms-ctx-header">
          <span className="kgms-ctx-kicker">Topic Group</span>
          <span className="kgms-ctx-title">{target?.label}</span>
        </div>
      );
    }
    if (kind === 'edge') {
      return (
        <div className="kgms-ctx-header">
          <span className="kgms-ctx-kicker">{target?.label || 'Relationship'}</span>
          <span className="kgms-ctx-title">
            {target?.sourceLabel || target?.source} → {target?.targetLabel || target?.target}
          </span>
        </div>
      );
    }
    return (
      <div className="kgms-ctx-header">
        <span className="kgms-ctx-kicker">Canvas Workspace</span>
        <span className="kgms-ctx-title">Spatial Graph Actions</span>
      </div>
    );
  };

  const Item = ({ icon: Icon, label, shortcut, danger, accent, onClick }) => (
    <button
      type="button"
      className={`kgms-ctx-item ${danger ? 'danger' : ''}`}
      style={accent ? { color: accent } : undefined}
      onClick={() => {
        onClick();
        onClose();
      }}
    >
      <Icon size={14} style={{ flexShrink: 0 }} />
      <span style={{ flex: 1, textAlign: 'left' }}>{label}</span>
      {shortcut && <span className="kgms-ctx-shortcut">{shortcut}</span>}
    </button>
  );

  return (
    <div
      ref={menuRef}
      className="kgms-ctx-menu"
      style={{ left: safeX, top: safeY, width: menuWidth }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {renderHeader()}

      {kind === 'node' && (
        <>
          <Item icon={Edit3} label="Inspect & Edit Concept" onClick={() => onAction('node:inspect', target)} />
          <Item icon={Link2} label="Connect to Another Node…" accent="#a78bfa" onClick={() => onAction('node:startLink', target)} />
          <Item icon={Crosshair} label="Focus Neighborhood" onClick={() => onAction('node:focusTopic', target)} />
          <div className="kgms-ctx-sep" />
          <Item icon={ShieldCheck} label="Research & Elaborate" accent="#4ade80" onClick={() => onAction('node:research', target)} />
          <Item icon={Brain} label="Practice in Active Recall" accent="#22d3ee" onClick={() => onAction('node:recall', target)} />
          <Item icon={ExternalLink} label="Open Parent Note" onClick={() => onAction('node:openNote', target)} />
          <Item icon={Copy} label="Copy Concept Title" onClick={() => onAction('node:copyTitle', target)} />
          <div className="kgms-ctx-sep" />
          <Item icon={Trash2} label="Delete Concept" danger onClick={() => onAction('node:delete', target)} />
        </>
      )}

      {kind === 'topic' && (
        <>
          <Item icon={PlusCircle} label="Add Concept in Topic…" accent="#a78bfa" onClick={() => onAction('topic:addConcept', target)} />
          <Item icon={Link2} label="Connect Topic to…" onClick={() => onAction('topic:startLink', target)} />
          <Item icon={ShieldCheck} label="Research Headings" accent="#4ade80" onClick={() => onAction('topic:research', target)} />
          <Item icon={Sparkles} label="Consolidate Topic Note" onClick={() => onAction('topic:consolidate', target)} />
          <div className="kgms-ctx-sep" />
          <Item
            icon={target?.isExpanded ? Shrink : Expand}
            label={target?.isExpanded ? 'Collapse Topic Cluster' : 'Expand Topic Cluster'}
            onClick={() => onAction('topic:toggleExpand', target)}
          />
          <Item icon={Focus} label="Focus Only This Topic" accent="#22d3ee" onClick={() => onAction('topic:focus', target)} />
          <Item icon={ExternalLink} label="Open Note in Editor" onClick={() => onAction('topic:openNote', target)} />
          <Item icon={Brain} label="Recall This Topic" onClick={() => onAction('topic:recall', target)} />
        </>
      )}

      {kind === 'edge' && (
        <>
          <Item icon={Edit3} label="Edit Predicate & Rationale" onClick={() => onAction('edge:edit', target)} />
          <Item icon={ArrowLeftRight} label="Flip Edge Direction" accent="#22d3ee" onClick={() => onAction('edge:flip', target)} />
          <div className="kgms-ctx-sep" />
          <Item icon={Crosshair} label="Jump to Source Node" onClick={() => onAction('edge:jumpSource', target)} />
          <Item icon={Crosshair} label="Jump to Target Node" onClick={() => onAction('edge:jumpTarget', target)} />
          <div className="kgms-ctx-sep" />
          <Item icon={Trash2} label="Delete Relationship" danger onClick={() => onAction('edge:delete', target)} />
        </>
      )}

      {kind === 'canvas' && (
        <>
          <Item icon={PlusCircle} label="New Concept Block…" shortcut="⌘K" onClick={() => onAction('canvas:newNode')} />
          <Item icon={Link2} label="Connect Concepts / Topics…" onClick={() => onAction('canvas:connect')} />
          <div className="kgms-ctx-sep" />
          <Item icon={LayoutGrid} label="Auto-Arrange (Zero Overlap)" accent="#22d3ee" onClick={() => onAction('canvas:relayout')} />
          <Item icon={Maximize} label="Fit Entire Graph" onClick={() => onAction('canvas:fit')} />
          <Item icon={Expand} label="Expand All Topics" onClick={() => onAction('canvas:expandAll')} />
          <Item icon={Shrink} label="Collapse All Topics" onClick={() => onAction('canvas:collapseAll')} />
          <div className="kgms-ctx-sep" />
          <Item icon={Maximize2} label="Toggle Zen Canvas Mode" shortcut="Ctrl+\\" onClick={() => onAction('canvas:toggleZen')} />
        </>
      )}
    </div>
  );
}
