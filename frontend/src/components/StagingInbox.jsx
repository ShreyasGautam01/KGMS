import { useState, useEffect } from 'react';
import { Check, X, ArrowRight, ArrowLeftRight, Sparkles, Inbox, Filter, Book, Settings, ArrowUp, ArrowDown, Lightbulb, ShieldCheck, ExternalLink, AlertCircle, Clock, RotateCcw, Layers, Trash2 } from 'lucide-react';
import useStagingStore from '../stores/stagingStore';
import useGraphStore from '../stores/graphStore';
import { PREDICATES, CANONICAL_PREDICATES, NODE_TYPES, getPredicateMeta, getVerbalLabel } from '../lib/mockData';
import toast from 'react-hot-toast';
import { isBackendOnline } from '../lib/api';

function ConfidenceIndicator({ confidence }) {
  const percent = Math.round(confidence * 100);
  const level = confidence >= 0.85 ? 'high' : confidence >= 0.7 ? 'medium' : 'low';

  return (
    <div className="confidence">
      <div className="confidence-bar">
        <div
          className={`confidence-bar-fill ${level}`}
          style={{ width: `${percent}%` }}
        />
      </div>
      <span>{percent}%</span>
    </div>
  );
}

function StagingCard({ item }) {
  const {
    approveItem,
    dismissItem,
    updateItem,
    restoreNode,
    focusStagingItem,
    highlightedItemId,
    dismissingId,
    approvingIds,
    errorsById,
  } = useStagingStore();
  const { addMicroBlock, addEdge, loadGraph } = useGraphStore();

  const isDismissing = dismissingId === item.id;
  const isApproving = Boolean(approvingIds?.[item.id]);
  const isHighlighted = highlightedItemId === item.id;
  const itemError = errorsById?.[item.id];
  const dep = item.dependencyStatus || { readiness: 'ready' };
  const [verbalDraft, setVerbalDraft] = useState(
    () => item.data.verbalLabel || getVerbalLabel(item.data.predicate)
  );
  const [rationaleDraft, setRationaleDraft] = useState(
    () => item.data.rationale || ''
  );
  const [isUpdatingEdge, setIsUpdatingEdge] = useState(false);

  useEffect(() => {
    setVerbalDraft(item.data.verbalLabel || getVerbalLabel(item.data.predicate));
    setRationaleDraft(item.data.rationale || '');
  }, [item.data.predicate, item.data.verbalLabel, item.data.rationale]);
  
  // Safely extract fields whether using backend schema or frontend mock data
  const confidence = item.confidence || item.data.confidence || 0.8;
  const isNode = item.type === 'node';
  const nodeType = item.data.type || 'Definition';
  const content = item.data.content || '';
  const title = item.data.title || item.data.id || 'Concept';
  const topicName = item.data.topicName || item.data.parent_topic || 'General';
  
  const sourceLabel = item.data.source?.title || item.data.source?.topicName || item.data.source_id || 'Source Node';
  const targetLabel = item.data.target?.title || item.data.target?.topicName || item.data.target_id || 'Target Node';
  
  const sourceDesc = item.data.source?.content 
    ? `"${item.data.source.content.substring(0, 70)}${item.data.source.content.length > 70 ? '...' : ''}"` 
    : `Node ID: ${item.data.source_id}`;
    
  const targetDesc = item.data.target?.content 
    ? `"${item.data.target.content.substring(0, 70)}${item.data.target.content.length > 70 ? '...' : ''}"` 
    : `Node ID: ${item.data.target_id}`;

  const ICONS = { Book, Settings, ArrowUp, ArrowDown, Lightbulb };
  const typeConfig = NODE_TYPES[nodeType] || NODE_TYPES['Definition'];
  const IconComp = ICONS[typeConfig.icon] || Book;

  const handleApprove = async (includeDependencies = false) => {
    const result = await approveItem(item.id, { includeDependencies });
    if (!result) return;

    if (includeDependencies && result.approvedIds?.length > 1) {
      toast.success(result.message || `Approved ${result.approvedIds.length} linked item(s)`, {
        style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        iconTheme: { primary: '#22c55e', secondary: '#18181b' },
      });
    } else if (isNode) {
      toast.success(`${nodeType} approved`, {
        style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        iconTheme: { primary: '#22c55e', secondary: '#18181b' },
      });
    } else {
      toast.success(`${item.data.predicate || 'Edge'} approved`, {
        style: { background: '#18181b', color: '#fafafa', border: '1px solid rgba(63,63,70,0.5)' },
        iconTheme: { primary: '#22c55e', secondary: '#18181b' },
      });
    }

    if (isBackendOnline()) {
      await loadGraph();
    } else {
      // Mock Fallback
      if (isNode) {
        addMicroBlock({
          id: item.data.id,
          topicId: item.data.topicId,
          type: item.data.type,
          content: item.data.content,
        });
      } else {
        addEdge({
          id: `edge_approved_${Date.now()}`,
          source: item.data.source?.id || item.data.source_id,
          target: item.data.target?.id || item.data.target_id,
          predicate: item.data.predicate,
        });
      }
    }
  };

  const handleDismiss = async () => {
    const res = await dismissItem(item.id);
    if (!res) return;
    const cascaded = (res.dismissedIds?.length || 1) - 1;
    toast(
      cascaded > 0
        ? `Suggestion dismissed (+ ${cascaded} dependent link${cascaded > 1 ? 's' : ''} cleaned up)`
        : 'Suggestion dismissed',
      {
        icon: '🗑️',
        style: { background: '#18181b', color: '#a1a1aa', border: '1px solid rgba(63,63,70,0.5)' },
      }
    );
  };

  return (
    <div
      id={`staging-card-${item.id}`}
      className={`staging-card ${isDismissing ? 'dismissing' : ''} ${isHighlighted ? 'highlight-flash' : ''}`}
    >
      <div className="staging-card-header">
        {isNode ? (
          <span className={`type-badge ${nodeType.toLowerCase()}`} style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: typeConfig.bg, color: typeConfig.color, border: `1px solid ${typeConfig.color}40`, padding: '2px 6px', borderRadius: '4px' }}>
            <IconComp size={12} /> {nodeType}
          </span>
        ) : (
          <span className="type-badge edge">Edge</span>
        )}
        {item.source === 'deep_optimization' && (
          <span className="type-badge deep">
            <Sparkles size={10} /> Deep
          </span>
        )}
        {item.source === 'quick_fix' && (
          <span className="type-badge deep">
            Quick Fix
          </span>
        )}
        {item.source === 'trusted_source' && (
          <span className="type-badge" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(34,197,94,0.12)', color: '#22c55e' }}>
            <ShieldCheck size={10} /> Trusted Source
          </span>
        )}
        {isNode && dep.unlocksCount > 0 && (
          <span
            className="type-badge"
            style={{ background: 'rgba(6, 182, 212, 0.12)', color: '#22d3ee', fontSize: 10 }}
            title={`Approving this concept unlocks ${dep.unlocksCount} waiting connection(s)`}
          >
            Unlocks {dep.unlocksCount} link{dep.unlocksCount > 1 ? 's' : ''}
          </span>
        )}
        <ConfidenceIndicator confidence={confidence} />
      </div>

      {isNode ? (
        <>
          <div className="staging-card-title" style={{ fontWeight: 600, fontSize: 'var(--text-sm)', marginBottom: 'var(--space-1)', color: 'var(--text-primary)' }}>
            {title}
          </div>
          <div className="staging-card-content">{content}</div>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: (item.data.citations?.length > 0 ? '6px' : 'var(--space-3)') }}>
            → {topicName}{item.data.heading ? ` · ${item.data.heading}` : ''}
          </div>
          {item.data.citations?.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 'var(--space-3)' }}>
              {item.data.citations.map((c, idx) => (
                <a
                  key={idx}
                  href={c.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 10,
                    padding: '2px 6px',
                    borderRadius: 4,
                    background: 'rgba(6, 182, 212, 0.1)',
                    color: '#22d3ee',
                    textDecoration: 'none',
                  }}
                  title={`${c.title} (${c.trustTier})`}
                >
                  <ExternalLink size={9} /> {c.domain || c.provider}
                </a>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          {(() => {
            const predMeta = getPredicateMeta(item.data.predicate);
            const activeVerbal = getVerbalLabel(item.data.predicate, item.data.verbalLabel);
            const handleRefine = async (patch) => {
              setIsUpdatingEdge(true);
              await updateItem(item.id, patch);
              setIsUpdatingEdge(false);
            };
            return (
              <>
                <div className="staging-card-edge-path">
                  <span style={{ color: 'var(--text-primary)', fontWeight: 500, fontSize: 'var(--text-xs)' }}>
                    {sourceLabel}
                  </span>
                  <ArrowRight size={12} />
                  <span
                    className="predicate"
                    style={{
                      color: predMeta.color,
                      borderColor: `${predMeta.color}44`,
                      background: `${predMeta.color}14`,
                    }}
                    title={`${item.data.predicate} (${predMeta.category})`}
                  >
                    {activeVerbal}
                  </span>
                  <ArrowRight size={12} />
                  <span style={{ color: 'var(--text-primary)', fontWeight: 500, fontSize: 'var(--text-xs)' }}>
                    {targetLabel}
                  </span>
                </div>
                <div className="staging-card-content" style={{ fontSize: 'var(--text-xs)' }}>
                  <div>
                    <strong style={{ color: 'var(--text-primary)' }}>{sourceLabel}</strong>
                    <span style={{ color: predMeta.color, fontWeight: 600, margin: '0 4px' }}>
                      {activeVerbal} ({item.data.predicate})
                    </span>
                    <strong style={{ color: 'var(--text-primary)' }}>{targetLabel}</strong>
                  </div>
                  {(sourceDesc || targetDesc) && (
                    <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-tertiary)', lineHeight: 1.4 }}>
                      <span>{sourceDesc}</span> → <span>{targetDesc}</span>
                    </div>
                  )}
                </div>
                {item.data.rationale && (
                  <div style={{ fontSize: 11, color: 'var(--text-secondary)', marginBottom: 'var(--space-2)', fontStyle: 'italic' }}>
                    “{item.data.rationale}”
                  </div>
                )}
                {(item.data.normalizedFrom || item.data.needsDirectionReview) && (
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--node-example)',
                      background: 'rgba(245, 158, 11, 0.08)',
                      border: '1px solid rgba(245, 158, 11, 0.25)',
                      borderRadius: 4,
                      padding: '4px 8px',
                      marginBottom: 'var(--space-2)',
                    }}
                  >
                    Normalized from AI predicate <strong>{item.data.normalizedFrom}</strong> →{' '}
                    <strong>{item.data.predicate}</strong>. Verify direction or flip below before approving.
                  </div>
                )}
                {(item.data.upgrades_edge || item.data.description) && (
                  <div
                    style={{
                      fontSize: 11,
                      color: 'var(--accent-cyan)',
                      background: 'rgba(6, 182, 212, 0.08)',
                      border: '1px solid rgba(6, 182, 212, 0.22)',
                      borderRadius: 4,
                      padding: '4px 8px',
                      marginBottom: 'var(--space-2)',
                    }}
                  >
                    {item.data.upgrades_edge
                      ? `Upgrades existing ${item.data.upgrades_edge.predicate} link → ${item.data.predicate}`
                      : item.data.description}
                  </div>
                )}
                {/* Inline Human-in-the-Loop Edge Refinement */}
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'auto 1fr',
                    gap: 6,
                    marginBottom: 'var(--space-2)',
                    padding: '6px 8px',
                    background: 'var(--bg-primary)',
                    borderRadius: 4,
                    border: '1px solid var(--surface-glass-border)',
                  }}
                >
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    disabled={isUpdatingEdge || isApproving}
                    onClick={() => handleRefine({ flip_direction: true })}
                    title="Swap Source and Target direction"
                    style={{ fontSize: 11, padding: '2px 8px' }}
                  >
                    <ArrowLeftRight size={12} /> Flip
                  </button>
                  <select
                    className="query-input"
                    value={item.data.predicate}
                    disabled={isUpdatingEdge || isApproving}
                    onChange={(e) => handleRefine({ predicate: e.target.value })}
                    style={{ fontSize: 11, padding: '3px 6px', height: 26 }}
                  >
                    {CANONICAL_PREDICATES.map((p) => (
                      <option key={p} value={p}>
                        {PREDICATES[p]?.label} ({p})
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    className="query-input"
                    placeholder="Verbal linking phrase..."
                    value={verbalDraft}
                    disabled={isUpdatingEdge || isApproving}
                    onChange={(e) => setVerbalDraft(e.target.value)}
                    onBlur={() => {
                      if (verbalDraft.trim() && verbalDraft.trim() !== activeVerbal) {
                        handleRefine({ verbalLabel: verbalDraft.trim() });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (verbalDraft.trim()) handleRefine({ verbalLabel: verbalDraft.trim() });
                      }
                    }}
                    style={{ gridColumn: '1 / -1', fontSize: 11, padding: '3px 8px', height: 26 }}
                  />
                  <input
                    type="text"
                    className="query-input"
                    placeholder="Why / rationale (optional recall cue)..."
                    value={rationaleDraft}
                    disabled={isUpdatingEdge || isApproving}
                    onChange={(e) => setRationaleDraft(e.target.value)}
                    onBlur={() => {
                      if (rationaleDraft.trim() !== (item.data.rationale || '').trim()) {
                        handleRefine({ rationale: rationaleDraft.trim() });
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        if (rationaleDraft.trim() !== (item.data.rationale || '').trim()) {
                          handleRefine({ rationale: rationaleDraft.trim() });
                        }
                      }
                    }}
                    style={{ gridColumn: '1 / -1', fontSize: 11, padding: '3px 8px', height: 26 }}
                  />
                </div>
              </>
            );
          })()}
        </>
      )}

      {!isNode && dep.readiness === 'waiting_for_nodes' && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 5,
            fontSize: 11,
            color: '#fbbf24',
            background: 'rgba(245, 158, 11, 0.08)',
            border: '1px solid rgba(245, 158, 11, 0.25)',
            borderRadius: 4,
            padding: '6px 8px',
            marginBottom: 'var(--space-2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <Clock size={12} style={{ flexShrink: 0 }} />
            <span>Waiting on staged concept prerequisite(s):</span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(dep.missingPendingNodes || []).map((m) => (
              <button
                key={m.id}
                type="button"
                className="kgms-chip-btn"
                onClick={() => focusStagingItem(m.stagingId)}
                title={`Jump to "${m.title}" concept card above to review & approve first`}
                style={{ color: '#fcd34d', borderColor: 'rgba(245, 158, 11, 0.35)' }}
              >
                ↑ {m.title}
              </button>
            ))}
          </div>
        </div>
      )}

      {!isNode && dep.readiness === 'blocked_missing' && (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 11,
            color: '#fca5a5',
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.28)',
            borderRadius: 4,
            padding: '6px 8px',
            marginBottom: 'var(--space-2)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <AlertCircle size={12} style={{ flexShrink: 0, color: '#ef4444' }} />
            <span>
              Blocked — missing concept{(dep.missingNodes?.length || 0) > 1 ? 's' : ''}:{' '}
              {(dep.missingNodes || []).map((m) => `${m.title}${m.wasDismissed ? ' (dismissed)' : ' (removed)'}`).join(', ')}
            </span>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {(dep.missingNodes || [])
              .filter((m) => m.wasDismissed)
              .map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => restoreNode(m.id)}
                  style={{ fontSize: 11, padding: '2px 8px', borderColor: 'rgba(34, 197, 94, 0.35)', color: '#4ade80' }}
                >
                  <RotateCcw size={11} /> Restore “{m.title}”
                </button>
              ))}
          </div>
        </div>
      )}

      {itemError && (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11,
            color: '#f87171',
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            borderRadius: 4,
            padding: '5px 8px',
            marginBottom: 'var(--space-2)',
          }}
        >
          <AlertCircle size={12} style={{ flexShrink: 0 }} />
          <span>{itemError}</span>
        </div>
      )}

      <div className="staging-card-actions">
        {!isNode && dep.readiness === 'waiting_for_nodes' ? (
          <button
            className="btn btn-success btn-sm"
            onClick={() => handleApprove(true)}
            disabled={isApproving || isDismissing}
            title="Approves the prerequisite staged concept node(s) above and then deploys this edge"
          >
            {isApproving ? <span className="spinner" /> : <Layers size={14} />}
            {isApproving
              ? 'Approving…'
              : `Approve Concept${(dep.missingPendingNodes?.length || 0) > 1 ? 's' : ''} & Link`}
          </button>
        ) : !isNode && dep.readiness === 'blocked_missing' ? (
          <button
            className="btn btn-secondary btn-sm"
            disabled
            title="Restore the dismissed concept above or dismiss this orphaned edge"
          >
            <AlertCircle size={13} /> Needs Concept First
          </button>
        ) : (
          <button
            className="btn btn-success btn-sm"
            onClick={() => handleApprove(false)}
            disabled={isApproving || isDismissing}
            title="Approve this suggestion"
          >
            {isApproving ? <span className="spinner" /> : <Check size={14} />}
            {isApproving ? 'Approving…' : 'Approve'}
          </button>
        )}
        <button
          className="btn btn-danger btn-sm"
          onClick={handleDismiss}
          disabled={isApproving || isDismissing}
          title={!isNode && dep.readiness === 'blocked_missing' ? 'Dismiss this unapprovable orphaned link' : 'Dismiss this suggestion'}
        >
          <X size={14} /> {!isNode && dep.readiness === 'blocked_missing' ? 'Dismiss Orphan' : 'Dismiss'}
        </button>
      </div>
    </div>
  );
}

export default function StagingInbox() {
  const { getPendingItems, getFilterCounts, filter, setFilter, cleanupOrphans } = useStagingStore();
  const pendingItems = getPendingItems();
  const counts = getFilterCounts();
  const waitingCount = pendingItems.filter((i) => i.dependencyStatus?.readiness === 'waiting_for_nodes').length;
  const blockedCount = pendingItems.filter((i) => i.dependencyStatus?.readiness === 'blocked_missing').length;

  const filters = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'nodes', label: 'Sub-Nodes', count: counts.nodes },
    { key: 'edges', label: 'Edges', count: counts.edges },
    { key: 'deep', label: 'Deep', count: counts.deep },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Filter tabs */}
      <div className="filter-tabs">
        {filters.map((f) => (
          <button
            key={f.key}
            className={`filter-tab ${filter === f.key ? 'active' : ''}`}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            {f.count > 0 && (
              <span style={{
                marginLeft: 4,
                fontSize: 10,
                opacity: 0.7,
              }}>
                {f.count}
              </span>
            )}
          </button>
        ))}
      </div>

      {(waitingCount > 0 || blockedCount > 0) && (
        <div
          style={{
            padding: '8px 12px',
            borderBottom: '1px solid var(--surface-glass-border)',
            background: blockedCount > 0 ? 'rgba(239, 68, 68, 0.06)' : 'rgba(6, 182, 212, 0.05)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
            fontSize: 11,
          }}
        >
          {waitingCount > 0 && (
            <div style={{ color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
              <Clock size={12} color="#22d3ee" style={{ flexShrink: 0 }} />
              <span>Ordered so prerequisite concepts appear above their connections ({waitingCount} waiting).</span>
            </div>
          )}
          {blockedCount > 0 && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', color: '#fca5a5' }}>
              <span>{blockedCount} link{blockedCount > 1 ? 's' : ''} point to dismissed/removed concepts.</span>
              <button
                type="button"
                className="btn btn-danger btn-sm"
                onClick={cleanupOrphans}
                style={{ fontSize: 10, padding: '2px 8px' }}
              >
                <Trash2 size={11} /> Clean Up Orphans
              </button>
            </div>
          )}
        </div>
      )}

      {/* Items list */}
      <div style={{ flex: 1, overflowY: 'auto' }}>
        {pendingItems.length === 0 ? (
          <div className="empty-state">
            <Inbox size={40} />
            <p>
              {filter === 'all'
                ? 'No pending suggestions. Create notes and consolidate to see AI-extracted connections here.'
                : `No pending ${filter === 'deep' ? 'deep analysis' : filter} suggestions.`}
            </p>
          </div>
        ) : (
          pendingItems.map((item) => (
            <StagingCard key={item.id} item={item} />
          ))
        )}
      </div>
    </div>
  );
}
