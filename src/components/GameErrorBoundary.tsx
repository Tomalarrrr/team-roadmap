import { Component, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  onClose: () => void;
  gameName: string;
}

interface State {
  hasError: boolean;
  notLoaded: boolean;
}

/** The game's files did not arrive. */
export class LoadError extends Error {}

export class GameErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, notLoaded: false };

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, notLoaded: error instanceof LoadError };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error(`[${this.props.gameName}ErrorBoundary]`, error, info.componentStack);
  }

  private handleClose = () => {
    this.setState({ hasError: false, notLoaded: false });
    this.props.onClose();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div role="alert" style={{
          position: 'fixed',
          inset: 0,
          zIndex: 11000,
          background: 'var(--bg-primary)',
          overflowWrap: 'anywhere',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: '1rem',
          padding: '2rem',
        }}>
          <span style={{ fontSize: '1.6rem', fontWeight: 600 }}>
            {this.state.notLoaded ? `${this.props.gameName} could not be loaded` : 'Something went wrong'}
          </span>
          <p style={{
            fontSize: '0.85rem',
            color: 'var(--text-muted, #888)',
            maxWidth: 320,
            textAlign: 'center',
            lineHeight: 1.5,
            margin: 0,
          }}>
            {this.state.notLoaded
              ? 'Check the connection, then close this and open it again. If it keeps happening, the network may be blocking it.'
              : `${this.props.gameName} stopped working. Close it and open it again.`}
          </p>
          <button
            onClick={this.handleClose}
            style={{
              padding: '0.5rem 1.5rem',
              borderRadius: 6,
              border: 'none',
              background: 'var(--accent)',
              color: '#fff',
              cursor: 'pointer',
              fontSize: '0.9rem',
            }}
          >
            Close {this.props.gameName}
          </button>
        </div>
      );
    }

    return this.props.children;
  }
}
