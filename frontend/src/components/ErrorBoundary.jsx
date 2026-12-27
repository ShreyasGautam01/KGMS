import React from 'react';
import { AlertTriangle } from 'lucide-react';

export default class ErrorBoundary extends React.Component {
  state = { hasError: false, error: null };

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error('ErrorBoundary caught an error', error, errorInfo);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="fx-col ai-c" style={{ justifyContent: 'center', height: '100vh', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', padding: 'var(--space-6)' }}>
        <AlertTriangle size={64} color="var(--accent-red)" style={{ marginBottom: 'var(--space-4)' }} />
        <h1 style={{ fontSize: 'var(--text-2xl)', marginBottom: 'var(--space-2)' }}>Something went wrong.</h1>
        <p style={{ color: 'var(--text-muted)', marginBottom: 'var(--space-6)', textAlign: 'center', maxWidth: 500 }}>
          {this.state.error?.message || 'An unexpected error occurred in the UI.'}
        </p>
        <button onClick={() => window.location.reload()} className="btn btn-primary">Reload Page</button>
      </div>
    );
  }
}
