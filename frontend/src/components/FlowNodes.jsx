import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Focus, Expand, Shrink, Sparkles, BookOpen } from 'lucide-react';
import { NODE_TYPES } from '../lib/mockData';

const SHORT_TYPE_TAG = {
  Definition: 'Def',
  Feature: 'Feat',
  Pro: 'Pro',
  Con: 'Con',
  Example: 'Ex',
};

function getHandlePositions(sourcePos, targetPos) {
  const toPos = (val, fallback) => {
    if (val === 'right') return Position.Right;
    if (val === 'left') return Position.Left;
    if (val === 'top') return Position.Top;
    if (val === 'bottom') return Position.Bottom;
    return fallback;
  };
  return {
    source: toPos(sourcePos, Position.Bottom),
    target: toPos(targetPos, Position.Top),
  };
}

export const TopicGroupNode = memo(function TopicGroupNode({ id, data, selected }) {
  const isExpanded = Boolean(data.isExpanded);
  const childCount = data.childCount || 0;
  const isFocusedBoard = Boolean(data.isFocusedBoard);
  const isDimmed = Boolean(data.isDimmed);
  const handles = getHandlePositions(data.sourcePosition, data.targetPosition);

  if (!isExpanded) {
    return (
      <div
        className={`kgms-rf-topic-summary${selected ? ' selected' : ''}${isDimmed ? ' dimmed' : ''}`}
      >
        <Handle type="target" position={handles.target} className="kgms-rf-handle" />
        <div className="kgms-rf-topic-summary-head">
          <BookOpen size={13} style={{ color: '#a78bfa', flexShrink: 0 }} />
          <span className="kgms-rf-topic-title" title={data.label}>
            {data.label}
          </span>
        </div>
        <div className="kgms-rf-topic-summary-meta">
          <span className="kgms-rf-count-pill">
            {childCount > 0 ? `${childCount} concepts` : 'Empty note'}
          </span>
          {childCount > 0 ? (
            <button
              type="button"
              className="kgms-rf-mini-btn nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                data.onExpandTopic?.(id);
              }}
              title="Expand topic concepts"
            >
              <Expand size={11} /> Expand
            </button>
          ) : (
            <button
              type="button"
              className="kgms-rf-mini-btn nodrag nopan"
              onClick={(e) => {
                e.stopPropagation();
                data.onOpenNote?.(data.label);
              }}
              title="Open note in Editor"
            >
              Open Note
            </button>
          )}
        </div>
        <Handle type="source" position={handles.source} className="kgms-rf-handle" />
      </div>
    );
  }

  return (
    <div
      className={`kgms-rf-topic-frame${selected ? ' selected' : ''}${isFocusedBoard ? ' focused' : ''}${
        isDimmed ? ' dimmed' : ''
      }`}
    >
      <div className="kgms-rf-topic-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
          <span className="kgms-rf-topic-bar-title" title={data.label}>
            {data.label}
          </span>
          <span className="kgms-rf-count-pill">{data.visibleCount || childCount}</span>
        </div>
        <div className="kgms-rf-topic-actions nodrag nopan">
          {!isFocusedBoard && (
            <button
              type="button"
              className="kgms-rf-mini-btn"
              onClick={(e) => {
                e.stopPropagation();
                data.onFocusTopic?.(id);
              }}
              title="Open isolated Topic Board"
            >
              <Focus size={11} /> Focus
            </button>
          )}
          <button
            type="button"
            className="kgms-rf-mini-btn"
            onClick={(e) => {
              e.stopPropagation();
              data.onCollapseTopic?.(id);
            }}
            title="Collapse into summary card"
          >
            <Shrink size={11} />
          </button>
        </div>
      </div>
    </div>
  );
});

export const ConceptCardNode = memo(function ConceptCardNode({ data, selected }) {
  const typeKey = data.type || 'Definition';
  const meta = NODE_TYPES[typeKey] || NODE_TYPES.Definition;
  const tag = SHORT_TYPE_TAG[typeKey] || typeKey.slice(0, 4);
  const handles = getHandlePositions(data.sourcePosition, data.targetPosition);

  const isHighlighted = Boolean(data.isHighlighted || data.isHovered || data.isFocusRoot);
  const isLinkingSource = Boolean(data.isLinkingSource);
  const isDimmed = Boolean(data.isDimmed && !selected && !isHighlighted && !isLinkingSource);

  return (
    <div
      className={`kgms-rf-card${selected ? ' selected' : ''}${isHighlighted ? ' highlighted' : ''}${
        isLinkingSource ? ' linking-source' : ''
      }${isDimmed ? ' dimmed' : ''}`}
      style={{ '--card-accent': meta.color }}
      title={data.label}
    >
      <span className="kgms-rf-card-stripe" />
      <Handle type="target" position={handles.target} className="kgms-rf-handle" />
      <div className="kgms-rf-card-top">
        <span
          className="kgms-rf-type-pill"
          style={{ color: meta.color, background: meta.bg }}
        >
          {tag}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          {(data.citations?.length || 0) > 0 && (
            <Sparkles size={10} style={{ color: '#4ade80' }} title="Backed by citations" />
          )}
          {data.degree > 0 && (
            <span className="kgms-rf-degree" title={`${data.degree} connections`}>
              {data.degree}
            </span>
          )}
        </div>
      </div>
      <div className="kgms-rf-card-title">{data.label}</div>
      <Handle type="source" position={handles.source} className="kgms-rf-handle" />
    </div>
  );
});

export const flowNodeTypes = {
  topicGroup: TopicGroupNode,
  conceptCard: ConceptCardNode,
};
