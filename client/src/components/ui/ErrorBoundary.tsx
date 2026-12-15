import { Component, type ErrorInfo, type ReactNode } from 'react';
import { reportError } from '../../services/reportError';

interface State {
  error: Error | null;
}

/**
 * Last line of defence: a rendering error anywhere below shows a recovery screen instead of a
 * blank page. Plain markup only (no router, stores or icons), since any of those might be what
 * broke. The error also goes to the error reporter when one is set up (docs/monitoring.md).
 */
export default class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Camp crashed while rendering:', error, info.componentStack);
    reportError(error);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <main className="min-h-dvh bg-bg flex items-center justify-center px-6">
        <div role="alert" className="w-full max-w-md text-center">
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-fg-3">Something broke</p>
          <h1 className="mt-2 text-fg font-bold text-[24px] tracking-[-0.01em]">
            Camp hit a problem it couldn't recover from
          </h1>
          <p className="mt-2 text-fg-3 text-[15px]">
            Your messages are safe. Reloading usually fixes it; if it keeps happening, let us know what you were doing.
          </p>
          <div className="mt-6 flex items-center justify-center gap-2.5">
            <button type="button" onClick={() => window.location.reload()} className="btn-primary text-sm h-10 py-0">
              Reload Camp
            </button>
            <a href="/channels" className="btn-secondary text-sm h-10 py-0 inline-flex items-center">
              Go to your servers
            </a>
          </div>
          {import.meta.env.DEV && (
            <pre className="mt-6 text-left text-xs text-fg-3 bg-surface rounded-lg p-3 overflow-auto max-h-48 whitespace-pre-wrap">
              {error.message}
              {'\n'}
              {error.stack}
            </pre>
          )}
        </div>
      </main>
    );
  }
}
