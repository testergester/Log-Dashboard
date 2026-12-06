import React from 'react';
import {Alert, Button, Card} from '../design-system/index.js';
import {downloadCrashLogJson, recordError} from '../crash-log.js';

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {error: null, eventId: ''};
  }

  static getDerivedStateFromError(error) {
    return {error};
  }

  componentDidCatch(error, info) {
    const entry = recordError(error, {
      kind: 'react-boundary',
      view: this.props.name || 'app',
      componentStack: info?.componentStack || '',
    });
    if (entry?.id) this.setState({eventId: entry.id});
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({error: null, eventId: ''});
    }
  }

  handleRetry = () => {
    this.setState({error: null, eventId: ''});
  };

  render() {
    if (!this.state.error) return this.props.children;
    const {name = 'This section', onGoHome} = this.props;
    return (
      <Card title="Something went wrong">
        <div className="nu-stack nu-stack--sm">
          <Alert tone="danger" title={`${name} encountered an unexpected error`}>
            Your saved Firebase records and local browser drafts are safe. A sanitized crash report has been recorded in Settings → Crash Log.
            {this.state.eventId ? ` (Ref: ${this.state.eventId.slice(0, 8)})` : ''}
          </Alert>
          <div className="nu-row" style={{gap: 8, flexWrap: 'wrap'}}>
            <Button onClick={this.handleRetry}>Try Again</Button>
            {onGoHome && (
              <Button variant="secondary" onClick={() => { this.handleRetry(); onGoHome(); }}>
                Back to Home
              </Button>
            )}
            <Button variant="outline" icon="download" onClick={() => downloadCrashLogJson()}>
              Download Crash Report
            </Button>
          </div>
        </div>
      </Card>
    );
  }
}
