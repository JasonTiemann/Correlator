import { HEALTH_SCOPE_LABELS, type HealthScopeGroup } from '../lib/google/auth'
import { HEALTH_METRICS } from '../lib/healthCatalog'
import { convertMetricUnit } from '../lib/units'
import { useApp } from '../state/app'

const GROUP_ORDER: HealthScopeGroup[] = ['activity', 'metrics', 'nutrition', 'sleep']

export function HealthPage() {
  const {
    health,
    items,
    connectHealth,
    disconnectHealth,
    setHealthMetric,
    setHealthMetrics,
    syncHealth,
    settings,
  } = useApp()

  const itemFor = (key: string) =>
    items.find((i) => i.source === 'health' && i.healthKey === key)
  const isOn = (key: string) => !!itemFor(key)?.enabled

  // Before connecting every metric can be chosen; afterwards only those whose permission was granted.
  const canSelect = (group: HealthScopeGroup) => !health.connected || health.granted.includes(group)
  const selectable = HEALTH_METRICS.filter((m) => canSelect(m.scope))
  const selectedCount = selectable.filter((m) => isOn(m.key)).length
  const allSelected = selectable.length > 0 && selectedCount === selectable.length
  const someSelected = selectedCount > 0 && !allSelected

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

      <section className="card">
        <div className="metric-row select-all">
          <div className="grow">
            <strong>Select all</strong>
            <div className="muted small-text">
              {selectedCount} of {selectable.length} metrics selected
            </div>
          </div>
          <label className="switch">
            <input
              type="checkbox"
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected
              }}
              disabled={selectable.length === 0}
              onChange={() =>
                void setHealthMetrics(
                  selectable.map((m) => m.key),
                  !allSelected,
                )
              }
              aria-label="Select all Google Health metrics"
            />
            <span className="slider" />
          </label>
        </div>
      </section>

      {GROUP_ORDER.map((group) => {
        const metrics = HEALTH_METRICS.filter((m) => m.scope === group)
        const granted = canSelect(group)
        const groupAllOn = metrics.every((m) => isOn(m.key))
        return (
          <section key={group} className="card stack-sm">
            <div className="item-head">
              <h3>{HEALTH_SCOPE_LABELS[group]}</h3>
              <button
                className="btn small ghost"
                disabled={!granted}
                onClick={() =>
                  void setHealthMetrics(
                    metrics.map((m) => m.key),
                    !groupAllOn,
                  )
                }
              >
                {groupAllOn ? 'Clear all' : 'Select all'}
              </button>
            </div>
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
                        {m.description} · {convertMetricUnit(m.unit, settings.unitSystem)}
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
