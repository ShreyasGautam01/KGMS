import { useState, useCallback } from 'react';
import { Search, ChevronRight, Clock, Sparkles, Filter, Compass, X } from 'lucide-react';
import { mockQueryResults, NODE_TYPES, PREDICATES, getVerbalLabel } from '../lib/mockData';
import * as api from '../lib/api';
import useGraphStore from '../stores/graphStore';
import toast from 'react-hot-toast';

const SOURCE_TYPES = Object.keys(NODE_TYPES);
const PREDICATE_LIST = Object.keys(PREDICATES);

function formatQueryResponse(res) {
  const nodesById = new Map((res.nodes || []).map((n) => [n.data.id, n.data]));
  const edges = res.edges || [];

  if (edges.length > 0) {
    return edges.map((e) => {
      const src = nodesById.get(e.data.source);
      const tgt = nodesById.get(e.data.target);
      const scores = [src?.score, tgt?.score].filter((s) => typeof s === 'number');
      return {
        nodes: [e.data.source, e.data.target],
        edgeIds: [e.data.id],
        edge: getVerbalLabel(e.data.label || e.data.predicate, e.data.verbalLabel),
        score: scores.length > 0 ? Math.round(Math.max(...scores) * 100) : null,
        nodeLabels: [src?.label || e.data.source, tgt?.label || e.data.target],
        description: e.data.rationale || [src?.content, tgt?.content].filter(Boolean).join(' → ') || 'Connected concepts',
      };
    });
  }

  return (res.nodes || []).map((n) => ({
    nodes: [n.data.id],
    edgeIds: [],
    edge: n.data.type || 'RESULT',
    score: typeof n.data.score === 'number' ? Math.round(n.data.score * 100) : null,
    nodeLabels: [n.data.label || n.data.id],
    description: n.data.content || n.data.label || '',
  }));
}

const RECENT_QUERIES_KEY = 'kgms_recent_queries_v1';

function loadSavedRecentQueries() {
  try {
    const raw = localStorage.getItem(RECENT_QUERIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 6) : [];
  } catch {
    return [];
  }
}

export default function QueryPanel() {
  const [activeTab, setActiveTab] = useState('semantic');
  const [semanticQuery, setSemanticQuery] = useState('');
  const [naturalQuery, setNaturalQuery] = useState('');
  const [sourceType, setSourceType] = useState('');
  const [predicate, setPredicate] = useState('');
  const [targetType, setTargetType] = useState('');
  const [resultsByTab, setResultsByTab] = useState({ semantic: null, natural: null, structured: null });
  const [cypherByTab, setCypherByTab] = useState({ natural: '' });
  const [recentQueries, setRecentQueries] = useState(loadSavedRecentQueries);
  const [isSearching, setIsSearching] = useState(false);

  const highlightQueryResult = useGraphStore((s) => s.highlightQueryResult);
  const focusNodeInGraph = useGraphStore((s) => s.focusNodeInGraph);
  const clearHighlights = useGraphStore((s) => s.clearHighlights);
  const expandAll = useGraphStore((s) => s.expandAll);

  const results = resultsByTab[activeTab];
  const nlQuery = activeTab === 'semantic' ? semanticQuery : naturalQuery;
  const setNlQuery = activeTab === 'semantic' ? setSemanticQuery : setNaturalQuery;

  const setTabResults = useCallback((tab, paths, cypher = '') => {
    setResultsByTab((prev) => ({ ...prev, [tab]: paths }));
    if (tab === 'natural') {
      setCypherByTab((prev) => ({ ...prev, natural: cypher || '' }));
    }
  }, []);

  const addRecentQuery = useCallback((entry) => {
    setRecentQueries((prev) => {
      const normalized = typeof entry === 'string' ? { mode: 'semantic', query: entry, label: entry } : entry;
      const filtered = prev.filter((q) => {
        const item = typeof q === 'string' ? { mode: 'semantic', query: q } : q;
        return !(item.mode === normalized.mode && item.query === normalized.query);
      });
      const next = [normalized, ...filtered].slice(0, 6);
      try {
        localStorage.setItem(RECENT_QUERIES_KEY, JSON.stringify(next));
      } catch { /* ignore storage quota errors */ }
      return next;
    });
  }, []);

  const executeTextQuery = useCallback(
    async (queryText, mode) => {
      const query = queryText.trim();
      if (!query) return;
      setIsSearching(true);
      addRecentQuery({ mode, query, label: query });

      if (api.isBackendOnline()) {
        try {
          const res = mode === 'semantic'
            ? await api.querySemantic(query)
            : await api.queryNatural(query);
          if (res) {
            const paths = formatQueryResponse(res);
            setTabResults(mode, paths, res.cypher || '');
            expandAll();
            highlightQueryResult(
              res.highlightedPath || [],
              (res.edges || []).map((e) => e.data.id)
            );
            setIsSearching(false);
            return;
          }
        } catch (err) {
          console.error('Query failed:', err);
          toast.error(err.response?.data?.detail || 'Query failed');
          setTabResults(mode, [], '');
          setIsSearching(false);
          return;
        }
      }

      // Offline mock fallback
      const match = mockQueryResults.find((r) =>
        query.toLowerCase().includes('contradict') ? r.id === 'qr_01' : false
      );
      setTabResults(mode, match ? match.paths : mockQueryResults[0].paths, '');
      setIsSearching(false);
    },
    [addRecentQuery, setTabResults, highlightQueryResult, expandAll]
  );

  const handleTextSearch = useCallback(() => {
    executeTextQuery(nlQuery, activeTab === 'semantic' ? 'semantic' : 'natural');
  }, [nlQuery, activeTab, executeTextQuery]);

  const executeStructuredQuery = useCallback(
    async (sType, pred, tType) => {
      if (!sType && !pred && !tType) return;
      const queryText = [sType || 'Any', pred || 'Any', tType || 'Any'].join(' → ');
      setIsSearching(true);
      addRecentQuery({ mode: 'structured', query: queryText, label: queryText });

      if (api.isBackendOnline()) {
        try {
          const queryStr = `${sType || 'Any'} -> ${pred || 'Any'} -> ${tType || 'Any'}`;
          const res = await api.queryStructural({ query: queryStr, mode: 'structural' });
          if (res) {
            const paths = formatQueryResponse(res);
            setTabResults('structured', paths);
            expandAll();
            highlightQueryResult(
              res.highlightedPath || [],
              (res.edges || []).map((e) => e.data.id)
            );
            setIsSearching(false);
            return;
          }
        } catch (err) {
          console.error('Structural query failed:', err);
          toast.error(err.response?.data?.detail || 'Structural query failed');
          setTabResults('structured', []);
          setIsSearching(false);
          return;
        }
      }

      const allPaths = mockQueryResults.flatMap((r) => r.paths);
      const filtered = pred ? allPaths.filter((p) => p.edge.includes(pred)) : allPaths;
      setTabResults('structured', filtered.length > 0 ? filtered : allPaths);
      setIsSearching(false);
    },
    [addRecentQuery, setTabResults, highlightQueryResult, expandAll]
  );

  const handleStructuredSearch = useCallback(() => {
    executeStructuredQuery(sourceType, predicate, targetType);
  }, [sourceType, predicate, targetType, executeStructuredQuery]);

  const handleResultClick = useCallback(
    (path) => {
      expandAll();
      highlightQueryResult(path.nodes, path.edgeIds || []);
      if (path.nodes?.length > 0) {
        focusNodeInGraph(path.nodes[0], path.edgeIds?.[0] || null);
      }
    },
    [highlightQueryResult, expandAll, focusNodeInGraph]
  );

  const handleRecentClick = useCallback(
    (entry) => {
      const item = typeof entry === 'string'
        ? { mode: entry.includes('→') ? 'structured' : 'semantic', query: entry }
        : entry;
      if (item.mode === 'structured' || item.query.includes('→')) {
        const [s, p, t] = item.query.split('→').map((x) => x.trim());
        const ns = s === 'Any' ? '' : s;
        const np = p === 'Any' ? '' : p;
        const nt = t === 'Any' ? '' : t;
        setActiveTab('structured');
        setSourceType(ns);
        setPredicate(np);
        setTargetType(nt);
        executeStructuredQuery(ns, np, nt);
      } else {
        const targetMode = item.mode === 'natural' ? 'natural' : 'semantic';
        setActiveTab(targetMode);
        if (targetMode === 'semantic') {
          setSemanticQuery(item.query);
        } else {
          setNaturalQuery(item.query);
        }
        executeTextQuery(item.query, targetMode);
      }
    },
    [executeTextQuery, executeStructuredQuery]
  );

  const handleKeyDown = useCallback(
    (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleTextSearch();
      }
    },
    [handleTextSearch]
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>
      {/* Tab switcher */}
      <div className="filter-tabs">
        <button
          className={`tab-btn ${activeTab === 'semantic' ? 'active' : ''}`}
          onClick={() => setActiveTab('semantic')}
        >
          <Compass size={13} />
          Semantic
        </button>
        <button
          className={`tab-btn ${activeTab === 'natural' ? 'active' : ''}`}
          onClick={() => setActiveTab('natural')}
        >
          <Sparkles size={13} />
          Cypher AI
        </button>
        <button
          className={`tab-btn ${activeTab === 'structured' ? 'active' : ''}`}
          onClick={() => setActiveTab('structured')}
        >
          <Filter size={13} />
          Structured
        </button>
      </div>

      {/* Query input area */}
      <div className="query-input-wrapper">
        {activeTab === 'semantic' || activeTab === 'natural' ? (
          <div style={{ position: 'relative' }}>
            <textarea
              className="query-input"
              rows={3}
              placeholder={
                activeTab === 'semantic'
                  ? 'Find concepts by meaning, e.g. "gradient optimization or overfitting"'
                  : 'Ask in natural language, e.g. "Find Features that contradict each other"'
              }
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              onKeyDown={handleKeyDown}
            />
            <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
              <button
                className="btn btn-primary"
                onClick={handleTextSearch}
                disabled={isSearching || !nlQuery.trim()}
                style={{ flex: 1 }}
              >
                {isSearching ? <span className="spinner" /> : <Search size={14} />}
                {isSearching ? 'Searching…' : activeTab === 'semantic' ? 'Semantic Search' : 'AI Query'}
              </button>
              {results && (
                <button
                  className="btn btn-ghost"
                  onClick={() => { setTabResults(activeTab, null); clearHighlights(); }}
                  title="Clear highlights"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div>
              <label style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 'var(--space-1)', display: 'block' }}>
                Source Type
              </label>
              <select
                className="query-input"
                value={sourceType}
                onChange={(e) => setSourceType(e.target.value)}
                style={{ cursor: 'pointer' }}
              >
                <option value="">Any type</option>
                {SOURCE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 'var(--space-1)', display: 'block' }}>
                Predicate
              </label>
              <select
                className="query-input"
                value={predicate}
                onChange={(e) => setPredicate(e.target.value)}
                style={{ cursor: 'pointer' }}
              >
                <option value="">Any predicate</option>
                {PREDICATE_LIST.map((p) => (
                  <option key={p} value={p}>{PREDICATES[p].label}</option>
                ))}
              </select>
            </div>

            <div>
              <label style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)', marginBottom: 'var(--space-1)', display: 'block' }}>
                Target Type
              </label>
              <select
                className="query-input"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                style={{ cursor: 'pointer' }}
              >
                <option value="">Any type</option>
                {SOURCE_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>

            <div style={{ display: 'flex', gap: 'var(--space-2)' }}>
              <button
                className="btn btn-primary"
                onClick={handleStructuredSearch}
                disabled={isSearching || (!sourceType && !predicate && !targetType)}
                style={{ flex: 1 }}
              >
                {isSearching ? <span className="spinner" /> : <Search size={14} />}
                {isSearching ? 'Searching…' : 'Search'}
              </button>
              {results && (
                <button
                  className="btn btn-ghost"
                  onClick={() => { setTabResults('structured', null); clearHighlights(); }}
                  title="Clear highlights"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Results + Recent Queries */}
      <div className="panel-content" style={{ padding: 0 }}>
        {results && results.length > 0 ? (
          <div>
            <div
              style={{
                padding: 'var(--space-3) var(--space-4)',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
              }}
            >
              {results.length} result{results.length !== 1 ? 's' : ''} found
            </div>
            {activeTab === 'natural' && cypherByTab.natural && (
              <details style={{ margin: '0 var(--space-4) var(--space-2)', fontSize: 11, color: 'var(--text-tertiary)' }}>
                <summary style={{ cursor: 'pointer', color: 'var(--accent-cyan)' }}>Generated Cypher query</summary>
                <pre style={{ marginTop: 4, padding: 8, background: 'var(--bg-primary)', borderRadius: 4, overflowX: 'auto', fontSize: 10, color: 'var(--text-secondary)' }}>
                  {cypherByTab.natural}
                </pre>
              </details>
            )}
            {results.map((path, idx) => (
              <div
                key={idx}
                className="query-result-item"
                onClick={() => handleResultClick(path)}
              >
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-1)',
                    marginBottom: 'var(--space-1)',
                    flexWrap: 'wrap',
                  }}
                >
                  {path.nodes.map((nodeId, nIdx) => (
                    <span key={`${nodeId}-${nIdx}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 'var(--space-1)' }}>
                      <span className={`type-badge ${getNodeTypeBadge(nodeId)}`}>
                        {path.nodeLabels?.[nIdx] || nodeId}
                      </span>
                      {nIdx < path.nodes.length - 1 && (
                        <ChevronRight size={12} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
                      )}
                    </span>
                  ))}
                </div>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                    marginBottom: 'var(--space-1)',
                  }}
                >
                  <span className="type-badge edge" style={{ fontSize: 9 }}>
                    {path.edge}
                  </span>
                  {typeof path.score === 'number' && (
                    <span style={{ fontSize: 10, color: 'var(--accent-cyan)', fontWeight: 600 }}>
                      {path.score}% match
                    </span>
                  )}
                </div>
                <p
                  style={{
                    fontSize: 'var(--text-xs)',
                    color: 'var(--text-tertiary)',
                    lineHeight: 1.5,
                  }}
                >
                  {path.description}
                </p>
              </div>
            ))}
          </div>
        ) : results && results.length === 0 ? (
          <div className="empty-state">
            <Search size={32} />
            <p>No matching concepts or paths found. Try adjusting your query.</p>
          </div>
        ) : null}

        {recentQueries.length > 0 && (
          <div style={{ padding: 'var(--space-3) var(--space-4)' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 'var(--space-2)',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
                fontWeight: 600,
                textTransform: 'uppercase',
                letterSpacing: '0.05em',
                marginBottom: 'var(--space-2)',
              }}
            >
              <Clock size={12} />
              Recent Queries
            </div>
            {recentQueries.map((entry, idx) => {
              const item = typeof entry === 'string'
                ? { mode: entry.includes('→') ? 'structured' : 'semantic', query: entry, label: entry }
                : entry;
              return (
                <div
                  key={`${item.mode}-${item.query}-${idx}`}
                  onClick={() => handleRecentClick(item)}
                  style={{
                    padding: 'var(--space-2) var(--space-3)',
                    fontSize: 'var(--text-xs)',
                    color: 'var(--text-secondary)',
                    cursor: 'pointer',
                    borderRadius: 'var(--radius-sm)',
                    transition: 'background var(--transition-fast)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 'var(--space-2)',
                  }}
                  onMouseEnter={(e) => (e.currentTarget.style.background = 'var(--bg-hover)')}
                  onMouseLeave={(e) => (e.currentTarget.style.background = 'transparent')}
                >
                  <Clock size={11} style={{ opacity: 0.5, flexShrink: 0 }} />
                  <span style={{ fontSize: 9, textTransform: 'uppercase', color: 'var(--text-tertiary)', flexShrink: 0 }}>
                    {item.mode === 'natural' ? 'AI' : item.mode}
                  </span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {item.label || item.query}
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {!results && recentQueries.length === 0 && (
          <div className="empty-state">
            <Sparkles size={32} />
            <p>
              Search your knowledge graph semantically by meaning, with AI Cypher translation, or via structured filters.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}

function getNodeTypeBadge(nodeId) {
  if (nodeId.includes('_def_')) return 'definition';
  if (nodeId.includes('_feat_')) return 'feature';
  if (nodeId.includes('_pro_')) return 'pro';
  if (nodeId.includes('_con_')) return 'con';
  if (nodeId.includes('_ex_')) return 'example';
  return 'definition';
}
