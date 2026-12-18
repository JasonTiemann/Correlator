import { useState, type ReactNode } from 'react'
import { promptInstall, usePwa } from '../lib/pwa'
import type { SettingsSection } from '../nav'
import { useApp } from '../state/app'
import { UNIT_SYSTEM_LABELS, type UnitSystem } from '../types'
import { HealthPage } from './HealthPage'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const SYNC_DAYS = [7, 14, 30, 60, 90, 180, 365]
const UNIT_SYSTEMS: UnitSystem[] = ['metric', 'imperial']

function formatHour(h: number): string {
  const d = new Date()
  d.setHours(h, 0, 0, 0)
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function InstallSection() {
  const { canInstall } = usePwa()
  return (
    <section className="card stack-sm">
      <h2>Install Correlator</h2>
      {canInstall ? (
        <>
          <p className="muted">
            Add Correlator to your home screen or desktop for a full-screen app that opens
            instantly.
          </p>
          <div>
            <button className="btn primary" onClick={() => void promptInstall()}>
              Install app
            </button>
          </div>
        </>
      ) : (
        <p className="muted">
          To install on iPhone or iPad, tap the <strong>Share</strong> button in Safari, then{' '}
          <strong>Add to Home Screen</strong>.
        </p>
      )}
    </section>
  )
}

function AccountSection() {
  const { user, signOut } = useApp()
  return (
    <section className="card stack-sm">
      <h2>Account</h2>
      <div className="row gap center-v">
        {user?.picture && (
          <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />
        )}
        <div className="grow">
          <strong>{user?.name}</strong>
          <div className="muted small-text">{user?.email}</div>
        </div>
        <button className="btn" onClick={signOut}>
          Sign out
        </button>
      </div>
    </section>
  )
}

function DataSection() {
  const { sheetUrl, reload } = useApp()
  return (
    <section className="card stack-sm">
      <h2>Your data</h2>
      <p className="muted">
        Everything you track is stored in a Google Sheet in your own Drive. Correlator keeps no
        copy on any server, and only reads data into this page while it is open.
      </p>
      <div className="row gap">
        {sheetUrl && (
          <a className="btn" href={sheetUrl} target="_blank" rel="noreferrer">
            Open spreadsheet
          </a>
        )}
        <button className="btn" onClick={() => void reload()}>
          Refresh from sheet
        </button>
      </div>
    </section>
  )
}

function TrackingSection() {
  const { settings, saveSettings } = useApp()
  const supportsNotifications = typeof Notification !== 'undefined'
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    supportsNotifications ? Notification.permission : 'unsupported',
  )

  const requestNotifications = async () => {
    if (!supportsNotifications) return
    try {
      setNotifPerm(await Notification.requestPermission())
    } catch {
      /* ignored */
    }
  }

  return (
    <section className="card stack-sm">
      <h2>Tracking</h2>
      <label className="field">
        <span>Day starts at (used to time-weight Value items)</span>
        <select
          value={settings.dayStartHour}
          onChange={(e) => void saveSettings({ ...settings, dayStartHour: Number(e.target.value) })}
        >
          {HOURS.map((h) => (
            <option key={h} value={h}>
              {formatHour(h)}
            </option>
          ))}
        </select>
      </label>
      <p className="muted small-text">
        A value entry counts for the hours since your previous entry that day. The first entry
        counts for the hours since this time.
      </p>
      <div className="field">
        <span>Units (for Google Health metrics)</span>
        <div className="segmented full" role="group" aria-label="Unit system">
          {UNIT_SYSTEMS.map((u) => (
            <button
              key={u}
              type="button"
              className={settings.unitSystem === u ? 'active' : ''}
              onClick={() => void saveSettings({ ...settings, unitSystem: u })}
            >
              {UNIT_SYSTEM_LABELS[u]}
            </button>
          ))}
        </div>
      </div>

      <div className="field" style={{ paddingTop: '0.5rem', borderTop: '1px solid var(--border)' }}>
        <div className="row gap center-v">
          <span className="grow">Daily missing-data reminder</span>
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.reminderEnabled}
              onChange={(e) =>
                void saveSettings({ ...settings, reminderEnabled: e.target.checked })
              }
              aria-label="Enable daily missing-data reminder"
            />
            <span className="slider" />
          </label>
        </div>
        {settings.reminderEnabled && (
          <div className="stack-sm">
            <label className="field">
              <span>Reminder time (defaults to 9:00 PM)</span>
              <input
                type="time"
                value={settings.reminderTime}
                onChange={(e) => {
                  if (e.target.value) {
                    void saveSettings({ ...settings, reminderTime: e.target.value })
                  }
                }}
              />
            </label>
            <p className="muted small-text">
              Shows an alert at or after this time when you open Correlator and today is missing
              data for any unscheduled manual item.
            </p>
            {notifPerm === 'default' && (
              <div>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => void requestNotifications()}
                >
                  Enable browser notifications
                </button>
              </div>
            )}
            {notifPerm === 'granted' && (
              <p className="muted small-text">Browser popup notifications are enabled.</p>
            )}
            {notifPerm === 'denied' && (
              <p className="muted small-text">
                Browser notifications are blocked in your browser settings. You’ll still see the
                in-app reminder banner.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function CorrelationsSection() {
  const { settings, saveSettings } = useApp()
  const disallowed = settings.disallowedCorrelations

  const allowPair = (pairKey: string) => {
    void saveSettings({
      ...settings,
      disallowedCorrelations: disallowed.filter((d) => d.pairKey !== pairKey),
    })
  }

  const restoreAll = () => {
    void saveSettings({ ...settings, disallowedCorrelations: [] })
  }

  return (
    <section className="card stack-sm">
      <div className="row gap center-v">
        <h2 className="grow">Disallowed correlations</h2>
        {disallowed.length > 1 && (
          <button className="btn small ghost" onClick={restoreAll}>
            Restore all
          </button>
        )}
      </div>
      {disallowed.length === 0 ? (
        <p className="muted">
          No disallowed correlations. You can disallow any correlation from the Correlations tab
          to hide it, and restore it here at any time.
        </p>
      ) : (
        <ul className="health-list">
          {disallowed.map((d) => (
            <li key={d.pairKey} className="health-row center-v">
              <span className="grow">
                {d.labelA} ↔ {d.labelB}
              </span>
              <button
                className="btn small"
                onClick={() => allowPair(d.pairKey)}
                aria-label={`Allow correlation between ${d.labelA} and ${d.labelB}`}
              >
                Allow
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function HealthSection() {
  const { settings, saveSettings } = useApp()
  return (
    <>
      <HealthPage />
      <section className="card stack-sm">
        <h3>Sync window</h3>
        <label className="field">
          <span>Days to sync from Google Health</span>
          <select
            value={settings.healthSyncDays}
            onChange={(e) =>
              void saveSettings({ ...settings, healthSyncDays: Number(e.target.value) })
            }
          >
            {[...new Set([...SYNC_DAYS, settings.healthSyncDays])]
              .sort((a, b) => a - b)
              .map((d) => (
                <option key={d} value={d}>
                  Last {d} days
                </option>
              ))}
          </select>
        </label>
      </section>
    </>
  )
}

interface Group {
  id: SettingsSection
  title: string
  description: string
  render: () => ReactNode
}

const GROUPS: Group[] = [
  {
    id: 'account',
    title: 'Account',
    description: 'Signed-in Google account and sign out',
    render: () => <AccountSection />,
  },
  {
    id: 'tracking',
    title: 'Tracking',
    description: 'Day start, units and daily reminder',
    render: () => <TrackingSection />,
  },
  {
    id: 'correlations',
    title: 'Correlations',
    description: 'Manage disallowed correlations',
    render: () => <CorrelationsSection />,
  },
  {
    id: 'health',
    title: 'Google Health',
    description: 'Connection, metrics and sync',
    render: () => <HealthSection />,
  },
  {
    id: 'data',
    title: 'Your data',
    description: 'Your spreadsheet and refreshing it',
    render: () => <DataSection />,
  },
  {
    id: 'install',
    title: 'Install app',
    description: 'Add Correlator to your home screen',
    render: () => <InstallSection />,
  },
]

export function SettingsPage({
  section,
  onSection,
}: {
  section: SettingsSection | null
  onSection: (s: SettingsSection | null) => void
}) {
  const { canInstall, installed, needsIosInstructions } = usePwa()
  const installable = !installed && (canInstall || needsIosInstructions)
  const groups = GROUPS.filter((g) => g.id !== 'install' || installable)
  const open = groups.find((g) => g.id === section)

  if (open) {
    return (
      <div className="stack">
        <div className="row gap center-v">
          <button
            className="btn small ghost"
            onClick={() => {
              onSection(null)
              window.scrollTo(0, 0)
            }}
          >
            ‹ Settings
          </button>
          <h2 className="grow">{open.title}</h2>
        </div>
        {open.render()}
      </div>
    )
  }

  return (
    <div className="stack">
      <h2 className="section-title">Settings</h2>
      <ul className="menu-list card">
        {groups.map((g) => (
          <li key={g.id}>
            <button
              className="menu-item"
              onClick={() => {
                onSection(g.id)
                window.scrollTo(0, 0)
              }}
            >
              <span className="grow">
                <strong>{g.title}</strong>
                <span className="muted small-text">{g.description}</span>
              </span>
              <span className="menu-chevron" aria-hidden>
                ›
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
