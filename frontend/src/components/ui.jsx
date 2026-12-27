import { Book, Settings, ArrowUp, ArrowDown, Lightbulb, X, ArrowRight, Link as LinkIcon, Edit3, ExternalLink, ShieldCheck } from 'lucide-react';
import { NODE_TYPES, CANONICAL_PREDICATES, PREDICATES, getVerbalLabel, getInverseVerbalLabel } from '../lib/mockData';

export const NODE_TYPE_ICONS = { Book, Settings, ArrowUp, ArrowDown, Lightbulb };
export const DARK_TOAST_STYLE = { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' };

export function TypeBadge({ type = 'Definition', size = 12, className = '', style }) {
  const cfg = NODE_TYPES[type] || NODE_TYPES.Definition;
  const Icon = NODE_TYPE_ICONS[cfg.icon] || Book;
  return (
    <span
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        fontSize: 11,
        fontWeight: 600,
        padding: '2px 8px',
        borderRadius: 4,
        color: cfg.color,
        background: cfg.bg,
        border: `1px solid ${cfg.color}40`,
        ...style,
      }}
    >
      <Icon size={size} /> {type}
    </span>
  );
}

export function PredicateSelect({ value, onChange, format = 'key', includeAny = false, className = 'query-input', style, ...rest }) {
  const labelFor = (p) => {
    const m = PREDICATES[p];
    if (format === 'verbal') return `${m?.label || p} (${m?.verbal || p})`;
    if (format === 'full') return `${m?.label || p} (${p}) — ${m?.category || ''}`;
    if (format === 'label') return m?.label || p;
    return `${m?.label || p} (${p})`;
  };
  return (
    <select className={className} style={style} value={value} onChange={onChange} {...rest}>
      {includeAny && <option value="">Any predicate</option>}
      {CANONICAL_PREDICATES.map((p) => (
        <option key={p} value={p}>{labelFor(p)}</option>
      ))}
    </select>
  );
}

export function Modal({ open, onClose, maxWidth, cardStyle, title, children }) {
  if (!open) return null;
  return (
    <div className="kgms-modal-backdrop" onClick={onClose}>
      <div
        className="kgms-modal-card"
        style={{ ...(maxWidth ? { maxWidth } : {}), ...cardStyle }}
        onClick={(e) => e.stopPropagation()}
      >
        {title && (
          <div className="kgms-modal-header">
            {typeof title === 'string' ? (
              <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-primary)' }}>{title}</span>
            ) : title}
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} title="Close (Esc)">
              <X size={15} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function CitationChips({ citations, variant = 'green', style }) {
  if (!citations?.length) return null;
  const isCyan = variant === 'cyan';
  return (
    <div className="fx fx-wrap gap-6" style={style}>
      {citations.map((c, idx) => (
        <a
          key={idx}
          href={c.url}
          target="_blank"
          rel="noopener noreferrer"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            fontSize: isCyan ? 10 : 11,
            padding: isCyan ? '2px 6px' : '2px 8px',
            borderRadius: 4,
            background: isCyan ? 'rgba(6, 182, 212, 0.1)' : 'rgba(34, 197, 94, 0.1)',
            color: isCyan ? '#22d3ee' : '#4ade80',
            border: isCyan ? 'none' : '1px solid rgba(34, 197, 94, 0.25)',
            textDecoration: 'none',
          }}
          title={`${c.title} (${c.trustTier})`}
        >
          {!isCyan && <ShieldCheck size={11} />}
          {isCyan && <ExternalLink size={9} />}
          <span>{c.domain || c.provider}</span>
          {!isCyan && <ExternalLink size={10} />}
        </a>
      ))}
    </div>
  );
}

export function EdgeRelationRow({
  edge,
  direction = 'out',
  peerLabel,
  crossTopicName,
  selectedTitle,
  onJump,
  onEdit,
  onRemove,
  compact = false,
}) {
  const pred = edge.label || edge.predicate;
  const color = PREDICATES[pred]?.color || (compact ? 'var(--accent-violet)' : PREDICATES.RELATES_TO.color);
  const text = direction === 'out' ? getVerbalLabel(pred, edge.verbalLabel) : getInverseVerbalLabel(pred);
  const fallbackTip = direction === 'in' && selectedTitle ? `${peerLabel} ${getVerbalLabel(pred, edge.verbalLabel)} ${selectedTitle}` : pred;

  if (compact) {
    return (
      <div className="kgms-inspector-edge" title={edge.rationale || fallbackTip}>
        <span style={{ color, fontWeight: 600, fontSize: 11 }}>{text}</span>
        <ArrowRight size={11} style={{ opacity: 0.6, flexShrink: 0 }} />
        <button type="button" className="kgms-link-jump" onClick={onJump}>{peerLabel}</button>
        {onEdit && (
          <button type="button" className="kgms-edge-remove" onClick={onEdit} title="Edit relationship" style={{ marginRight: 2 }}>
            <Edit3 size={11} />
          </button>
        )}
        {onRemove && (
          <button type="button" className="kgms-edge-remove" onClick={onRemove} title="Remove connection" style={{ marginLeft: 0 }}>
            <X size={11} />
          </button>
        )}
      </div>
    );
  }

  return (
    <div title={edge.rationale || pred} style={{ display: 'flex', alignItems: 'center', fontSize: 'var(--text-xs)', padding: '3px 0', color: 'var(--text-secondary)' }}>
      <LinkIcon size={11} style={{ marginRight: 8, opacity: 0.5 }} />
      <span style={{ color, fontWeight: 600, marginRight: 6 }}>{text}</span>
      <ArrowRight size={10} style={{ marginRight: 6, opacity: 0.5 }} />
      <span style={{ color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: 280 }}>{peerLabel}</span>
      {crossTopicName && <span style={{ marginLeft: 6, fontSize: 10, color: 'var(--accent-cyan)' }}>({crossTopicName})</span>}
    </div>
  );
}
