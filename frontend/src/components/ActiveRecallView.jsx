import { useState, useMemo, useEffect, useCallback } from 'react';
import { Brain, RotateCcw, Eye, CheckCircle2, RefreshCw, ArrowRight, Edit3, Sparkles, BookOpen, Clock, ShieldCheck, AlertCircle } from 'lucide-react';
import useGraphStore from '../stores/graphStore';
import { NODE_TYPES, PREDICATES, getVerbalLabel } from '../lib/mockData';
import { isStubContent } from '../lib/textUtils';

const isDueNow = (node) => !node?.nextReviewAt || new Date(node.nextReviewAt).getTime() <= Date.now();

function buildDeck(nodes, edges, topicFilter, dueOnly) {
  const isTopic = (n) => n.data.type === 'Topic' || n.data.type === 'topic';
  const topicMap = new Map(nodes.filter(isTopic).map((n) => [n.data.id, n.data]));
  const blocks = nodes.filter((n) => !isTopic(n)).map((n) => n.data);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const scoped = topicFilter === 'all' ? blocks : blocks.filter((b) => b.parent === topicFilter);
  const skippedStubs = scoped.filter((b) => isStubContent(b.content));
  const filtered = scoped.filter((b) => !isStubContent(b.content) && (!dueOnly || isDueNow(b))).sort((a, b) => (a.intervalDays || 0) - (b.intervalDays || 0));

  const conceptCards = filtered.map((b) => {
    const cnt = edges.filter((e) => e.data.source === b.id || e.data.target === b.id).length;
    return {
      key: `concept:${b.id}`, kind: 'concept', topic: b.parent || 'General', type: b.type || 'Definition', title: b.label,
      answer: b.content || b.label, intervalDays: b.intervalDays || 0, reviewCount: b.reviewCount || 0,
      hint: cnt > 0 ? `${cnt} connection${cnt > 1 ? 's' : ''} in graph` : 'Isolated concept — try linking it after review', nodeData: b,
    };
  });

  const blockIds = new Set(filtered.map((b) => b.id));
  const relationCards = edges
    .filter((e) => (topicFilter === 'all' && !dueOnly) || blockIds.has(e.data.source) || blockIds.has(e.data.target) || (!dueOnly && (e.data.source === topicFilter || e.data.target === topicFilter)))
    .map((e) => {
      const src = blockMap.get(e.data.source) || topicMap.get(e.data.source), tgt = blockMap.get(e.data.target) || topicMap.get(e.data.target);
      const pred = e.data.label || e.data.predicate || 'RELATES_TO';
      return {
        key: `edge:${e.data.id}`, kind: 'relation', sourceLabel: src?.label || e.data.source, sourceContent: src?.content || '',
        sourceTopic: src?.parent || (topicMap.has(e.data.source) ? e.data.source : ''), targetLabel: tgt?.label || e.data.target, targetContent: tgt?.content || '',
        targetTopic: tgt?.parent || (topicMap.has(e.data.target) ? e.data.target : ''), predicate: pred,
        verbalLabel: getVerbalLabel(pred, e.data.verbalLabel), rationale: e.data.rationale || '', nodeData: src || tgt,
      };
    });

  const deck = [];
  for (let i = 0; i < Math.max(conceptCards.length, relationCards.length); i++) {
    if (i < conceptCards.length) deck.push(conceptCards[i]);
    if (i < relationCards.length) deck.push(relationCards[i]);
  }
  return { deck, skippedStubs };
}

export default function ActiveRecallView() {
  const { getAllElements, setSelectedNode, openCommandModal, openTrustedModal, reviewNode, topics, microBlocks, edges: graphEdges, backendElements, recallTopicFilter, setRecallTopicFilter } = useGraphStore();
  const [topicFilter, setTopicFilter] = useState(recallTopicFilter || 'all');
  const [studyScope, setStudyScope] = useState('due');
  const [revealed, setRevealed] = useState(false);
  const [userAttempt, setUserAttempt] = useState('');
  const [queue, setQueue] = useState([]);
  const [masteredCount, setMasteredCount] = useState(0);
  const [reviewCount, setReviewCount] = useState(0);

  useEffect(() => { if (recallTopicFilter) setTopicFilter(recallTopicFilter); }, [recallTopicFilter]);

  const { topicOptions, dueDeck, allDeck, skippedStubs } = useMemo(() => {
    const { nodes, edges } = getAllElements();
    return {
      topicOptions: nodes.filter((n) => n.data.type === 'Topic' || n.data.type === 'topic').map((n) => n.data),
      dueDeck: buildDeck(nodes, edges, topicFilter, true).deck,
      ...(() => { const r = buildDeck(nodes, edges, topicFilter, false); return { allDeck: r.deck, skippedStubs: r.skippedStubs }; })(),
    };
  }, [getAllElements, topicFilter, topics, microBlocks, graphEdges, backendElements]);

  const activeDeck = studyScope === 'due' ? dueDeck : allDeck;
  const dueConceptsCount = dueDeck.filter((c) => c.kind === 'concept').length;
  const dueRelationsCount = dueDeck.filter((c) => c.kind === 'relation').length;

  const resetWithDeck = useCallback((d) => { setQueue(d); setRevealed(false); setUserAttempt(''); setMasteredCount(0); setReviewCount(0); }, []);
  useEffect(() => { resetWithDeck(activeDeck); }, [topicFilter, studyScope]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!queue.length && !masteredCount && !reviewCount && activeDeck.length) setQueue(activeDeck); }, [activeDeck, queue.length, masteredCount, reviewCount]);

  const currentCard = queue[0] || null;

  const handleGrade = useCallback(async (knewIt) => {
    if (!currentCard) return;
    setRevealed(false); setUserAttempt('');
    if (currentCard.kind === 'concept' && currentCard.nodeData?.id) await reviewNode(currentCard.nodeData.id, knewIt);
    if (knewIt) {
      setMasteredCount((c) => c + 1);
      setQueue((p) => p.slice(1));
    } else {
      setReviewCount((c) => c + 1);
      setQueue((p) => { const rest = p.slice(1); rest.splice(Math.min(2, rest.length), 0, currentCard); return [...rest]; });
    }
  }, [currentCard, reviewNode]);

  if (!allDeck.length) {
    return (
      <div className="empty-state f1">
        <Brain size={44} />
        <p style={{ maxWidth: 400 }}>
          {skippedStubs.length
            ? `Skipped ${skippedStubs.length} unelaborated concept stub(s) (${skippedStubs.map((s) => s.label).join(', ')}). Elaborate them first to unlock Active Recall.`
            : 'No concepts in this view yet. Consolidate a note or press Ctrl+K to add concepts for Active Recall practice.'}
        </p>
        {skippedStubs.length ? (
          <button className="btn btn-primary btn-sm" onClick={() => openTrustedModal({ topicTitle: skippedStubs[0].parent || skippedStubs[0].label, headings: skippedStubs.map((s) => s.label) })}><ShieldCheck size={14} /> Research &amp; Elaborate Stubs</button>
        ) : (
          <button className="btn btn-primary btn-sm" onClick={() => openCommandModal({ mode: 'node' })}><Sparkles size={14} /> Add First Concept</button>
        )}
      </div>
    );
  }

  return (
    <div className="fx-col f1" style={{ overflowY: 'auto', padding: 'var(--space-6)', gap: 'var(--space-5)' }}>
      {skippedStubs.length > 0 && (
        <div className="fx jc-sb ai-c fx-wrap gap-8" style={{ padding: '8px 12px', borderRadius: 'var(--radius-sm)', background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.28)', fontSize: 12, color: 'var(--text-secondary)' }}>
          <div className="fx ai-c gap-6"><AlertCircle size={14} color="var(--node-example)" /><span>Hidden <strong>{skippedStubs.length}</strong> stub concept(s) needing elaboration: {skippedStubs.slice(0, 3).map((s) => s.label).join(', ')}</span></div>
          <button type="button" className="btn btn-secondary btn-sm btn-green-outline" onClick={() => openTrustedModal({ topicTitle: skippedStubs[0].parent || skippedStubs[0].label, headings: skippedStubs.map((s) => s.label) })} style={{ fontSize: 11 }}><ShieldCheck size={12} /> Research &amp; Elaborate</button>
        </div>
      )}

      <div className="fx jc-sb ai-c fx-wrap gap-12" style={{ borderBottom: '1px solid var(--surface-glass-border)', paddingBottom: 'var(--space-4)' }}>
        <div>
          <h2 className="fx ai-c gap-8" style={{ fontSize: 'var(--text-xl)', color: 'var(--text-primary)' }}><Brain size={20} color="var(--accent-cyan)" /> Active Recall Study</h2>
          <p className="txt-tert" style={{ fontSize: 'var(--text-sm)', marginTop: 4 }}>SM-2 spaced repetition + interleaved synthesis ({dueConceptsCount} due concept{dueConceptsCount === 1 ? '' : 's'}, {dueRelationsCount} relation{dueRelationsCount === 1 ? '' : 's'}).</p>
        </div>
        <div className="fx ai-c fx-wrap gap-8">
          <div className="fx" style={{ background: 'var(--bg-elevated)', borderRadius: 'var(--radius-sm)', padding: 2, border: '1px solid var(--surface-glass-border)' }}>
            {[['due', `Due Queue (${studyScope === 'due' ? Math.max(dueDeck.length, queue.length) : dueDeck.length})`], ['all', `All Cards (${allDeck.length})`]].map(([k, lbl]) => (
              <button key={k} className="btn btn-ghost btn-sm" onClick={() => setStudyScope(k)} style={{ padding: '3px 9px', fontSize: 11, background: studyScope === k ? 'var(--bg-hover)' : 'transparent', color: studyScope === k ? 'var(--text-primary)' : 'var(--text-tertiary)' }}>{lbl}</button>
            ))}
          </div>
          <select className="sort-select" value={topicFilter} onChange={(e) => { setTopicFilter(e.target.value); setRecallTopicFilter(e.target.value); }} style={{ padding: '6px 10px' }}>
            <option value="all">All Topics ({topicOptions.length})</option>
            {topicOptions.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button className="btn btn-ghost btn-sm" onClick={() => resetWithDeck(activeDeck)} title="Restart study session"><RotateCcw size={13} /> Reset</button>
        </div>
      </div>

      <div className="fx ai-c" style={{ gap: 'var(--space-4)', fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
        <span>Remaining: <strong>{queue.length}</strong></span>
        <span style={{ color: 'var(--node-pro)' }}>Recalled: <strong>{masteredCount}</strong></span>
        <span style={{ color: 'var(--node-example)' }}>Re-queued: <strong>{reviewCount}</strong></span>
      </div>

      {!currentCard ? (
        <div style={{ margin: 'var(--space-6) auto', maxWidth: 540, width: '100%', padding: 'var(--space-6)', background: 'var(--bg-elevated)', border: '1px solid var(--surface-glass-border)', borderRadius: 'var(--radius-lg)', textAlign: 'center' }}>
          <CheckCircle2 size={40} color="var(--node-pro)" style={{ marginBottom: 'var(--space-3)' }} />
          <h3 style={{ fontSize: 'var(--text-lg)', color: 'var(--text-primary)', marginBottom: 'var(--space-2)' }}>{studyScope === 'due' && masteredCount === 0 ? 'All Due Concepts Caught Up!' : 'Session Complete!'}</h3>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: 'var(--space-4)' }}>
            {studyScope === 'due' && masteredCount === 0 ? 'No concepts are due for review right now. Switch to All Cards for extra practice.' : `You recalled ${masteredCount} card${masteredCount === 1 ? '' : 's'} (${reviewCount} re-queued). Next intervals saved to Neo4j.`}
          </p>
          <div className="fx gap-8" style={{ justifyContent: 'center' }}>
            {studyScope === 'due' && <button className="btn btn-secondary btn-sm" onClick={() => setStudyScope('all')}>Practice All Cards ({allDeck.length})</button>}
            <button className="btn btn-primary btn-sm" onClick={() => resetWithDeck(activeDeck)}><RotateCcw size={14} /> Restart</button>
          </div>
        </div>
      ) : (
        <div className="fx-col" style={{ margin: '0 auto', maxWidth: 640, width: '100%', background: 'var(--bg-elevated)', border: '1px solid var(--surface-glass-border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-6)', gap: 'var(--space-4)', boxShadow: 'var(--shadow-md)' }}>
          {currentCard.kind === 'concept' ? (
            <>
              <div className="fx jc-sb ai-c fx-wrap gap-8">
                <span className="fx ai-c gap-5" style={{ fontSize: 11, color: 'var(--accent-cyan)', fontWeight: 600 }}><BookOpen size={12} /> {currentCard.topic}</span>
                <div className="fx ai-c gap-8">
                  {currentCard.intervalDays > 0 && <span className="fx ai-c txt-10 txt-tert" style={{ gap: 3 }}><Clock size={10} /> Interval: {currentCard.intervalDays}d</span>}
                  <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 4, color: (NODE_TYPES[currentCard.type] || NODE_TYPES.Definition).color, background: (NODE_TYPES[currentCard.type] || NODE_TYPES.Definition).bg }}>{currentCard.type}</span>
                </div>
              </div>
              <div>
                <div className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 4 }}>Explain this concept in your own words:</div>
                <h3 style={{ fontSize: 'var(--text-xl)', color: 'var(--text-primary)' }}>{currentCard.title}</h3>
              </div>
              <textarea rows={3} className="query-input" placeholder="Type your recall attempt (optional — active effort strengthens memory)..." value={userAttempt} onChange={(e) => setUserAttempt(e.target.value)} />
              {!revealed ? (
                <div className="fx jc-sb ai-c"><span className="txt-tert" style={{ fontSize: 11 }}>{currentCard.hint}</span><button className="btn btn-primary btn-sm" onClick={() => setRevealed(true)}><Eye size={14} /> Reveal Answer</button></div>
              ) : (
                <div className="fx-col gap-12" style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-4)' }}>
                  <div style={{ padding: 'var(--space-3)', background: 'var(--bg-primary)', borderRadius: 'var(--radius-sm)', color: 'var(--text-primary)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>{currentCard.answer}</div>
                  <div className="fx jc-sb ai-c fx-wrap gap-8">
                    <button className="btn btn-ghost btn-sm" onClick={() => setSelectedNode(currentCard.nodeData)}><Edit3 size={13} /> Refine / Inspect</button>
                    <div className="fx gap-8">
                      <button className="btn btn-secondary btn-sm" onClick={() => handleGrade(false)}><RefreshCw size={13} /> Needs Review</button>
                      <button className="btn btn-success btn-sm" onClick={() => handleGrade(true)}><CheckCircle2 size={13} /> Got It</button>
                    </div>
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="fx jc-sb ai-c">
                <span style={{ fontSize: 11, color: 'var(--accent-violet)', fontWeight: 600 }}>Relational Synthesis Prompt</span>
                {currentCard.sourceTopic && currentCard.targetTopic && currentCard.sourceTopic !== currentCard.targetTopic && <span style={{ fontSize: 11, color: 'var(--accent-cyan)' }}>Cross-Topic Bridge</span>}
              </div>
              <div className="txt-tert" style={{ fontSize: 'var(--text-xs)' }}>How does the first concept connect to the second? Recall the relationship type and reasoning:</div>
              <div className="fx ai-c fx-wrap gap-12" style={{ padding: 'var(--space-3)', background: 'var(--bg-primary)', borderRadius: 'var(--radius-md)' }}>
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{currentCard.sourceLabel}</span>
                <ArrowRight size={14} color="var(--text-tertiary)" />
                <span style={{ padding: '2px 10px', borderRadius: 999, fontSize: 11, fontWeight: 700, background: 'var(--bg-elevated)', border: '1px dashed var(--surface-glass-border)', color: revealed ? (PREDICATES[currentCard.predicate]?.color || 'var(--accent-violet)') : 'var(--text-tertiary)' }}>
                  {revealed ? `${currentCard.verbalLabel} (${currentCard.predicate})` : '? ? ?'}
                </span>
                <ArrowRight size={14} color="var(--text-tertiary)" />
                <span style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{currentCard.targetLabel}</span>
              </div>
              <textarea rows={2} className="query-input" placeholder="Explain why these two concepts are linked..." value={userAttempt} onChange={(e) => setUserAttempt(e.target.value)} />
              {!revealed ? (
                <div className="fx" style={{ justifyContent: 'flex-end' }}><button className="btn btn-primary btn-sm" onClick={() => setRevealed(true)}><Eye size={14} /> Reveal Connection</button></div>
              ) : (
                <div className="fx-col gap-12" style={{ borderTop: '1px solid var(--surface-glass-border)', paddingTop: 'var(--space-4)' }}>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-primary)', padding: '6px 10px', background: 'var(--bg-primary)', borderRadius: 4 }}>
                    <strong>Proposition:</strong> {currentCard.sourceLabel} <span style={{ color: PREDICATES[currentCard.predicate]?.color || 'var(--accent-violet)', fontWeight: 600 }}>{currentCard.verbalLabel}</span> {currentCard.targetLabel}.
                    {currentCard.rationale && <div style={{ marginTop: 4, color: 'var(--text-secondary)', fontStyle: 'italic' }}>{currentCard.rationale}</div>}
                  </div>
                  <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                    {currentCard.sourceContent && <div><strong>{currentCard.sourceLabel}:</strong> {currentCard.sourceContent}</div>}
                    {currentCard.targetContent && <div style={{ marginTop: 4 }}><strong>{currentCard.targetLabel}:</strong> {currentCard.targetContent}</div>}
                  </div>
                  <div className="fx gap-8" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => handleGrade(false)}><RefreshCw size={13} /> Needs Review</button>
                    <button className="btn btn-success btn-sm" onClick={() => handleGrade(true)}><CheckCircle2 size={13} /> Got It</button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
