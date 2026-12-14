import { useState } from 'react'
import { getClientId, setClientId } from '../lib/google/auth'
import { useApp } from '../state/app'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const SYNC_DAYS = [7, 14, 30, 60, 90, 180, 365]

function formatHour(h: number): string {
  const d = new Date()
  d.setHours(h, 0, 0, 0)
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

export function SettingsPage() {
  const { user, sheetUrl, settings, saveSettings, signOut, reload } = useApp()
  const [clientId, setClientIdState] = useState(getClientId())
  const [saved, setSaved] = useState(false)

  return (
    <div className="stack">
      <section className="card stack-sm">
        <h2>Account</h2>
        <div className="row gap center-v">
          {user?.picture && <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />}
          <div className="grow">
            <strong>{user?.name}</strong>
            <div className="muted small-text">{user?.email}</div>
          </div>
          <button className="btn" onClick={signOut}>
            Sign out
          </button>
        </div>
      </section>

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

      <section className="card stack-sm">
        <h2>Tracking</h2>
        <label className="field">
          <span>Day starts at (used to time-weight Percent items)</span>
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
          A percent entry counts for the hours since your previous entry that day. The first entry
          counts for the hours since this time.
        </p>
        <label className="field">
          <span>Google Health: days to sync</span>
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

      <section className="card stack-sm">
        <h2>Google OAuth client</h2>
        <p className="muted small-text">
          Stored only in this browser. Changing it takes effect the next time you sign in.
        </p>
        <label className="field">
          <span>Client ID</span>
          <input
            value={clientId}
            onChange={(e) => {
              setClientIdState(e.target.value)
              setSaved(false)
            }}
            spellCheck={false}
          />
        </label>
        <div className="row gap center-v">
          <button
            className="btn"
            onClick={() => {
              setClientId(clientId)
              setSaved(true)
            }}
          >
            Save client ID
          </button>
          {saved && <span className="muted small-text">Saved. Sign out and back in to use it.</span>}
        </div>
      </section>
    </div>
  )
}
