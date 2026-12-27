import { memo } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Focus, Expand, Shrink, Sparkles, BookOpen } from 'lucide-react';
import { NODE_TYPES } from '../lib/mockData';

const SHORT_TAGS = { Definition: 'Def', Feature: 'Feat', Pro: 'Pro', Con: 'Con', Example: 'Ex' };
const POS_MAP = { right: Position.Right, left: Position.Left, top: Position.Top, bottom: Position.Bottom };

export const TopicGroupNode = memo(function TopicGroupNode({ id, data, selected }) {
  const { isExpanded, childCount = 0, isFocusedBoard, isDimmed, label } = data;

  if (!isExpanded) {
    return (
      <div className={`kgms-rf-topic-summary${selected ? ' selected' : ''}${isDimmed ? ' dimmed' : ''}`}>
        <Handle type="target" position={POS_MAP[data.targetPosition] || Position.Top} className="kgms-rf-handle" />
        <div className="kgms-rf-topic-summary-head">
          <BookOpen size={13} style={{ color: '#a78bfa', flexShrink: 0 }} />
          <span className="kgms-rf-topic-title" title={label}>{label}</span>
        </div>
        <div className="kgms-rf-topic-summary-meta">
          <span className="kgms-rf-count-pill">{childCount > 0 ? `${childCount} concepts` : 'Empty note'}</span>
          <button
            type="button"
            className="kgms-rf-mini-btn nodrag nopan"
            onClick={(e) => {
              e.stopPropagation();
              childCount > 0 ? data.onExpandTopic?.(id) : data.onOpenNote?.(label);
            }}
            title={childCount > 0 ? 'Expand topic concepts' : 'Open note in Editor'}
          >
            {childCount > 0 ? <><Expand size={11} /> Expand</> : 'Open Note'}
          </button>
        </div>
        <Handle type="source" position={POS_MAP[data.sourcePosition] || Position.Bottom} className="kgms-rf-handle" />
      </div>
    );
  }

  return (
    <div className={`kgms-rf-topic-frame${selected ? ' selected' : ''}${isFocusedBoard ? ' focused' : ''}${isDimmed ? ' dimmed' : ''}`}>
      <div className="kgms-rf-topic-bar">
        <div className="fx ai-c gap-7 minw-0">
          <span className="kgms-rf-topic-bar-title" title={label}>{label}</span>
          <span className="kgms-rf-count-pill">{data.visibleCount || childCount}</span>
        </div>
        <div className="kgms-rf-topic-actions nodrag nopan">
          {!isFocusedBoard && (
            <button
              type="button"
              className="kgms-rf-mini-btn"
              onClick={(e) => { e.stopPropagation(); data.onFocusTopic?.(id); }}
              title="Open isolated Topic Board"
            >
              <Focus size={11} /> Focus
            </button>
          )}
          <button
            type="button"
            className="kgms-rf-mini-btn"
            onClick={(e) => { e.stopPropagation(); data.onCollapseTopic?.(id); }}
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
  const isHighlighted = Boolean(data.isHighlighted || data.isHovered || data.isFocusRoot);
  const isLinking = Boolean(data.isLinkingSource);
  const isDimmed = Boolean(data.isDimmed && !selected && !isHighlighted && !isLinking);

  return (
    <div
      className={`kgms-rf-card${selected ? ' selected' : ''}${isHighlighted ? ' highlighted' : ''}${isLinking ? ' linking-source' : ''}${isDimmed ? ' dimmed' : ''}`}
      style={{ '--card-accent': meta.color }}
      title={data.label}
    >
      <span className="kgms-rf-card-stripe" />
      <Handle type="target" position={POS_MAP[data.targetPosition] || Position.Top} className="kgms-rf-handle" />
      <div className="kgms-rf-card-top">
        <span className="kgms-rf-type-pill" style={{ color: meta.color, background: meta.bg }}>
          {SHORT_TAGS[typeKey] || typeKey.slice(0, 4)}
        </span>
        <div className="fx ai-c gap-5">
          {data.citations?.length > 0 && <Sparkles size={10} style={{ color: '#4ade80' }} title="Backed by citations" />}
          {data.degree > 0 && <span className="kgms-rf-degree" title={`${data.degree} connections`}>{data.degree}</span>}
        </div>
      </div>
      <div className="kgms-rf-card-title">{data.label}</div>
      <Handle type="source" position={POS_MAP[data.sourcePosition] || Position.Bottom} className="kgms-rf-handle" />
    </div>
  );
});

export const flowNodeTypes = { topicGroup: TopicGroupNode, conceptCard: ConceptCardNode };
