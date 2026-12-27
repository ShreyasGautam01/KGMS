import { useState } from 'react';
import { ArrowDownUp, ArrowRightLeft, ZoomIn, ZoomOut, Maximize, Expand, Shrink, Tag, GitCommitHorizontal, Spline, HelpCircle, Map as MapIcon } from 'lucide-react';

const LEGEND_NODES = [['#3b82f6', 'Def'], ['#8b5cf6', 'Feat'], ['#22c55e', 'Pro'], ['#ef4444', 'Con'], ['#f59e0b', 'Ex']];
const LEGEND_EDGES = [
  ['#22c55e', '— Enables'], ['#06b6d4', '— Builds On'], ['#8b5cf6', '— Part Of'],
  ['#3b82f6', '⋯ Exemplifies'], ['#ef4444', '-- Challenges'], ['#a855f7', '-- Works Like'], ['#9ca3af', '· Relates To'],
];

export default function GraphControls({
  direction, onChangeDirection, labelMode, onToggleLabelMode, routing, onToggleRouting,
  showMinimap, onToggleMinimap, onZoomIn, onZoomOut, onFit, onExpandAll, onCollapseAll,
}) {
  const [showLegend, setShowLegend] = useState(false);

  return (
    <div className="kgms-bottom-dock-wrap">
      {showLegend && (
        <div className="kgms-legend-popover">
          <div className="kgms-legend-row">
            {LEGEND_NODES.map(([bg, label]) => (
              <span key={label} className="kgms-legend-dot" style={{ background: bg }}>{label}</span>
            ))}
          </div>
          <div className="kgms-legend-row" style={{ gap: 10, fontSize: 10.5 }}>
            {LEGEND_EDGES.map(([color, label]) => <span key={label} style={{ color }}>{label}</span>)}
          </div>
          <div className="txt-10 txt-tert">
            Tip: Hover any card or edge to inspect relations, or drag from a card handle to connect.
          </div>
        </div>
      )}

      <div className="kgms-bottom-dock">
        <div className="kgms-dock-group">
          <button type="button" className={`graph-control-btn${direction === 'DOWN' ? ' active' : ''}`} onClick={() => onChangeDirection('DOWN')} title="Vertical Layered Flow">
            <ArrowDownUp size={14} />
          </button>
          <button type="button" className={`graph-control-btn${direction === 'RIGHT' ? ' active' : ''}`} onClick={() => onChangeDirection('RIGHT')} title="Horizontal Left-to-Right Flow">
            <ArrowRightLeft size={14} />
          </button>
        </div>
        <span className="kgms-dock-sep" />
        <div className="kgms-dock-group">
          <button type="button" className={`kgms-dock-pill-btn${labelMode === 'all' ? ' active' : ''}`} onClick={onToggleLabelMode} title="Switch between Smart Hover/Focus edge labels and All labels">
            <Tag size={12} /><span>{labelMode === 'all' ? 'All Labels' : 'Smart Labels'}</span>
          </button>
          <button type="button" className={`graph-control-btn${routing === 'orthogonal' ? ' active' : ''}`} onClick={onToggleRouting} title={routing === 'orthogonal' ? 'Orthogonal stepped lines (click for curved)' : 'Smooth curves (click for orthogonal steps)'}>
            {routing === 'orthogonal' ? <GitCommitHorizontal size={14} /> : <Spline size={14} />}
          </button>
        </div>
        <span className="kgms-dock-sep" />
        <div className="kgms-dock-group">
          <button type="button" className="graph-control-btn" onClick={onZoomIn} title="Zoom in"><ZoomIn size={14} /></button>
          <button type="button" className="graph-control-btn" onClick={onZoomOut} title="Zoom out"><ZoomOut size={14} /></button>
          <button type="button" className="graph-control-btn" onClick={onFit} title="Fit view"><Maximize size={14} /></button>
        </div>
        <span className="kgms-dock-sep" />
        <div className="kgms-dock-group">
          <button type="button" className="graph-control-btn" onClick={onExpandAll} title="Expand all Topics"><Expand size={14} /></button>
          <button type="button" className="graph-control-btn" onClick={onCollapseAll} title="Collapse all Topics into Summary Cards"><Shrink size={14} /></button>
          <button type="button" className={`graph-control-btn${showMinimap ? ' active' : ''}`} onClick={onToggleMinimap} title="Toggle Minimap"><MapIcon size={14} /></button>
          <button type="button" className={`graph-control-btn${showLegend ? ' active' : ''}`} onClick={() => setShowLegend((v) => !v)} title="Show Color & Predicate Legend"><HelpCircle size={14} /></button>
        </div>
      </div>
    </div>
  );
}
