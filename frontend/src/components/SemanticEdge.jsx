import { memo } from 'react';
import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath } from '@xyflow/react';
import { getPredicateMeta, getVerbalLabel } from '../lib/mockData';

function SemanticEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data = {},
  selected,
  markerEnd,
}) {
  const predicate = (data.predicate || 'RELATES_TO').toUpperCase();
  const meta = getPredicateMeta(predicate);
  const verbal = getVerbalLabel(predicate, data.verbalLabel);

  const routing = data.routing || 'bezier';
  const [edgePath, labelX, labelY] =
    routing === 'orthogonal'
      ? getSmoothStepPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          borderRadius: 14,
          offset: 24,
        })
      : getBezierPath({
          sourceX,
          sourceY,
          sourcePosition,
          targetX,
          targetY,
          targetPosition,
          curvature: 0.25,
        });

  const isWeak = predicate === 'RELATES_TO';
  const isActive = Boolean(selected || data.isHovered || data.isConnectedHighlight);
  const isDimmed = Boolean(data.isDimmed && !isActive);

  let strokeDasharray;
  if (meta.style === 'dashed') strokeDasharray = '6 4';
  else if (meta.style === 'dotted') strokeDasharray = '2.5 4';

  const opacity = isActive
    ? 1
    : isDimmed
    ? 0.08
    : isWeak
    ? 0.2
    : 0.56;

  const strokeWidth = isActive ? 2.4 : isWeak ? 1.15 : 1.65;
  const strokeColor = isWeak && !isActive ? '#71717a' : meta.color;

  const showLabel = Boolean(
    isActive || (data.labelMode === 'all' && (!isWeak || data.isConnectedHighlight))
  );

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={18}
        style={{
          stroke: strokeColor,
          strokeWidth,
          strokeDasharray,
          opacity,
          transition: 'opacity 140ms ease, stroke-width 140ms ease',
        }}
      />
      {showLabel && (
        <EdgeLabelRenderer>
          <div
            className={`kgms-edge-pill${isActive ? ' active' : ''}`}
            style={{
              position: 'absolute',
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              pointerEvents: 'none',
              borderColor: isActive ? meta.color : 'rgba(255,255,255,0.12)',
              zIndex: isActive ? 1000 : 20,
            }}
          >
            <span className="kgms-edge-pill-dot" style={{ background: meta.color }} />
            <span>{verbal}</span>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
}

export default memo(SemanticEdgeComponent);
