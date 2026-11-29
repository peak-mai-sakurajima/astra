import { Component, type ErrorInfo, type ReactNode } from 'react'

interface SidebarErrorBoundaryProps {
  children: ReactNode
}

interface SidebarErrorBoundaryState {
  hasError: boolean
  errorMessage: string | null
}

export default class SidebarErrorBoundary extends Component<
  SidebarErrorBoundaryProps,
  SidebarErrorBoundaryState
> {
  state: SidebarErrorBoundaryState = {
    hasError: false,
    errorMessage: null
  }

  static getDerivedStateFromError(error: Error): SidebarErrorBoundaryState {
    return { hasError: true, errorMessage: error?.message ?? 'Sidebar error' }
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo): void {
    console.error('RightSidebar render failure caught by boundary:', error, errorInfo)
  }

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <aside className="right-sidebar" aria-label="Now Playing and Queue Sidebar">
          <div className="right-sidebar-header">
            <span style={{ fontSize: '0.85rem', fontWeight: 600, color: 'var(--text-muted)' }}>
              Sidebar
            </span>
          </div>
          <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.8rem' }}>
            <p style={{ marginBottom: 8, color: 'var(--text-normal)' }}>Sidebar panel encountered an issue.</p>
            <button
              type="button"
              className="settings-action-btn"
              onClick={() => this.setState({ hasError: false, errorMessage: null })}
              style={{ marginTop: 8 }}
            >
              Retry
            </button>
          </div>
        </aside>
      )
    }

    return this.props.children
  }
}
