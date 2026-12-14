import { useState } from 'react'
import { HealthPage } from './components/HealthPage'
import { HistoryPage } from './components/HistoryPage'
import { ItemsPage } from './components/ItemsPage'
import { PwaNotices } from './components/PwaNotices'
import { SettingsPage } from './components/SettingsPage'
import { SignInScreen } from './components/SignInScreen'
import { TrackPage } from './components/TrackPage'
import { useApp } from './state/app'

export type PageId = 'track' | 'history' | 'items' | 'health' | 'settings'

const PAGES: { id: PageId; label: string }[] = [
  { id: 'track', label: 'Track' },
  { id: 'history', label: 'History' },
  { id: 'items', label: 'Items' },
  { id: 'health', label: 'Health' },
  { id: 'settings', label: 'Settings' },
]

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
  return (
    <>
      <Screens />
      <PwaNotices />
    </>
  )
}

function Screens() {
  const { phase, loadingMessage } = useApp()
  const [page, setPage] = useState<PageId>('track')

  if (phase === 'signed-out') return <SignInScreen />

  if (phase === 'loading') {
    return (
      <div className="center-screen">
        <div className="spinner" aria-hidden />
        <p>{loadingMessage}</p>
      </div>
    )
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <h1 className="brand">Correlator</h1>
          <SaveStatus />
        </div>
        <nav className="tabs" aria-label="Main">
          {PAGES.map((p) => (
            <button
              key={p.id}
              className={`tab ${page === p.id ? 'active' : ''}`}
              aria-current={page === p.id ? 'page' : undefined}
              onClick={() => setPage(p.id)}
            >
              {p.label}
            </button>
          ))}
        </nav>
      </header>
      <main className="content">
        <Banners />
        {page === 'track' && <TrackPage onNavigate={setPage} />}
        {page === 'history' && <HistoryPage onNavigate={setPage} />}
        {page === 'items' && <ItemsPage />}
        {page === 'health' && <HealthPage />}
        {page === 'settings' && <SettingsPage />}
      </main>
    </div>
  )
}
