import type { ReactNode } from 'react'
import Sidebar from './Sidebar'
import RightSidebar from './RightSidebar'
import SidebarErrorBoundary from './SidebarErrorBoundary'
import { useUIStore } from '../../stores/uiStore'

interface AppLayoutProps {
  children?: ReactNode
  queueSidebar?: ReactNode
  infoSidebar?: ReactNode
}

/**
 * AppLayout provides the 3-column audiophile player workspace structure:
 * Left: Navigation Sidebar
 * Center: Primary Content Workspace / ViewRouter
 * Right: Collapsible Right Sidebar (Queue + Live Waveform Synced Lyrics + Specs)
 */
export default function AppLayout({ children, queueSidebar, infoSidebar }: AppLayoutProps) {
  const showRightSidebar = useUIStore((s) => s.showRightSidebar)

  return (
    <div className="app-body">
      <Sidebar />
      <main className="app-content">
        {children}
        {queueSidebar}
        {infoSidebar}
        {showRightSidebar && (
          <SidebarErrorBoundary>
            <RightSidebar />
          </SidebarErrorBoundary>
        )}
      </main>
    </div>
  )
}

export { RightSidebar }
