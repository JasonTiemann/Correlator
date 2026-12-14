import { useMemo, useState } from 'react'
import type { PageId } from '../App'
import { dailyValue, formatItemValue, formatNumber } from '../lib/aggregate'
import {
  breakdownLabel,
  breakdownsOf,
  filterByBreakdown,
  formatChoices,
  type Breakdown,
} from '../lib/categories'
import { addDays, dayRange, formatShortDate, formatTime, todayKey } from '../lib/dates'
import { useApp } from '../state/app'
import type { Entry, Item, Settings } from '../types'

const RANGES = [7, 14, 30, 90] as const

interface Point {
  date: string
  value: number | null
}

function BarChart({ item, points }: { item: Item; points: Point[] }) {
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
                <title>{`${formatShortDate(p.date)}: ${formatItemValue(item, p.value)}`}</title>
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
    const v = dailyValue(item, es, date, settings)
    return { date, value: v }
  })
}

export function HistoryPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const { items, grouped, settings, deleteEntries } = useApp()
  const [selected, setSelected] = useState<string>('')
  const [range, setRange] = useState<(typeof RANGES)[number]>(30)
  // Index into the item's breakdowns; -1 means the item as a whole.
  const [breakdownIndex, setBreakdownIndex] = useState(-1)

  const item = items.find((i) => i.id === selected) ?? items[0]
  const days = useMemo(() => {
    const today = todayKey()
    return dayRange(addDays(today, -(range - 1)), today)
  }, [range])

  if (!item) {
    return (
      <div className="card empty">
        <h2>No history yet</h2>
        <p className="muted">Create an item and log something to see trends here.</p>
        <button className="btn primary" onClick={() => onNavigate('items')}>
          Create an item
        </button>
      </div>
    )
  }

  const byDate = grouped.get(item.id)
  const breakdowns = breakdownsOf(item)
  const breakdown = breakdowns[breakdownIndex] ?? null
  const points = buildPoints(item, days, byDate, settings, breakdown)
  const s = stats(item, points)
  const recent = filterByBreakdown([...(byDate?.values() ?? [])].flat(), breakdown)
  const recentEntries = recent
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 25)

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
        <div className="field">
          <span>Range</span>
          <div className="segmented" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button
                key={r}
                className={range === r ? 'active' : ''}
                aria-pressed={range === r}
                onClick={() => setRange(r)}
              >
                {r}d
              </button>
            ))}
          </div>
        </div>
      </div>

      <section className="card stack-sm">
        <BarChart item={item} points={points} />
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
                  <dd>{formatItemValue(item, s.avg)}</dd>
                </div>
                <div>
                  <dt>Low</dt>
                  <dd>{formatItemValue(item, s.min)}</dd>
                </div>
                <div>
                  <dt>High</dt>
                  <dd>{formatItemValue(item, s.max)}</dd>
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
          <h3>Recent entries</h3>
          <ul className="entry-list wide">
            {recentEntries.map((e) => (
              <li key={e.id}>
                <span className="entry-time">
                  {formatShortDate(e.date)} · {formatTime(e.timestamp)}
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
        </section>
      )}
    </div>
  )
}
