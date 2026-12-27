import { useState } from 'react';
import {
  ArrowDownUp,
  ArrowRightLeft,
  ZoomIn,
  ZoomOut,
  Maximize,
  Expand,
  Shrink,
  Tag,
  GitCommitHorizontal,
  Spline,
  HelpCircle,
  Map as MapIcon,
} from 'lucide-react';

/**
 * Centered Figma/Heptabase-inspired Floating Bottom Dock.
 * Zero collision with graph cards or top-right canvas space.
 */
export default function GraphControls({
  direction,
  onChangeDirection,
  labelMode,
  onToggleLabelMode,
  routing,
  onToggleRouting,
  showMinimap,
  onToggleMinimap,
  onZoomIn,
  onZoomOut,
  onFit,
  onExpandAll,
  onCollapseAll,
}) {
  const [showLegend, setShowLegend] = useState(false);

  return (
    <div className="kgms-bottom-dock-wrap">
      {showLegend && (
        <div className="kgms-legend-popover">
          <div className="kgms-legend-row">
            <span className="kgms-legend-dot" style={{ background: '#3b82f6' }}>Def</span>
            <span className="kgms-legend-dot" style={{ background: '#8b5cf6' }}>Feat</span>
            <span className="kgms-legend-dot" style={{ background: '#22c55e' }}>Pro</span>
            <span className="kgms-legend-dot" style={{ background: '#ef4444' }}>Con</span>
            <span className="kgms-legend-dot" style={{ background: '#f59e0b' }}>Ex</span>
          </div>
          <div className="kgms-legend-row" style={{ gap: 10, fontSize: 10.5 }}>
            <span style={{ color: '#22c55e' }}>— Enables</span>
            <span style={{ color: '#06b6d4' }}>— Builds On</span>
            <span style={{ color: '#8b5cf6' }}>— Part Of</span>
            <span style={{ color: '#3b82f6' }}>⋯ Exemplifies</span>
            <span style={{ color: '#ef4444' }}>-- Challenges</span>
            <span style={{ color: '#a855f7' }}>-- Works Like</span>
            <span style={{ color: '#9ca3af' }}>· Relates To</span>
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-tertiary)' }}>
            Tip: Hover any card or edge to inspect relations, or drag from a card handle to connect.
          </div>
        </div>
      )}

      <div className="kgms-bottom-dock">
        {/* Flow Direction */}
        <div className="kgms-dock-group">
          <button
            type="button"
            className={`graph-control-btn${direction === 'DOWN' ? ' active' : ''}`}
            onClick={() => onChangeDirection('DOWN')}
            title="Vertical Layered Flow (ELK)"
          >
            <ArrowDownUp size={14} />
          </button>
          <button
            type="button"
            className={`graph-control-btn${direction === 'RIGHT' ? ' active' : ''}`}
            onClick={() => onChangeDirection('RIGHT')}
            title="Horizontal Left-to-Right Flow (ELK)"
          >
            <ArrowRightLeft size={14} />
          </button>
        </div>

        <span className="kgms-dock-sep" />

        {/* Smart Edge Labels & Path Style */}
        <div className="kgms-dock-group">
          <button
            type="button"
            className={`kgms-dock-pill-btn${labelMode === 'all' ? ' active' : ''}`}
            onClick={onToggleLabelMode}
            title="Switch between Smart Hover/Focus edge labels and All labels"
          >
            <Tag size={12} />
            <span>{labelMode === 'all' ? 'All Labels' : 'Smart Labels'}</span>
          </button>
          <button
            type="button"
            className={`graph-control-btn${routing === 'orthogonal' ? ' active' : ''}`}
            onClick={onToggleRouting}
            title={routing === 'orthogonal' ? 'Orthogonal stepped lines (click for curved)' : 'Smooth curves (click for orthogonal steps)'}
          >
            {routing === 'orthogonal' ? <GitCommitHorizontal size={14} /> : <Spline size={14} />}
          </button>
        </div>

        <span className="kgms-dock-sep" />

        {/* Zoom & Fit */}
        <div className="kgms-dock-group">
          <button type="button" className="graph-control-btn" onClick={onZoomIn} title="Zoom in">
            <ZoomIn size={14} />
          </button>
          <button type="button" className="graph-control-btn" onClick={onZoomOut} title="Zoom out">
            <ZoomOut size={14} />
          </button>
          <button type="button" className="graph-control-btn" onClick={onFit} title="Fit view">
            <Maximize size={14} />
          </button>
        </div>

        <span className="kgms-dock-sep" />

        {/* Expand/Collapse + Minimap + Legend */}
        <div className="kgms-dock-group">
          <button type="button" className="graph-control-btn" onClick={onExpandAll} title="Expand all Topics">
            <Expand size={14} />
          </button>
          <button type="button" className="graph-control-btn" onClick={onCollapseAll} title="Collapse all Topics into Summary Cards">
            <Shrink size={14} />
          </button>
          <button
            type="button"
            className={`graph-control-btn${showMinimap ? ' active' : ''}`}
            onClick={onToggleMinimap}
            title="Toggle Minimap"
          >
            <MapIcon size={14} />
          </button>
          <button
            type="button"
            className={`graph-control-btn${showLegend ? ' active' : ''}`}
            onClick={() => setShowLegend((v) => !v)}
            title="Show Color & Predicate Legend"
          >
            <HelpCircle size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}
