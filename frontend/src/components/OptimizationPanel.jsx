import { useState, useCallback, useRef, useEffect } from 'react';
import { Zap, Microscope, Search, GitMerge, AlertCircle, CheckCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { apiDetail, getOptimizationStatus, isBackendOnline, runDeepAnalysis, runQuickFix } from '../lib/api';
import useStagingStore from '../stores/stagingStore';

const QUICK_FIX_ACTIONS = [
  { id: 'duplicates', label: 'Scan for Duplicates', tooltip: 'Find semantically near-identical concepts (>92% similarity) and suggest merges or links in Staging.', icon: Search, mockResult: { count: 3, message: '3 potential duplicate nodes found' } },
  { id: 'orphans', label: 'Find Orphan Nodes', tooltip: 'Locate isolated MicroBlocks with zero relational edges and suggest closest semantic links in Staging.', icon: GitMerge, mockResult: { count: 1, message: '1 orphan node detected' } },
  { id: 'consistency', label: 'Check Type Consistency', tooltip: 'Audit concept types, stub directives needing elaboration, missing Topic Definitions, and legacy predicates.', icon: AlertCircle, mockResult: { count: 0, message: 'All types are consistent' } },
];

export default function OptimizationPanel({ onSwitchTab }) {
  const [processingId, setProcessingId] = useState(null);
  const [quickResults, setQuickResults] = useState({});
  const [deepRunning, setDeepRunning] = useState(false);
  const [deepProgress, setDeepProgress] = useState(0);
  const [deepStatusText, setDeepStatusText] = useState('Analyzing graph structure…');
  const [deepResult, setDeepResult] = useState(null);
  const [deepError, setDeepError] = useState(null);
  const [lastRunTime, setLastRunTime] = useState(null);
  const deepIntervalRef = useRef(null);
  const pollErrorsRef = useRef(0);
  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);

  const stopPolling = () => { if (deepIntervalRef.current) { clearInterval(deepIntervalRef.current); deepIntervalRef.current = null; } };

  const startStatusPolling = useCallback(() => {
    stopPolling();
    pollErrorsRef.current = 0;
    deepIntervalRef.current = setInterval(async () => {
      try {
        const st = await getOptimizationStatus();
        if (!st) return;
        pollErrorsRef.current = 0;
        setDeepProgress(st.progress || 25);
        if (st.message) setDeepStatusText(st.message);
        if (!st.running && st.status !== 'idle') {
          stopPolling();
          setDeepRunning(false);
          if (st.status === 'failed') {
            const msg = st.message || 'Deep analysis failed';
            setDeepProgress(0); setDeepError(msg); setDeepResult(null); toast.error(msg);
          } else {
            setDeepProgress(100); setDeepError(null); setDeepResult({ count: st.added_count || 0, message: st.message });
            setLastRunTime(new Date(st.last_run || Date.now()).toLocaleString());
            await loadStagingItems();
          }
        }
      } catch (err) {
        console.error('Status poll failed:', err);
        if (++pollErrorsRef.current >= 8) { stopPolling(); setDeepRunning(false); setDeepError('Lost connection while checking Deep Analysis status.'); }
      }
    }, 800);
  }, [loadStagingItems]);

  useEffect(() => {
    let active = true;
    if (isBackendOnline()) {
      getOptimizationStatus().then((st) => {
        if (!active || !st) return;
        if (st.running) { setDeepRunning(true); setDeepProgress(st.progress || 25); setDeepStatusText(st.message || 'Analyzing graph structure…'); startStatusPolling(); }
        else if (st.status === 'failed' && st.message) setDeepError(st.message);
        else if (st.status === 'completed' && st.last_run) setLastRunTime(new Date(st.last_run).toLocaleString());
      }).catch(() => {});
    }
    return () => { active = false; stopPolling(); };
  }, [startStatusPolling]);

  const handleQuickFix = useCallback(async (action) => {
    if (processingId) return;
    setProcessingId(action.id);
    setQuickResults((p) => ({ ...p, [action.id]: undefined }));
    if (isBackendOnline()) {
      try {
        const res = await runQuickFix(action.id);
        setQuickResults((p) => ({ ...p, [action.id]: { count: res.added_count, message: res.message } }));
        await loadStagingItems();
      } catch (err) {
        toast.error(apiDetail(err, 'Quick Fix scan failed'));
        setQuickResults((p) => ({ ...p, [action.id]: { count: 0, message: 'Scan failed. Check backend logs.' } }));
      }
    } else {
      await new Promise((r) => setTimeout(r, 1000));
      setQuickResults((p) => ({ ...p, [action.id]: action.mockResult }));
    }
    setProcessingId(null);
  }, [processingId, loadStagingItems]);

  const handleDeepAnalysis = useCallback(async () => {
    if (deepRunning) return;
    setDeepRunning(true); setDeepProgress(10); setDeepStatusText('Scheduling deep analysis…'); setDeepResult(null); setDeepError(null);
    if (isBackendOnline()) {
      try {
        await runDeepAnalysis();
        startStatusPolling();
      } catch (err) {
        setDeepRunning(false);
        const msg = apiDetail(err, 'Deep analysis failed');
        setDeepError(msg); toast.error(msg);
      }
    } else {
      const t0 = Date.now();
      deepIntervalRef.current = setInterval(() => {
        const pct = Math.min(((Date.now() - t0) / 2500) * 100, 100);
        setDeepProgress(pct);
        if (pct >= 100) { stopPolling(); setDeepRunning(false); setDeepResult({ count: 5, message: 'Mock analysis complete' }); setLastRunTime(new Date().toLocaleString()); }
      }, 50);
    }
  }, [deepRunning, startStatusPolling]);

  return (
    <div className="fx-col" style={{ height: '100%', overflowY: 'auto' }}>
      <div className="optimization-section">
        <div className="optimization-section-title"><Zap size={15} style={{ color: 'var(--node-example)' }} /><span>Quick Fix</span></div>
        <p className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-3)', lineHeight: 1.5 }}>
          Run targeted scans to detect duplicates, orphan concepts, and schema consistency issues.
        </p>
        <div className="optimization-btn-group">
          {QUICK_FIX_ACTIONS.map((action) => {
            const Icon = action.icon, res = quickResults[action.id];
            return (
              <div key={action.id}>
                <button className="btn btn-secondary" onClick={() => handleQuickFix(action)} disabled={!!processingId} title={action.tooltip} aria-label={action.label} style={{ width: '100%', justifyContent: 'flex-start' }}>
                  {processingId === action.id ? <span className="spinner" /> : <Icon size={14} />}{action.label}
                </button>
                {res !== undefined && (
                  <div className="fx ai-c gap-8" style={{ padding: 'var(--space-2) var(--space-3)', marginTop: 'var(--space-1)', fontSize: 'var(--text-xs)', color: res.count > 0 ? 'var(--node-example)' : 'var(--node-pro)', borderRadius: 'var(--radius-sm)', background: res.count > 0 ? 'rgba(245,158,11,0.08)' : 'rgba(34,197,94,0.08)', animation: 'fadeIn 0.2s ease' }}>
                    {res.count > 0 ? <AlertCircle size={12} /> : <CheckCircle size={12} />}{res.message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="optimization-section">
        <div className="optimization-section-title"><Microscope size={15} style={{ color: 'var(--accent-cyan)' }} /><span>Deep Analysis</span></div>
        <p className="txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-3)', lineHeight: 1.5 }}>
          Global graph synthesis: discovers cross-topic analogies, contradictions, and predicate upgrades across approved concepts (staged for approval).
        </p>
        <button className="btn btn-primary" onClick={handleDeepAnalysis} disabled={deepRunning} title="Synthesize cross-topic analogies, contradictions, and upgraded canonical predicates via Gemini" aria-label="Run Deep Analysis" style={{ width: '100%', marginBottom: 'var(--space-3)' }}>
          {deepRunning ? <span className="spinner" style={{ borderTopColor: 'white' }} /> : <Microscope size={14} />}
          {deepRunning ? 'Analyzing…' : 'Run Deep Analysis'}
        </button>

        {deepRunning && (
          <div style={{ marginBottom: 'var(--space-3)' }}>
            <div className="fx jc-sb txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-1)' }}>
              <span>{deepStatusText}</span><span>{Math.round(deepProgress)}%</span>
            </div>
            <div className="progress-bar"><div className="progress-bar-fill" style={{ width: `${deepProgress}%` }} /></div>
          </div>
        )}

        {deepError && !deepRunning && (
          <div className="fx gap-8" style={{ alignItems: 'flex-start', padding: 'var(--space-3)', marginBottom: 'var(--space-2)', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 'var(--radius-md)', fontSize: 'var(--text-xs)', color: '#fca5a5', lineHeight: 1.45 }}>
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1, color: '#ef4444' }} /><span>{deepError}</span>
          </div>
        )}

        {lastRunTime && !deepError && (
          <div className="fx ai-c gap-8 txt-tert" style={{ fontSize: 'var(--text-xs)', marginBottom: 'var(--space-2)' }}>
            <CheckCircle size={11} style={{ color: 'var(--node-pro)' }} />Last run: {lastRunTime}
          </div>
        )}

        {deepResult && (
          <div className="fx-col gap-8" style={{ padding: 'var(--space-3) var(--space-4)', background: 'var(--accent-gradient-subtle)', borderRadius: 'var(--radius-md)', animation: 'fadeIn 0.3s ease' }}>
            <div className="fx jc-sb ai-c">
              <div className="fx ai-c gap-8">
                <span className="fx ai-c" style={{ justifyContent: 'center', width: 22, height: 22, borderRadius: 'var(--radius-full)', background: 'var(--accent-gradient)', color: 'white', fontSize: 11, fontWeight: 700 }}>{deepResult.count}</span>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>suggestions generated</span>
              </div>
              <button className="btn btn-ghost" onClick={onSwitchTab} style={{ fontSize: 'var(--text-xs)', color: 'var(--accent-violet)', padding: 'var(--space-1) var(--space-2)' }}>View in Staging Inbox</button>
            </div>
            {deepResult.message && <div className="txt-tert" style={{ fontSize: 'var(--text-xs)' }}>{deepResult.message}</div>}
          </div>
        )}
      </div>
    </div>
  );
}
