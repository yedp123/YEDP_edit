import React from 'react';
import styles from './PanelErrorBoundary.module.css';

interface PanelErrorBoundaryProps {
  readonly systemName: string;
  readonly children: React.ReactNode;
}

interface PanelErrorBoundaryState {
  readonly hasError: boolean;
  readonly errorMessage: string;
}

export class PanelErrorBoundary extends React.Component<
  PanelErrorBoundaryProps,
  PanelErrorBoundaryState
> {
  constructor(props: PanelErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): PanelErrorBoundaryState {
    return { hasError: true, errorMessage: error.message || 'Unknown panel error' };
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className={styles.fallback} role="alert">
          <div className={styles.title}>{this.props.systemName} encountered an error</div>
          <div className={styles.message}>{this.state.errorMessage}</div>
          <button type="button" className={styles.retryBtn} onClick={this.handleReset}>
            Reload Panel
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
