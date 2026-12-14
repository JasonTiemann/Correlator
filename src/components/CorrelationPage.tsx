import { useApp } from '../state/app'
import type { Navigate } from '../nav'

// Placeholder thresholds until the real correlation rules are decided.
const MIN_ITEMS = 2
const MIN_DAYS = 14

/** Skeleton: the real analysis lands here once we have settled what to compute. */
export function CorrelationPage({ onNavigate }: { onNavigate: Navigate }) {
  const { items, entries } = useApp()

  const trackedItems = new Set(entries.map((e) => e.itemId)).size
  const trackedDays = new Set(entries.map((e) => e.date)).size
  const hasItems = items.some((i) => i.enabled)

  return (
    <div className="stack">
      <h2 className="section-title">Correlations</h2>
      <section className="card empty">
        <h3>No correlations yet</h3>
        <p className="muted">
          Keep tracking. Once there is enough data across your items, the strongest links between
          them will show up here.
        </p>
        <dl className="stats progress-stats">
          <div>
            <dt>Items with data</dt>
            <dd>
              {trackedItems} / {MIN_ITEMS}
            </dd>
          </div>
          <div>
            <dt>Days tracked</dt>
            <dd>
              {trackedDays} / {MIN_DAYS}
            </dd>
          </div>
        </dl>
        {!hasItems && (
          <div className="row gap center">
            <button className="btn primary" onClick={() => onNavigate('items')}>
              Create an item
            </button>
            <button className="btn" onClick={() => onNavigate('settings', 'health')}>
              Connect Google Health
            </button>
          </div>
        )}
      </section>
    </div>
  )
}
