import { useState } from 'react'
import type { PageId } from '../App'
import { addDays, formatDayLabel, todayKey } from '../lib/dates'
import { useApp } from '../state/app'
import type { Entry, Item } from '../types'
import { BooleanCard, HealthRow, PercentCard, TimestampCard, ValueCard } from './ItemCards'

const EMPTY: Entry[] = []

export function TrackPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { items, grouped, settings, health } = useApp()
  const [date, setDate] = useState(todayKey())
  const today = todayKey()

  const manual = items.filter((i) => i.enabled && i.source === 'manual')
  const fromHealth = items.filter((i) => i.enabled && i.source === 'health')
  const entriesFor = (item: Item) => grouped.get(item.id)?.get(date) ?? EMPTY

  return (
    <div className="stack">
      <div className="date-nav">
        <button className="btn icon" onClick={() => setDate(addDays(date, -1))} aria-label="Previous day">
          ‹
        </button>
        <div className="date-label">
          <strong>{formatDayLabel(date)}</strong>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) => e.target.value && setDate(e.target.value > today ? today : e.target.value)}
            aria-label="Pick a date"
          />
        </div>
        <button
          className="btn icon"
          onClick={() => setDate(addDays(date, 1))}
          disabled={date >= today}
          aria-label="Next day"
        >
          ›
        </button>
        {date !== today && (
          <button className="btn small" onClick={() => setDate(today)}>
            Today
          </button>
        )}
      </div>

      {manual.length === 0 && fromHealth.length === 0 && (
        <div className="card empty">
          <h2>Nothing to track yet</h2>
          <p className="muted">
            Correlator starts empty — you decide what matters. Create your first item, or turn on
            metrics from Google Health.
          </p>
          <div className="row gap center">
            <button className="btn primary" onClick={() => onNavigate('items')}>
              Create an item
            </button>
            <button className="btn" onClick={() => onNavigate('health')}>
              Connect Google Health
            </button>
          </div>
        </div>
      )}

      {manual.map((item) => {
        const props = { item, date, entries: entriesFor(item), settings }
        switch (item.type) {
          case 'boolean':
            return <BooleanCard key={item.id} {...props} />
          case 'percent':
            return <PercentCard key={item.id} {...props} />
          case 'timestamp':
            return <TimestampCard key={item.id} {...props} />
          case 'value':
            return <ValueCard key={item.id} {...props} />
        }
      })}

      {fromHealth.length > 0 && (
        <section className="card">
          <div className="item-head">
            <h3>From Google Health</h3>
            {!health.connected && (
              <button className="btn small" onClick={() => onNavigate('health')}>
                Connect to sync
              </button>
            )}
          </div>
          <ul className="health-list">
            {fromHealth.map((item) => (
              <HealthRow
                key={item.id}
                item={item}
                date={date}
                entries={entriesFor(item)}
                settings={settings}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
