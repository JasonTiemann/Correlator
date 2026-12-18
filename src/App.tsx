import { useEffect, useState } from 'react'
import { BottomNav } from './components/BottomNav'
import { CorrelationPage } from './components/CorrelationPage'
import { DailyReminder } from './components/DailyReminder'
import { HistoryPage } from './components/HistoryPage'
import { ItemsPage } from './components/ItemsPage'
import { PwaNotices } from './components/PwaNotices'
import { SettingsPage } from './components/SettingsPage'
import { SignInScreen } from './components/SignInScreen'
import { TrackSheet } from './components/TrackSheet'
import type { Navigate, PageId, SettingsSection } from './nav'
import { useApp } from './state/app'

function SaveStatus() {
  const { pendingWrites } = useApp()
  return (
    <span className={`save-status ${pendingWrites > 0 ? 'saving' : ''}`} aria-live="polite">
      {pendingWrites > 0 ? 'Saving to Sheets…' : 'Saved to Sheets'}
    </span>
  )
}

function Banners() {
  const { error, clearError, sessionExpired, reconnect } = useApp()
  if (!error && !sessionExpired) return null
  return (
    <div className="banner error" role="alert">
      <span>{error ?? 'Your Google session expired.'}</span>
      <span className="banner-actions">
        {sessionExpired && (
          <button className="btn small" onClick={() => void reconnect()}>
            Sign in again
          </button>
        )}
        {error && (
          <button className="btn small ghost" onClick={clearError}>
            Dismiss
          </button>
        )}
      </span>
    </div>
  )
}

export default function App() {
  const { phase } = useApp()
  return (
    <>
      <Screens />
      <PwaNotices aboveNav={phase === 'ready'} />
    </>
  )
}

const PAGE_TITLES: Record<PageId, string> = {
  correlation: 'Correlations',
  history: 'History',
  items: 'Items',
  settings: 'Settings',
}

function Screens() {
  const { phase, loadingMessage } = useApp()
  const [page, setPage] = useState<PageId>('correlation')
  // Which Settings group is open; null shows the group list.
  const [section, setSection] = useState<SettingsSection | null>(null)
  const [tracking, setTracking] = useState(false)

  useEffect(() => {
    if (phase === 'signed-out') document.title = 'Sign in · Correlator'
    else if (phase === 'loading') document.title = 'Loading · Correlator'
    else document.title = `${PAGE_TITLES[page]} · Correlator`
  }, [page, phase])

  if (phase === 'signed-out') return <SignInScreen />

  if (phase === 'loading') {
    return (
      <div className="center-screen">
        <div className="spinner" aria-hidden />
        <p>{loadingMessage}</p>
      </div>
    )
  }

  const navigate: Navigate = (next, nextSection) => {
    setPage(next)
    setSection(next === 'settings' ? (nextSection ?? null) : null)
    window.scrollTo(0, 0)
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <h1 className="brand">Correlator</h1>
          <SaveStatus />
        </div>
      </header>
      <main className="content">
        <Banners />
        <DailyReminder onTrack={() => setTracking(true)} />
        {page === 'correlation' && <CorrelationPage onNavigate={navigate} />}
        {page === 'history' && <HistoryPage />}
        {page === 'items' && <ItemsPage />}
        {page === 'settings' && <SettingsPage section={section} onSection={setSection} />}
      </main>
      <BottomNav
        page={page}
        // Tapping the current tab pops back to its root (e.g. out of a Settings group).
        onSelect={(next) => navigate(next)}
        onTrack={() => setTracking(true)}
      />
      {tracking && <TrackSheet onClose={() => setTracking(false)} onNavigate={navigate} />}
    </div>
  )
}
