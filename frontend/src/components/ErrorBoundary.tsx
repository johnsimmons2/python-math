import { Component, type ComponentType, type FunctionComponent, type ReactNode } from "react";
import { pauseAutosave } from "../workspace";

/** Contains a crash to one panel so it can't tear down (and autosave over) the whole layout. */
export class ErrorBoundary extends Component<{ children: ReactNode; label?: string }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    pauseAutosave(`${this.props.label ?? "a panel"} crashed: ${error.message}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="panel">
        <div className="error-box" style={{ margin: 12 }}>
          This panel hit an error: {this.state.error.message}
          <div className="muted small">Autosave is paused until you reload, so the saved layout stays intact.</div>
          <button className="link" onClick={() => this.setState({ error: null })}>
            try again
          </button>
        </div>
      </div>
    );
  }
}

export function guarded<P extends object>(C: ComponentType<P>, label: string): FunctionComponent<P> {
  const G = (props: P) => (
    <ErrorBoundary label={label}>
      <C {...props} />
    </ErrorBoundary>
  );
  G.displayName = `Guarded(${label})`;
  return G;
}
