import { useState, useCallback } from 'react';
import { Search, ChevronRight, Clock, Sparkles, Filter, Compass, X } from 'lucide-react';
import toast from 'react-hot-toast';
import * as api from '../lib/api';
import { apiDetail } from '../lib/api';
import { mockQueryResults, NODE_TYPES, getVerbalLabel } from '../lib/mockData';
import useGraphStore from '../stores/graphStore';
import { PredicateSelect } from './ui';

const SOURCE_TYPES = Object.keys(NODE_TYPES);
const RECENT_KEY = 'kgms_recent_queries_v1';
const loadRecent = () => {
  try {
    const p = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(p) ? p.slice(0, 6) : [];
  } catch { return []; }
};
const getNodeTypeBadge = (id) => (['_def_', '_feat_', '_pro_', '_con_', '_ex_'].reduce((acc, k, i) => (id.includes(k) ? ['definition', 'feature', 'pro', 'con', 'example'][i] : acc), 'definition'));

function formatQueryResponse(res) {
  const nodesById = new Map((res.nodes || []).map((n) => [n.data.id, n.data]));
  const edges = res.edges || [];
  if (edges.length > 0) {
    return edges.map((e) => {
      const src = nodesById.get(e.data.source), tgt = nodesById.get(e.data.target);
      const scores = [src?.score, tgt?.score].filter((s) => typeof s === 'number');
      return {
        nodes: [e.data.source, e.data.target], edgeIds: [e.data.id],
        edge: getVerbalLabel(e.data.label || e.data.predicate, e.data.verbalLabel),
        score: scores.length ? Math.round(Math.max(...scores) * 100) : null,
        nodeLabels: [src?.label || e.data.source, tgt?.label || e.data.target],
        description: e.data.rationale || [src?.content, tgt?.content].filter(Boolean).join(' → ') || 'Connected concepts',
      };
    });
  }
  return (res.nodes || []).map((n) => ({
    nodes: [n.data.id], edgeIds: [], edge: n.data.type || 'RESULT',
    score: typeof n.data.score === 'number' ? Math.round(n.data.score * 100) : null,
    nodeLabels: [n.data.label || n.data.id], description: n.data.content || n.data.label || '',
  }));
}

export default function QueryPanel() {
  const [activeTab, setActiveTab] = useState('semantic');
  const [semanticQuery, setSemanticQuery] = useState('');
  const [naturalQuery, setNaturalQuery] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [predicate, setPredicate] = useState('');
  const [targetType, setTargetType] = useState('');
  const [resultsByTab, setResultsByTab] = useState({ semantic: null, natural: null, structured: null });
  const [naturalCypher, setNaturalCypher] = useState('');
  const [recentQueries, setRecentQueries] = useState(loadRecent);
  const [isSearching, setIsSearching] = useState(false);

  const { highlightQueryResult, focusNodeInGraph, clearHighlights, expandAll } = useGraphStore();
  const results = resultsByTab[activeTab];
  const nlQuery = activeTab === 'semantic' ? semanticQuery : naturalQuery;
  const setNlQuery = activeTab === 'semantic' ? setSemanticQuery : setNaturalQuery;

  const setTabResults = useCallback((tab, paths, cypher = '') => {
    setResultsByTab((p) => ({ ...p, [tab]: paths }));
    if (tab === 'natural') setNaturalCypher(cypher || '');
  }, []);

  const addRecentQuery = useCallback((entry) => {
    setRecentQueries((prev) => {
      const next = [entry, ...prev.filter((q) => {
        const item = typeof q === 'string' ? { mode: 'semantic', query: q } : q;
        return !(item.mode === entry.mode && item.query === entry.query);
      })].slice(0, 6);
      try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  const runSearch = useCallback(async (tab, queryStr, recentLabel, apiCall, offlineFallback) => {
    setIsSearching(true);
    addRecentQuery({ mode: tab, query: queryStr, label: recentLabel || queryStr });
    if (api.isBackendOnline()) {
      try {
        const res = await apiCall();
        if (res) {
          setTabResults(tab, formatQueryResponse(res), res.cypher || '');
          expandAll();
          highlightQueryResult(res.highlightedPath || [], (res.edges || []).map((e) => e.data.id));
          setIsSearching(false);
          return;
        }
      } catch (err) {
        console.error('Query failed:', err);
        toast.error(apiDetail(err, tab === 'structured' ? 'Structural query failed' : 'Query failed'));
        setTabResults(tab, [], '');
        setIsSearching(false);
        return;
      }
    }
    setTabResults(tab, offlineFallback(), '');
    setIsSearching(false);
  }, [addRecentQuery, setTabResults, expandAll, highlightQueryResult]);

  const executeTextQuery = useCallback((queryText, mode) => {
    const q = queryText.trim();
    if (!q) return;
    runSearch(mode, q, q, () => (mode === 'semantic' ? api.querySemantic(q) : api.queryNatural(q)), () => {
      const m = mockQueryResults.find((r) => q.toLowerCase().includes('contradict') && r.id === 'qr_01');
      return m ? m.paths : mockQueryResults[0].paths;
    });
  }, [runSearch]);

  const executeStructuredQuery = useCallback((s, p, t) => {
    if (!s && !p && !t) return;
    const label = [s || 'Any', p || 'Any', t || 'Any'].join(' → ');
    const queryStr = `${s || 'Any'} -> ${p || 'Any'} -> ${t || 'Any'}`;
    runSearch('structured', label, label, () => api.queryStructural({ query: queryStr, mode: 'structural' }), () => {
      const all = mockQueryResults.flatMap((r) => r.paths);
      const filt = p ? all.filter((x) => x.edge.includes(p)) : all;
      return filt.length ? filt : all;
    });
  }, [runSearch]);

  const handleRecentClick = (entry) => {
    const item = typeof entry === 'string' ? { mode: entry.includes('→') ? 'structured' : 'semantic', query: entry } : entry;
    if (item.mode === 'structured' || item.query.includes('→')) {
      const [s, p, t] = item.query.split('→').map((x) => (x.trim() === 'Any' ? '' : x.trim()));
      setActiveTab('structured'); setSourceType(s || ''); setPredicate(p || ''); setTargetType(t || '');
      executeStructuredQuery(s || '', p || '', t || '');
    } else {
      const mode = item.mode === 'natural' ? 'natural' : 'semantic';
      setActiveTab(mode);
      mode === 'semantic' ? setSemanticQuery(item.query) : setNaturalQuery(item.query);
      executeTextQuery(item.query, mode);
    }
  };

  return (
    <div className="fx-col" style={{ height: '100%' }}>
      <div className="filter-tabs">
        {[['semantic', Compass, 'Semantic'], ['natural', Sparkles, 'Cypher AI'], ['structured', Filter, 'Structured']].map(([id, Icon, label]) => (
          <button key={id} className={`tab-btn ${activeTab === id ? 'active' : ''}`} onClick={() => setActiveTab(id)}>
            <Icon size={13} />{label}
          </button>
        ))}
      </div>

      <div className="query-input-wrapper">
        {activeTab !== 'structured' ? (
          <div style={{ position: 'relative' }}>
            <textarea
              className="query-input" rows={3}
              placeholder={activeTab === 'semantic' ? 'Find concepts by meaning, e.g. "gradient optimization or overfitting"' : 'Ask in natural language, e.g. "Find Features that contradict each other"'}
              value={nlQuery} onChange={(e) => setNlQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), executeTextQuery(nlQuery, activeTab))}
            />
            <div className="fx gap-8" style={{ marginTop: 'var(--space-3)' }}>
              <button className="btn btn-primary f1" onClick={() => executeTextQuery(nlQuery, activeTab)} disabled={isSearching || !nlQuery.trim()}>
                {isSearching ? <span className="spinner" /> : <Search size={14} />}
                {isSearching ? 'Searching…' : activeTab === 'semantic' ? 'Semantic Search' : 'AI Query'}
              </button>
              {results && <button className="btn btn-ghost" onClick={() => { setTabResults(activeTab, null); clearHighlights(); }} title="Clear highlights"><X size={14} /></button>}
            </div>
          </div>
        ) : (
          <div className="fx-col gap-12">
            <div>
              <label className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)', display: 'block' }}>Source Type</label>
              <select className="query-input" value={sourceType} onChange={(e) => setSourceType(e.target.value)} style={{ cursor: 'pointer' }}>
                <option value="">Any type</option>{SOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div>
              <label className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)', display: 'block' }}>Predicate</label>
              <PredicateSelect includeAny format="label" value={predicate} onChange={(e) => setPredicate(e.target.value)} style={{ cursor: 'pointer' }} />
            </div>
            <div>
              <label className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)', display: 'block' }}>Target Type</label>
              <select className="query-input" value={targetType} onChange={(e) => setTargetType(e.target.value)} style={{ cursor: 'pointer' }}>
                <option value="">Any type</option>{SOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </div>
            <div className="fx gap-8">
              <button className="btn btn-primary f1" onClick={() => executeStructuredQuery(sourceType, predicate, targetType)} disabled={isSearching || (!sourceType && !predicate && !targetType)}>
                {isSearching ? <span className="spinner" /> : <Search size={14} />}{isSearching ? 'Searching…' : 'Search'}
              </button>
              {results && <button className="btn btn-ghost" onClick={() => { setTabResults('structured', null); clearHighlights(); }} title="Clear highlights"><X size={14} /></button>}
            </div>
          </div>
        )}
      </div>

      <div className="panel-content" style={{ padding: 0 }}>
        {results && results.length > 0 ? (
          <div>
            <div className="txt-tert" style={{ padding: 'var(--space-3) var(--space-4)', fontSize: 'var(--text-xs)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
              {results.length} result{results.length !== 1 ? 's' : ''} found
            </div>
            {activeTab === 'natural' && naturalCypher && (
              <details className="txt-tert" style={{ margin: '0 var(--space-4) var(--space-2)', fontSize: 11 }}>
                <summary style={{ cursor: 'pointer', color: 'var(--accent-cyan)' }}>Generated Cypher query</summary>
                <pre style={{ marginTop: 4, padding: 8, background: 'var(--bg-primary)', borderRadius: 4, overflowX: 'auto', fontSize: 10, color: 'var(--text-secondary)' }}>{naturalCypher}</pre>
              </details>
            )}
            {results.map((path, idx) => (
              <div key={idx} className="query-result-item" onClick={() => { expandAll(); highlightQueryResult(path.nodes, path.edgeIds || []); if (path.nodes?.length) focusNodeInGraph(path.nodes[0], path.edgeIds?.[0] || null); }}>
                <div className="fx ai-c fx-wrap gap-4" style={{ marginBottom: 'var(--space-1)' }}>
                  {path.nodes.map((nodeId, nIdx) => (
                    <span key={`${nodeId}-${nIdx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)' }}>
                      <span className={`type-badge ${getNodeTypeBadge(nodeId)}`}>{path.nodeLabels?.[nIdx] || nodeId}</span>
                      {nIdx < path.nodes.length - 1 && <ChevronRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />}
                    </span>
                  ))}
                </div>
                <div className="fx ai-c gap-8" style={{ marginBottom: 'var(--space-1)' }}>
                  <span className="type-badge edge" style={{ fontSize: 9 }}>{path.edge}</span>
                  {typeof path.score === 'number' && <span style={{ fontSize: 10, color: 'var(--accent-cyan)', fontWeight: 600 }}>{path.score}% match</span>}
                </div>
                <p className="txt-tert" style={{ fontSize: 'var(--text-xs)', lineHeight: 1.5 }}>{path.description}</p>
              </div>
            ))}
          </div>
        ) : results && results.length === 0 ? (
          <div className="empty-state"><Search size={32} /><p>No matching concepts or paths found. Try adjusting your query.</p></div>
        ) : null}

        {recentQueries.length > 0 && (
          <div style={{ padding: 'var(--space-3) var(--space-4)' }}>
            <div className="fx ai-c gap-8 txt-tert" style={{ fontSize: 'var(--text-xs)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 'var(--space-2)' }}>
              <Clock size={12} /> Recent Queries
            </div>
            {recentQueries.map((entry, idx) => {
              const item = typeof entry === 'string' ? { mode: entry.includes('→') ? 'structured' : 'semantic', query: entry, label: entry } : entry;
              return (
                <div key={`${item.mode}-${item.query}-${idx}`} className="fx ai-c gap-8" onClick={() => handleRecentClick(item)}
                  style={{ padding: 'var(--space-2) var(--space-3)', fontSize: 'var(--text-xs)', color: 'var(--text-secondary)', cursor: 'pointer', borderRadius: 'var(--radius-sm)' }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')} onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  <Clock size={11} style={{ opacity: 0.5, flexShrink: 0 }} />
                  <span className="txt-tert" style={{ fontSize: 9, textTransform: 'uppercase', flexShrink: 0 }}>{item.mode === 'natural' ? 'AI' : item.mode}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.label || item.query}</span>
                </div>
              );
            })}
          </div>
        )}

        {!results && recentQueries.length === 0 && (
          <div className="empty-state"><Sparkles size={32} /><p>Search your knowledge graph semantically by meaning, with AI Cypher translation, or via structured filters.</p></div>
        )}
      </div>
    </div>
  );
}
