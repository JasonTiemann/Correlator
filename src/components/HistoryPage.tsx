import { useMemo, useState } from 'react'
import {
  dailyValue,
  formatItemValue,
  formatNumber,
  formatWithUnit,
  scheduledValueForDate,
} from '../lib/aggregate'
import {
  breakdownLabel,
  breakdownsOf,
  filterByBreakdown,
  formatChoices,
  type Breakdown,
} from '../lib/categories'
import {
  addDays,
  dayRange,
  formatDayLabel,
  formatShortDate,
  formatTime,
  todayKey,
} from '../lib/dates'
import { useApp } from '../state/app'
import { displayItemUnit, displayItemValue } from '../lib/units'
import type { Entry, Item, Settings, UnitSystem } from '../types'

type Range = 'today' | 'week' | 'month' | 'year' | 'all'

const RANGES: { id: Range; label: string }[] = [
  { id: 'today', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
  { id: 'year', label: 'Year' },
  { id: 'all', label: 'All' },
]

/** Days covered by the fixed ranges, counting back from (and including) today. */
const RANGE_DAYS: Partial<Record<Range, number>> = { week: 7, month: 30, year: 365 }

interface Point {
  date: string
  value: number | null
}

function formatPointValue(item: Item, value: number | null, unitSystem: UnitSystem): string {
  if (value === null) return '—'
  if (item.type !== 'value') return formatItemValue(item, value)
  return formatWithUnit(value, displayItemUnit(item, unitSystem))
}

function BarChart({
  item,
  points,
  unitSystem,
}: {
  item: Item
  points: Point[]
  unitSystem: UnitSystem
}) {
  const W = 640
  const H = 180
  const padL = 36
  const padB = 22
  const padT = 8
  const values = points.map((p) => p.value).filter((v): v is number => v !== null)
  const hi = Math.max(1, ...values, item.max ?? -Infinity)
  const lo = item.type === 'value' ? Math.min(0, ...values) : 0
  const span = hi - lo || 1
  const bw = (W - padL) / Math.max(points.length, 1)
  const y = (v: number) => padT + (H - padT - padB) * (1 - (v - lo) / span)
  const zeroY = y(Math.max(lo, 0))
  const step = Math.max(1, Math.ceil(points.length / 7))

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${item.name} history`}>
      {[lo, (lo + hi) / 2, hi].map((t) => (
        <g key={t}>
          <line x1={padL} x2={W} y1={y(t)} y2={y(t)} className="grid" />
          <text x={padL - 6} y={y(t) + 4} textAnchor="end" className="axis">
            {formatNumber(t, 1)}
          </text>
        </g>
      ))}
      {points.map((p, i) => {
        const x = padL + i * bw
        return (
          <g key={p.date}>
            {p.value !== null && (
              <rect
                x={x + bw * 0.15}
                width={Math.max(1, bw * 0.7)}
                y={Math.min(y(p.value), zeroY)}
                height={Math.max(1, Math.abs(zeroY - y(p.value)))}
                rx={2}
                className={item.source === 'health' ? 'bar health' : 'bar'}
              >
                <title>{`${formatShortDate(p.date)}: ${formatPointValue(item, p.value, unitSystem)}`}</title>
              </rect>
            )}
            {i % step === 0 && (
              <text x={x + bw / 2} y={H - 6} textAnchor="middle" className="axis">
                {formatShortDate(p.date)}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}

function stats(item: Item, points: Point[]) {
  const tracked = points.filter((p) => p.value !== null) as { date: string; value: number }[]
  if (tracked.length === 0) return null
  const vals = tracked.map((p) => p.value)
  const sum = vals.reduce((a, b) => a + b, 0)
  return {
    days: tracked.length,
    avg: sum / vals.length,
    min: Math.min(...vals),
    max: Math.max(...vals),
    total: sum,
    done: item.type === 'boolean' ? vals.filter((v) => v > 0).length : 0,
  }
}

function buildPoints(
  item: Item,
  days: string[],
  byDate: Map<string, Entry[]> | undefined,
  settings: Settings,
  breakdown: Breakdown | null,
): Point[] {
  return days.map((date) => {
    const es = filterByBreakdown(byDate?.get(date) ?? [], breakdown)
    // Untracked days are gaps, except booleans/counters where "nothing" is a real zero.
    const raw = dailyValue(item, es, date, settings, breakdown === null)
    const value =
      raw !== null && item.type === 'value'
        ? displayItemValue(item, raw, settings.unitSystem).value
        : raw
    return { date, value }
  })
}

function EmptyHistory() {
  return (
    <div className="card empty">
      <h2>No history yet</h2>
      <p className="muted">Create an item and log something with the + button to see it here.</p>
    </div>
  )
}

/** What was logged on a specific day (today by default), with entries removable inline. */
function DayView() {
  const { items, grouped, settings, deleteEntries } = useApp()
  const today = todayKey()
  const [date, setDate] = useState(today)
  const isToday = date === today

  const logged = items
    .map((item) => ({
      item,
      entries: grouped.get(item.id)?.get(date) ?? [],
      scheduled: item.enabled ? scheduledValueForDate(item, date) : null,
    }))
    .filter((row) => row.entries.length > 0 || row.scheduled !== null)
  // Unmarked boolean/timestamp items default to false/0, so only value items can be missing.
  const notYet = items.filter(
    (i) =>
      i.enabled &&
      i.source === 'manual' &&
      i.type === 'value' &&
      !(grouped.get(i.id)?.get(date)?.length ?? 0) &&
      scheduledValueForDate(i, date) === null,
  )

  return (
    <div className="stack">
      <div className="date-nav">
        <button
          type="button"
          className="btn icon"
          onClick={() => setDate(addDays(date, -1))}
          aria-label="Previous day"
        >
          ‹
        </button>
        <div className="date-label">
          <strong>{formatDayLabel(date)}</strong>
          <input
            type="date"
            value={date}
            max={today}
            onChange={(e) =>
              e.target.value && setDate(e.target.value > today ? today : e.target.value)
            }
            aria-label="Pick a date"
          />
        </div>
        <button
          type="button"
          className="btn icon"
          onClick={() => setDate(addDays(date, 1))}
          disabled={date >= today}
          aria-label="Next day"
        >
          ›
        </button>
        {!isToday && (
          <button type="button" className="btn small" onClick={() => setDate(today)}>
            Today
          </button>
        )}
      </div>

      {logged.length === 0 ? (
        <div className="card empty">
          <h3>{isToday ? 'Nothing logged today' : 'Nothing logged on this day'}</h3>
          <p className="muted">Tap the + button to log something.</p>
        </div>
      ) : (
        <ul className="stack plain-list">
          {logged.map(({ item, entries, scheduled }) => {
            const sorted = [...entries].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
            return (
              <li key={item.id} className="card stack-sm">
                <div className="item-head">
                  <h3>
                    <span className="item-name-text">{item.name}</span>
                    {item.source === 'health' && <span className="badge health">Google Health</span>}
                    {scheduled !== null && (
                      <span className="badge">
                        {entries.length > 0 ? 'Overridden' : 'Scheduled'}
                      </span>
                    )}
                  </h3>
                  <strong className="item-summary">
                    {formatItemValue(item, dailyValue(item, entries, date, settings), settings.unitSystem)}
                  </strong>
                </div>
                {item.source === 'manual' && (
                  <ul className="entry-list">
                    {sorted.map((e) => (
                      <li key={e.id}>
                        <span className="entry-time">
                          {item.type === 'boolean'
                            ? (e.value ?? 1) > 0
                              ? 'Done'
                              : 'No'
                            : formatTime(e.timestamp)}
                        </span>
                        {formatChoices(item, e.choices) && (
                          <span className="entry-choices">{formatChoices(item, e.choices)}</span>
                        )}
                        {item.type === 'value' && e.value !== null && (
                          <span className="entry-value">{formatWithUnit(e.value, item.unit)}</span>
                        )}
                        <button
                          className="icon-btn"
                          onClick={() => void deleteEntries([e.id])}
                          aria-label={`Delete ${item.name} entry`}
                          title="Delete entry"
                        >
                          ×
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}

      {notYet.length > 0 && (
        <p className="muted small-text">
          {isToday ? 'Not logged yet today:' : 'Not logged on this day:'}{' '}
          {notYet.map((i) => i.name).join(', ')}
        </p>
      )}
    </div>
  )
}

/** Week / month / year / all: per-item chart, stats and the entries in that window. */
function TrendView({ range }: { range: Exclude<Range, 'today'> }) {
  const { items, grouped, settings, deleteEntries } = useApp()
  const [selected, setSelected] = useState<string>('')
  // Index into the item's breakdowns; -1 means the item as a whole.
  const [breakdownIndex, setBreakdownIndex] = useState(-1)

  const item = items.find((i) => i.id === selected) ?? items[0]
  const byDate = item ? grouped.get(item.id) : undefined
  const days = useMemo(() => {
    const today = todayKey()
    const fixed = RANGE_DAYS[range]
    if (fixed) return dayRange(addDays(today, -(fixed - 1)), today)
    // "All" starts at the item's first entry, but never shows fewer than a week.
    let first = addDays(today, -6)
    for (const d of byDate?.keys() ?? []) if (d < first) first = d
    return dayRange(first, today)
  }, [range, byDate])

  if (!item) return <EmptyHistory />

  const breakdowns = breakdownsOf(item)
  const breakdown = breakdowns[breakdownIndex] ?? null
  const points = buildPoints(item, days, byDate, settings, breakdown)
  const s = stats(item, points)
  const inRange = filterByBreakdown([...(byDate?.values() ?? [])].flat(), breakdown).filter(
    (e) => e.date >= days[0],
  )
  const recentEntries = inRange.sort((a, b) => b.timestamp.localeCompare(a.timestamp)).slice(0, 50)

  return (
    <div className="stack">
      <div className="card row gap wrap">
        <label className="field grow">
          <span>Item</span>
          <select
            value={item.id}
            onChange={(e) => {
              setSelected(e.target.value)
              setBreakdownIndex(-1)
            }}
          >
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name}
                {i.enabled ? '' : ' (paused)'}
              </option>
            ))}
          </select>
        </label>
        {breakdowns.length > 0 && (
          <label className="field grow">
            <span>Sub-category</span>
            <select
              value={breakdownIndex}
              onChange={(e) => setBreakdownIndex(Number(e.target.value))}
            >
              <option value={-1}>All entries</option>
              {breakdowns.map((b, i) => (
                <option key={breakdownLabel(b)} value={i}>
                  {breakdownLabel(b)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      <section className="card stack-sm">
        <BarChart item={item} points={points} unitSystem={settings.unitSystem} />
        {s ? (
          <dl className="stats">
            <div>
              <dt>{item.type === 'boolean' ? 'Days done' : 'Days tracked'}</dt>
              <dd>{item.type === 'boolean' ? `${s.done} / ${days.length}` : s.days}</dd>
            </div>
            {item.type !== 'boolean' && (
              <>
                <div>
                  <dt>Average</dt>
                  <dd>{formatPointValue(item, s.avg, settings.unitSystem)}</dd>
                </div>
                <div>
                  <dt>Low</dt>
                  <dd>{formatPointValue(item, s.min, settings.unitSystem)}</dd>
                </div>
                <div>
                  <dt>High</dt>
                  <dd>{formatPointValue(item, s.max, settings.unitSystem)}</dd>
                </div>
              </>
            )}
          </dl>
        ) : (
          <p className="muted">No data in this range.</p>
        )}
      </section>

      {item.source === 'manual' && recentEntries.length > 0 && (
        <section className="card stack-sm">
          <h3>Entries</h3>
          <ul className="entry-list wide">
            {recentEntries.map((e) => (
              <li key={e.id}>
                <span className="entry-time">
                  {formatShortDate(e.date)}
                  {item.type !== 'boolean' && ` · ${formatTime(e.timestamp)}`}
                </span>
                {formatChoices(item, e.choices) && (
                  <span className="entry-choices">{formatChoices(item, e.choices)}</span>
                )}
                <span className="entry-value">
                  {item.type === 'timestamp' || item.type === 'boolean'
                    ? ''
                    : formatItemValue(item, e.value)}
                </span>
                <button
                  className="icon-btn"
                  onClick={() => void deleteEntries([e.id])}
                  aria-label="Delete entry"
                  title="Delete entry"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
          {inRange.length > recentEntries.length && (
            <p className="muted small-text">Showing the latest {recentEntries.length} entries.</p>
          )}
        </section>
      )}
    </div>
  )
}

export function HistoryPage() {
  const { items } = useApp()
  const [range, setRange] = useState<Range>('today')

  return (
    <div className="stack">
      <div className="segmented full" role="group" aria-label="Time range">
        {RANGES.map((r) => (
          <button
            key={r.id}
            className={range === r.id ? 'active' : ''}
            aria-pressed={range === r.id}
            onClick={() => setRange(r.id)}
          >
            {r.label}
          </button>
        ))}
      </div>
      {items.length === 0 ? (
        <EmptyHistory />
      ) : range === 'today' ? (
        <DayView />
      ) : (
        <TrendView range={range} />
      )}
    </div>
  )
}

