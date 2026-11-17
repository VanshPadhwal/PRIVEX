import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertOctagon } from 'lucide-react';

/** Keeps a failure in one page from taking down the whole PRIVEX shell. */
export class ErrorBoundary extends Component<{ children: ReactNode; resetKey?: string }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('PRIVEX page error', error, info.componentStack);
  }

  componentDidUpdate(prev: { resetKey?: string }) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="card flex flex-col items-center px-6 py-14 text-center">
        <AlertOctagon className="h-10 w-10 text-critical-500" />
        <p className="mt-3 text-base font-semibold">This PRIVEX page could not be displayed</p>
        <p className="mt-1 max-w-md text-sm text-slate-500">{this.state.error.message}</p>
        <div className="mt-5 flex gap-2">
          <button className="btn-secondary" onClick={() => this.setState({ error: null })}>Try again</button>
          <a className="btn-primary" href="/">Back to Overview</a>
        </div>
      </div>
    );
  }
}
