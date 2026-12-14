import { useState, type ReactNode } from 'react'
import { dailyValue, formatItemValue, formatNumber } from '../lib/aggregate'
import { combineDateAndTime, formatTime, timeInputValue, todayKey } from '../lib/dates'
import { useApp } from '../state/app'
import type { Entry, Item, Settings } from '../types'

interface CardProps {
  item: Item
  date: string
  entries: Entry[]
  settings: Settings
}

/** The time a new entry defaults to: now for today, noon for past days. */
function defaultTime(date: string): string {
  return date === todayKey() ? timeInputValue(new Date()) : '12:00'
}

function EntryList({
  entries,
  item,
  showValue,
}: {
  entries: Entry[]
  item: Item
  showValue: boolean
}) {
  const { deleteEntries } = useApp()
  if (entries.length === 0) return null
  const sorted = [...entries].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
  return (
    <ul className="entry-list">
      {sorted.map((e) => (
        <li key={e.id}>
          <span className="entry-time">{formatTime(e.timestamp)}</span>
          {showValue && e.value !== null && (
            <span className="entry-value">
              {item.type === 'percent'
                ? `${formatNumber(e.value, 1)}%`
                : `${formatNumber(e.value)}${item.unit ? ` ${item.unit}` : ''}`}
            </span>
          )}
          <button
            className="icon-btn"
            onClick={() => void deleteEntries([e.id])}
            aria-label={`Delete entry at ${formatTime(e.timestamp)}`}
            title="Delete entry"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  )
}

function CardShell({
  item,
  summary,
  children,
}: {
  item: Item
  summary: string
  children: ReactNode
}) {
  return (
    <section className="card item-card">
      <div className="item-head">
        <h3>{item.name}</h3>
        <span className="item-summary">{summary}</span>
      </div>
      {children}
    </section>
  )
}

export function BooleanCard({ item, date, entries, settings }: CardProps) {
  const { toggleBoolean } = useApp()
  const done = (dailyValue(item, entries, date, settings) ?? 0) > 0
  return (
    <CardShell item={item} summary={done ? 'Done' : 'Not yet'}>
      <button
        className={`toggle-btn ${done ? 'on' : ''}`}
        aria-pressed={done}
        onClick={() => void toggleBoolean(item.id, date)}
      >
        {done ? '✓ Happened' : 'Mark as happened'}
      </button>
    </CardShell>
  )
}

export function PercentCard({ item, date, entries, settings }: CardProps) {
  const { addEntry } = useApp()
  const [value, setValue] = useState(50)
  const [time, setTime] = useState<string | null>(null)
  const avg = dailyValue(item, entries, date, settings)

  const log = () => {
    const t = time ?? defaultTime(date)
    void addEntry({
      itemId: item.id,
      date,
      timestamp: combineDateAndTime(date, t).toISOString(),
      value,
    })
    setTime(null)
  }

  return (
    <CardShell item={item} summary={avg === null ? 'No entries' : `Day: ${formatItemValue(item, avg)}`}>
      <div className="percent-row">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
          aria-label={`${item.name} percent`}
        />
        <input
          className="num-input"
          type="number"
          min={0}
          max={100}
          value={value}
          onChange={(e) => setValue(Math.min(100, Math.max(0, Number(e.target.value) || 0)))}
          aria-label={`${item.name} percent value`}
        />
        <span className="muted">%</span>
      </div>
      <div className="row gap">
        <label className="inline-field">
          <span className="muted">at</span>
          <input
            type="time"
            value={time ?? defaultTime(date)}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <button className="btn primary" onClick={log}>
          Log {value}%
        </button>
      </div>
      <EntryList entries={entries} item={item} showValue />
    </CardShell>
  )
}

export function TimestampCard({ item, date, entries, settings }: CardProps) {
  const { addEntry } = useApp()
  const [time, setTime] = useState<string | null>(null)
  const count = dailyValue(item, entries, date, settings) ?? 0

  const logAt = (iso: string) =>
    void addEntry({ itemId: item.id, date, timestamp: iso, value: null })

  return (
    <CardShell item={item} summary={count === 1 ? '1 time' : `${count} times`}>
      <div className="row gap">
        {date === todayKey() && (
          <button className="btn primary" onClick={() => logAt(new Date().toISOString())}>
            Log now
          </button>
        )}
        <label className="inline-field">
          <span className="muted">{date === todayKey() ? 'or at' : 'at'}</span>
          <input
            type="time"
            value={time ?? defaultTime(date)}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
        <button
          className={`btn ${date === todayKey() ? '' : 'primary'}`}
          onClick={() => {
            logAt(combineDateAndTime(date, time ?? defaultTime(date)).toISOString())
            setTime(null)
          }}
        >
          Log at time
        </button>
      </div>
      <EntryList entries={entries} item={item} showValue={false} />
    </CardShell>
  )
}

export function ValueCard({ item, date, entries, settings }: CardProps) {
  const { addEntry } = useApp()
  const [text, setText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const latest = dailyValue(item, entries, date, settings)

  const rangeHint =
    item.min !== null && item.max !== null
      ? `${item.min}–${item.max}`
      : item.min !== null
        ? `≥ ${item.min}`
        : item.max !== null
          ? `≤ ${item.max}`
          : ''

  const save = () => {
    const n = Number(text)
    if (text.trim() === '' || !Number.isFinite(n)) {
      setError('Enter a number.')
      return
    }
    if (item.min !== null && n < item.min) {
      setError(`Must be at least ${item.min}.`)
      return
    }
    if (item.max !== null && n > item.max) {
      setError(`Must be at most ${item.max}.`)
      return
    }
    setError(null)
    setText('')
    void addEntry({
      itemId: item.id,
      date,
      timestamp: combineDateAndTime(date, defaultTime(date)).toISOString(),
      value: n,
    })
  }

  return (
    <CardShell item={item} summary={latest === null ? 'No value' : formatItemValue(item, latest)}>
      <form
        className="row gap"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <input
          className="num-input wide"
          type="number"
          inputMode="decimal"
          step="any"
          min={item.min ?? undefined}
          max={item.max ?? undefined}
          value={text}
          placeholder={rangeHint ? `Range ${rangeHint}` : 'Enter a value'}
          onChange={(e) => {
            setText(e.target.value)
            setError(null)
          }}
          aria-label={`${item.name} value`}
          aria-invalid={error ? true : undefined}
        />
        {item.unit && <span className="muted">{item.unit}</span>}
        <button className="btn primary" type="submit">
          Save
        </button>
      </form>
      {error && <p className="field-error">{error}</p>}
      <EntryList entries={entries} item={item} showValue />
    </CardShell>
  )
}

/** Read-only row for values synced from Google Health. */
export function HealthRow({ item, date, entries, settings }: CardProps) {
  const v = dailyValue(item, entries, date, settings)
  return (
    <li className="health-row">
      <span>{item.name}</span>
      <strong>{formatItemValue(item, v)}</strong>
    </li>
  )
}
