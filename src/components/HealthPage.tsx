import { HEALTH_SCOPE_LABELS, type HealthScopeGroup } from '../lib/google/auth'
import { HEALTH_METRICS } from '../lib/healthCatalog'
import { useApp } from '../state/app'

const GROUP_ORDER: HealthScopeGroup[] = ['activity', 'metrics', 'nutrition', 'sleep']

export function HealthPage() {
  const { health, items, connectHealth, disconnectHealth, setHealthMetric, syncHealth, settings } =
    useApp()

  const itemFor = (key: string) =>
    items.find((i) => i.source === 'health' && i.healthKey === key)

  return (
    <div className="stack">
      <section className="card stack-sm">
        <div className="item-head">
          <h2>Google Health</h2>
          <span className={`pill ${health.connected ? 'ok' : ''}`}>
            {health.connected ? 'Connected' : 'Not connected'}
          </span>
        </div>

        {!health.connected ? (
          <>
            <p className="muted">
              Pull daily values like steps, sleep and heart rate into Correlator. You choose which
              ones to track below. Data is read-only and goes straight into your Google Sheet.
            </p>
            <ul className="hints">
              <li>
                Before connecting, open the <strong>Google Health</strong> app and sign in with the
                Google account you will use here.
              </li>
              <li>
                Your Google connection lasts about an hour. Reconnect any time to sync fresh data.
              </li>
            </ul>
            <div>
              <button
                className="btn primary"
                onClick={() => void connectHealth()}
                disabled={health.connecting}
              >
                {health.connecting ? 'Connecting…' : 'Connect Google Health'}
              </button>
            </div>
          </>
        ) : (
          <>
            <p className="muted">
              Syncing the last {settings.healthSyncDays} days.{' '}
              {health.lastSync
                ? `Last synced ${health.lastSync.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
                : 'Not synced yet.'}
            </p>
            <div className="row gap">
              <button
                className="btn primary"
                onClick={() => void syncHealth()}
                disabled={health.syncing}
              >
                {health.syncing ? 'Syncing…' : 'Sync now'}
              </button>
              <button className="btn ghost" onClick={disconnectHealth}>
                Disconnect
              </button>
            </div>
            {health.granted.length < GROUP_ORDER.length && (
              <p className="muted small-text">
                Some permissions were not granted. Metrics that need them are unavailable.{' '}
                <button className="btn link" onClick={() => void connectHealth(true)}>
                  Review permissions
                </button>
              </p>
            )}
          </>
        )}

        {health.message && (
          <div className="banner error" role="alert">
            {health.message}
          </div>
        )}
      </section>

      {GROUP_ORDER.map((group) => {
        const metrics = HEALTH_METRICS.filter((m) => m.scope === group)
        const granted = !health.connected || health.granted.includes(group)
        return (
          <section key={group} className="card stack-sm">
            <h3>{HEALTH_SCOPE_LABELS[group]}</h3>
            <ul className="plain-list metric-list">
              {metrics.map((m) => {
                const item = itemFor(m.key)
                const on = !!item?.enabled
                const err = item ? health.errors[item.id] : undefined
                return (
                  <li key={m.key} className="metric-row">
                    <div className="grow">
                      <strong>{m.label}</strong>
                      <div className="muted small-text">
                        {m.description} · {m.unit}
                      </div>
                      {err && <div className="field-error small-text">Sync failed: {err}</div>}
                      {!granted && (
                        <div className="muted small-text">Permission not granted</div>
                      )}
                    </div>
                    <label className="switch">
                      <input
                        type="checkbox"
                        checked={on}
                        disabled={!granted}
                        onChange={(e) => void setHealthMetric(m.key, e.target.checked)}
                        aria-label={`Track ${m.label} from Google Health`}
                      />
                      <span className="slider" />
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </div>
  )
}
