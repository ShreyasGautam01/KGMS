import { useState, useCallback, useRef, useEffect } from 'react';
import { Zap, Microscope, Search, GitMerge, AlertCircle, CheckCircle } from 'lucide-react';
import { isBackendOnline, runQuickFix, runDeepAnalysis, getOptimizationStatus } from '../lib/api';
import useStagingStore from '../stores/stagingStore';
import toast from 'react-hot-toast';

const QUICK_FIX_ACTIONS = [
  {
    id: 'duplicates',
    label: 'Scan for Duplicates',
    tooltip: 'Find semantically near-identical concepts (>92% similarity) and suggest merges or links in Staging.',
    icon: Search,
    mockResult: { count: 3, message: '3 potential duplicate nodes found' },
  },
  {
    id: 'orphans',
    label: 'Find Orphan Nodes',
    tooltip: 'Locate isolated MicroBlocks with zero relational edges and suggest closest semantic links in Staging.',
    icon: GitMerge,
    mockResult: { count: 1, message: '1 orphan node detected' },
  },
  {
    id: 'consistency',
    label: 'Check Type Consistency',
    tooltip: 'Audit concept types, stub directives needing elaboration, missing Topic Definitions, and legacy predicates.',
    icon: AlertCircle,
    mockResult: { count: 0, message: 'All types are consistent' },
  },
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
  const pollErrorCountRef = useRef(0);

  const loadStagingItems = useStagingStore((s) => s.loadStagingItems);

  const startStatusPolling = useCallback(() => {
    if (deepIntervalRef.current) clearInterval(deepIntervalRef.current);
    pollErrorCountRef.current = 0;

    deepIntervalRef.current = setInterval(async () => {
      try {
        const st = await getOptimizationStatus();
        if (!st) return;
        pollErrorCountRef.current = 0;
        setDeepProgress(st.progress || 25);
        if (st.message) setDeepStatusText(st.message);

        if (!st.running && st.status !== 'idle') {
          clearInterval(deepIntervalRef.current);
          deepIntervalRef.current = null;
          setDeepRunning(false);

          if (st.status === 'failed') {
            const errMsg = st.message || 'Deep analysis failed';
            setDeepProgress(0);
            setDeepError(errMsg);
            setDeepResult(null);
            toast.error(errMsg);
          } else {
            setDeepProgress(100);
            setDeepError(null);
            setDeepResult({ count: st.added_count || 0, message: st.message });
            setLastRunTime(
              st.last_run ? new Date(st.last_run).toLocaleString() : new Date().toLocaleString()
            );
            await loadStagingItems();
          }
        }
      } catch (pollErr) {
        pollErrorCountRef.current += 1;
        console.error('Status poll failed:', pollErr);
        if (pollErrorCountRef.current >= 8) {
          clearInterval(deepIntervalRef.current);
          deepIntervalRef.current = null;
          setDeepRunning(false);
          setDeepError('Lost connection while checking Deep Analysis status.');
        }
      }
    }, 800);
  }, [loadStagingItems]);

  useEffect(() => {
    let active = true;
    if (isBackendOnline()) {
      getOptimizationStatus()
        .then((st) => {
          if (!active || !st) return;
          if (st.running) {
            setDeepRunning(true);
            setDeepProgress(st.progress || 25);
            setDeepStatusText(st.message || 'Analyzing graph structure…');
            startStatusPolling();
          } else if (st.status === 'failed' && st.message) {
            setDeepError(st.message);
          } else if (st.status === 'completed' && st.last_run) {
            setLastRunTime(new Date(st.last_run).toLocaleString());
          }
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      if (deepIntervalRef.current) {
        clearInterval(deepIntervalRef.current);
      }
    };
  }, [startStatusPolling]);

  const handleQuickFix = useCallback(async (action) => {
    if (processingId) return;

    setProcessingId(action.id);
    setQuickResults((prev) => ({ ...prev, [action.id]: undefined }));

    if (isBackendOnline()) {
      try {
        const res = await runQuickFix(action.id);
        setQuickResults((prev) => ({
          ...prev,
          [action.id]: {
            count: res.added_count,
            message: res.message
          }
        }));
        await loadStagingItems();
      } catch (err) {
        console.error("Failed to run quick fix:", err);
        toast.error(err.response?.data?.detail || "Quick Fix scan failed");
        setQuickResults((prev) => ({
          ...prev,
          [action.id]: {
            count: 0,
            message: "Scan failed. Check backend logs."
          }
        }));
      }
    } else {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      setQuickResults((prev) => ({
        ...prev,
        [action.id]: action.mockResult,
      }));
    }
    setProcessingId(null);
  }, [processingId, loadStagingItems]);

  const handleDeepAnalysis = useCallback(async () => {
    if (deepRunning) return;

    setDeepRunning(true);
    setDeepProgress(10);
    setDeepStatusText('Scheduling deep analysis…');
    setDeepResult(null);
    setDeepError(null);

    if (isBackendOnline()) {
      try {
        await runDeepAnalysis();
        startStatusPolling();
      } catch (err) {
        console.error("Failed to run deep analysis:", err);
        setDeepRunning(false);
        const errMsg = err.response?.data?.detail || "Deep analysis failed";
        setDeepError(errMsg);
        toast.error(errMsg);
      }
    } else {
      const startTime = Date.now();
      const duration = 2500;
      deepIntervalRef.current = setInterval(() => {
        const elapsed = Date.now() - startTime;
        const progress = Math.min((elapsed / duration) * 100, 100);
        setDeepProgress(progress);

        if (progress >= 100) {
          clearInterval(deepIntervalRef.current);
          deepIntervalRef.current = null;
          setDeepRunning(false);
          setDeepResult({ count: 5, message: 'Mock analysis complete' });
          setLastRunTime(new Date().toLocaleString());
        }
      }, 50);
    }
  }, [deepRunning, startStatusPolling]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflowY: 'auto' }}>
      {/* Quick Fix Section */}
      <div className="optimization-section">
        <div className="optimization-section-title">
          <Zap size={15} style={{ color: 'var(--node-example)' }} />
          <span>Quick Fix</span>
        </div>
        <p
          style={{
            fontSize: 'var(--text-xs)',
            color: 'var(--text-tertiary)',
            marginBottom: 'var(--space-3)',
            lineHeight: 1.5,
          }}
        >
          Run targeted scans to detect duplicates, orphan concepts, and schema consistency issues.
        </p>
        <div className="optimization-btn-group">
          {QUICK_FIX_ACTIONS.map((action) => {
            const Icon = action.icon;
            const isProcessing = processingId === action.id;
            const result = quickResults[action.id];

            return (
              <div key={action.id}>
                <button
                  className="btn btn-secondary"
                  onClick={() => handleQuickFix(action)}
                  disabled={!!processingId}
                  title={action.tooltip}
                  aria-label={action.label}
                  style={{ width: '100%', justifyContent: 'flex-start' }}
                >
                  {isProcessing ? (
                    <span className="spinner" />
                  ) : (
                    <Icon size={14} />
                  )}
                  {action.label}
                </button>
                {result !== undefined && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 'var(--space-2)',
                      padding: 'var(--space-2) var(--space-3)',
                      marginTop: 'var(--space-1)',
                      fontSize: 'var(--text-xs)',
                      color: result.count > 0 ? 'var(--node-example)' : 'var(--node-pro)',
                      borderRadius: 'var(--radius-sm)',
                      background: result.count > 0
                        ? 'rgba(245, 158, 11, 0.08)'
                        : 'rgba(34, 197, 94, 0.08)',
                      animation: 'fadeIn 0.2s ease',
                    }}
                  >
                    {result.count > 0 ? (
                      <AlertCircle size={12} />
                    ) : (
                      <CheckCircle size={12} />
                    )}
                    {result.message}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Deep Analysis Section */}
      <div className="optimization-section">
        <div className="optimization-section-title">
          <Microscope size={15} style={{ color: 'var(--accent-cyan)' }} />
          <span>Deep Analysis</span>
        </div>
        <p
          style={{
            fontSize: 'var(--text-xs)',
            color: 'var(--text-tertiary)',
            marginBottom: 'var(--space-3)',
            lineHeight: 1.5,
          }}
        >
          Global graph synthesis: discovers cross-topic analogies, contradictions, and predicate upgrades across approved concepts (staged for approval).
        </p>

        <button
          className="btn btn-primary"
          onClick={handleDeepAnalysis}
          disabled={deepRunning}
          title="Synthesize cross-topic analogies, contradictions, and upgraded canonical predicates via Gemini"
          aria-label="Run Deep Analysis"
          style={{ width: '100%', marginBottom: 'var(--space-3)' }}
        >
          {deepRunning ? (
            <span className="spinner" style={{ borderTopColor: 'white' }} />
          ) : (
            <Microscope size={14} />
          )}
          {deepRunning ? 'Analyzing…' : 'Run Deep Analysis'}
        </button>

        {deepRunning && (
          <div style={{ marginBottom: 'var(--space-3)' }}>
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                fontSize: 'var(--text-xs)',
                color: 'var(--text-tertiary)',
                marginBottom: 'var(--space-1)',
              }}
            >
              <span>{deepStatusText}</span>
              <span>{Math.round(deepProgress)}%</span>
            </div>
            <div className="progress-bar">
              <div
                className="progress-bar-fill"
                style={{ width: `${deepProgress}%` }}
              />
            </div>
          </div>
        )}

        {deepError && !deepRunning && (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: 'var(--space-2)',
              padding: 'var(--space-3)',
              marginBottom: 'var(--space-2)',
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              borderRadius: 'var(--radius-md)',
              fontSize: 'var(--text-xs)',
              color: '#fca5a5',
              lineHeight: 1.45,
            }}
          >
            <AlertCircle size={14} style={{ flexShrink: 0, marginTop: 1, color: '#ef4444' }} />
            <span>{deepError}</span>
          </div>
        )}

        {lastRunTime && !deepError && (
          <div
            style={{
              fontSize: 'var(--text-xs)',
              color: 'var(--text-tertiary)',
              marginBottom: 'var(--space-2)',
              display: 'flex',
              alignItems: 'center',
              gap: 'var(--space-2)',
            }}
          >
            <CheckCircle size={11} style={{ color: 'var(--node-pro)' }} />
            Last run: {lastRunTime}
          </div>
        )}

        {deepResult && (
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--space-2)',
              padding: 'var(--space-3) var(--space-4)',
              background: 'var(--accent-gradient-subtle)',
              borderRadius: 'var(--radius-md)',
              animation: 'fadeIn 0.3s ease',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}>
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    width: 22,
                    height: 22,
                    borderRadius: 'var(--radius-full)',
                    background: 'var(--accent-gradient)',
                    color: 'white',
                    fontSize: 11,
                    fontWeight: 700,
                  }}
                >
                  {deepResult.count}
                </span>
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
                  suggestions generated
                </span>
              </div>
              <button
                className="btn btn-ghost"
                onClick={onSwitchTab}
                style={{
                  fontSize: 'var(--text-xs)',
                  color: 'var(--accent-violet)',
                  padding: 'var(--space-1) var(--space-2)',
                }}
              >
                View in Staging Inbox
              </button>
            </div>
            {deepResult.message && (
              <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-tertiary)' }}>
                {deepResult.message}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
