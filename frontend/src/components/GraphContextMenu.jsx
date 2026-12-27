import { useEffect, useRef } from 'react';
import { Edit3, Link2, Crosshair, ShieldCheck, Brain, ExternalLink, Copy, Trash2, PlusCircle, Sparkles, Expand, Shrink, Maximize, LayoutGrid, ArrowLeftRight, Focus, Maximize2 } from 'lucide-react';

export default function GraphContextMenu({ menu, onClose, onAction }) {
  const menuRef = useRef(null);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e) => e.key === 'Escape' && (e.preventDefault(), onClose());
    const onDown = (e) => menuRef.current && !menuRef.current.contains(e.target) && onClose();
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [menu, onClose]);

  if (!menu) return null;
  const { kind, x, y, target } = menu;
  const menuWidth = 236;
  const safeX = Math.max(8, Math.min(x, window.innerWidth - menuWidth - 12));
  const safeY = Math.max(8, Math.min(y, window.innerHeight - 332));

  const header =
    kind === 'node' ? [target?.type || 'Concept', target?.label]
      : kind === 'topic' ? ['Topic Group', target?.label]
      : kind === 'edge' ? [target?.label || 'Relationship', `${target?.sourceLabel || target?.source} → ${target?.targetLabel || target?.target}`]
      : ['Canvas Workspace', 'Spatial Graph Actions'];

  const SECTIONS = {
    node: [
      [
        [Edit3, 'Inspect & Edit Concept', 'node:inspect'],
        [Link2, 'Connect to Another Node…', 'node:startLink', { accent: '#a78bfa' }],
        [Crosshair, 'Focus Neighborhood', 'node:focusTopic'],
      ],
      [
        [ShieldCheck, 'Research & Elaborate', 'node:research', { accent: '#4ade80' }],
        [Brain, 'Practice in Active Recall', 'node:recall', { accent: '#22d3ee' }],
        [ExternalLink, 'Open Parent Note', 'node:openNote'],
        [Copy, 'Copy Concept Title', 'node:copyTitle'],
      ],
      [[Trash2, 'Delete Concept', 'node:delete', { danger: true }]],
    ],
    topic: [
      [
        [PlusCircle, 'Add Concept in Topic…', 'topic:addConcept', { accent: '#a78bfa' }],
        [Link2, 'Connect Topic to…', 'topic:startLink'],
        [ShieldCheck, 'Research Headings', 'topic:research', { accent: '#4ade80' }],
        [Sparkles, 'Consolidate Topic Note', 'topic:consolidate'],
      ],
      [
        [target?.isExpanded ? Shrink : Expand, target?.isExpanded ? 'Collapse Topic Cluster' : 'Expand Topic Cluster', 'topic:toggleExpand'],
        [Focus, 'Focus Only This Topic', 'topic:focus', { accent: '#22d3ee' }],
        [ExternalLink, 'Open Note in Editor', 'topic:openNote'],
        [Brain, 'Recall This Topic', 'topic:recall'],
      ],
    ],
    edge: [
      [
        [Edit3, 'Edit Predicate & Rationale', 'edge:edit'],
        [ArrowLeftRight, 'Flip Edge Direction', 'edge:flip', { accent: '#22d3ee' }],
      ],
      [
        [Crosshair, 'Jump to Source Node', 'edge:jumpSource'],
        [Crosshair, 'Jump to Target Node', 'edge:jumpTarget'],
      ],
      [[Trash2, 'Delete Relationship', 'edge:delete', { danger: true }]],
    ],
    canvas: [
      [
        [PlusCircle, 'New Concept Block…', 'canvas:newNode', { shortcut: '⌘K' }],
        [Link2, 'Connect Concepts / Topics…', 'canvas:connect'],
      ],
      [
        [LayoutGrid, 'Auto-Arrange (Zero Overlap)', 'canvas:relayout', { accent: '#22d3ee' }],
        [Maximize, 'Fit Entire Graph', 'canvas:fit'],
        [Expand, 'Expand All Topics', 'canvas:expandAll'],
        [Shrink, 'Collapse All Topics', 'canvas:collapseAll'],
      ],
      [[Maximize2, 'Toggle Zen Canvas Mode', 'canvas:toggleZen', { shortcut: 'Ctrl+\\' }]],
    ],
  };

  return (
    <div ref={menuRef} className="kgms-ctx-menu" style={{ left: safeX, top: safeY, width: menuWidth }} onContextMenu={(e) => e.preventDefault()}>
      <div className="kgms-ctx-header">
        <span className="kgms-ctx-kicker">{header[0]}</span>
        <span className="kgms-ctx-title">{header[1]}</span>
      </div>
      {(SECTIONS[kind] || SECTIONS.canvas).map((group, gi) => (
        <div key={gi}>
          {gi > 0 && <div className="kgms-ctx-sep" />}
          {group.map(([Icon, label, act, opts = {}]) => (
            <button
              key={act}
              type="button"
              className={`kgms-ctx-item ${opts.danger ? 'danger' : ''}`}
              style={opts.accent ? { color: opts.accent } : undefined}
              onClick={() => { onAction(act, target); onClose(); }}
            >
              <Icon size={14} style={{ flexShrink: 0 }} />
              <span className="f1" style={{ textAlign: 'left' }}>{label}</span>
              {opts.shortcut && <span className="kgms-ctx-shortcut">{opts.shortcut}</span>}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
