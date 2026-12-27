import React from 'react';
import { AlertTriangle } from 'lucide-react';

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("ErrorBoundary caught an error", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
          height: '100vh', backgroundColor: 'var(--bg-primary)', color: 'var(--text-primary)', padding: 'var(--space-6)'
        }}>
          <AlertTriangle size={64} color="var(--accent-red)" style={{ marginBottom: 'var(--space-4)' }} />
          <h1 style={{ fontSize: 'var(--text-2xl)', marginBottom: 'var(--space-2)' }}>Something went wrong.</h1>
          <p style={{ color: 'var(--text-muted)', marginBottom: 'var(--space-6)', textAlign: 'center', maxWidth: '500px' }}>
            {this.state.error?.message || "An unexpected error occurred in the UI."}
          </p>
          <button 
            onClick={() => window.location.reload()}
            style={{
              padding: 'var(--space-2) var(--space-4)',
              backgroundColor: 'var(--accent-violet)',
              color: 'white',
              border: 'none',
              borderRadius: 'var(--radius-md)',
              cursor: 'pointer',
              fontWeight: 600
            }}
          >
            Reload Page
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;
