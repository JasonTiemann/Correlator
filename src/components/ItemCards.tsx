import { useState, type ReactNode } from 'react'
import { dailyValue, formatItemValue, formatWithUnit, scheduledValueForDate } from '../lib/aggregate'
import { formatChoices } from '../lib/categories'
import { combineDateAndTime, formatTime, timeInputValue, todayKey } from '../lib/dates'
import { useApp } from '../state/app'
import type { Entry, Item, Settings } from '../types'
import { ChoicePicker } from './ChoicePicker'
import { useChoices } from './useChoices'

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
          {formatChoices(item, e.choices) && (
            <span className="entry-choices">{formatChoices(item, e.choices)}</span>
          )}
          {showValue && e.value !== null && (
            <span className="entry-value">{formatWithUnit(e.value, item.unit)}</span>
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

/** Body of the tracking modal; the modal itself supplies the item name as its title. */
function CardShell({ summary, children }: { summary: string; children: ReactNode }) {
  return (
    <div className="item-card">
      <p className="item-summary" aria-live="polite">
        {summary}
      </p>
      {children}
    </div>
  )
}

export function BooleanCard({ item, date, entries, settings }: CardProps) {
  const { toggleBoolean, addEntry } = useApp()
  const done = (dailyValue(item, entries, date, settings) ?? 0) > 0
  const scheduled = scheduledValueForDate(item, date)
  const overridden = scheduled !== null && entries.length > 0
  const { choices, pick, reset } = useChoices(item)
  const hasOptions = item.categories.length > 0
  // Options can be picked until the day has an entry; after that they are fixed.
  const canPick = hasOptions && entries.length === 0
  const recorded = done && entries.length > 0 ? formatChoices(item, entries[0]?.choices ?? {}) : ''
  const withOptions = (text: string) => (recorded ? `${text} · ${recorded}` : text)
  const summary = overridden
    ? withOptions(`Overridden: ${done ? 'Yes' : 'No'} (scheduled ${scheduled > 0 ? 'Yes' : 'No'})`)
    : scheduled !== null
      ? `Scheduled: ${scheduled > 0 ? 'Yes' : 'No'}`
      : done
        ? withOptions('Done')
        : 'Not yet'
  const scheduledYes = scheduled !== null && scheduled > 0
  const buttonLabel = overridden
    ? `Reset to scheduled (${scheduled > 0 ? 'Yes' : 'No'})`
    : scheduled !== null
      ? `Override to ${scheduledYes ? 'No' : 'Yes'}`
      : done
        ? '✓ Happened'
        : 'Mark as happened'

  // A scheduled "yes" has no entry to carry the chosen options, so confirm it explicitly.
  const confirmScheduledYes = () => {
    void addEntry({
      itemId: item.id,
      date,
      timestamp: combineDateAndTime(date, defaultTime(date)).toISOString(),
      value: 1,
      choices,
    })
    reset()
  }

  return (
    <CardShell summary={summary}>
      {/* Choices are fixed once logged; untick to log again with different ones. */}
      {canPick && <ChoicePicker item={item} choices={choices} onPick={pick} />}
      {canPick && scheduledYes && (
        <button type="button" className="toggle-btn" onClick={confirmScheduledYes}>
          Confirm Yes with these options
        </button>
      )}
      <button
        className={`toggle-btn ${done && !(canPick && scheduledYes) ? 'on' : ''}`}
        aria-pressed={done}
        onClick={() => {
          // Overriding a scheduled "yes" to "no" has no use for options.
          const overridingToNo = scheduledYes && entries.length === 0
          void toggleBoolean(item.id, date, overridingToNo ? undefined : choices)
          reset()
        }}
      >
        {buttonLabel}
      </button>
    </CardShell>
  )
}

export function TimestampCard({ item, date, entries, settings }: CardProps) {
  const { addEntry } = useApp()
  const [time, setTime] = useState<string | null>(null)
  const { choices, pick, reset } = useChoices(item)
  const count = dailyValue(item, entries, date, settings) ?? 0

  const logAt = (iso: string) => {
    void addEntry({ itemId: item.id, date, timestamp: iso, value: null, choices })
    reset()
  }

  return (
    <CardShell summary={count === 1 ? '1 time' : `${count} times`}>
      <ChoicePicker item={item} choices={choices} onPick={pick} />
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
  const [time, setTime] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { choices, pick, reset } = useChoices(item)
  const latest = dailyValue(item, entries, date, settings)
  const scheduled = scheduledValueForDate(item, date)
  const valueSummary =
    scheduled !== null && entries.length === 0
      ? `Scheduled: ${formatItemValue(item, scheduled, settings.unitSystem)}`
      : scheduled !== null && entries.length > 0
        ? `Overridden: ${formatItemValue(item, latest, settings.unitSystem)} (scheduled ${formatItemValue(item, scheduled, settings.unitSystem)})`
        : latest === null
          ? 'No value'
          : `Day: ${formatItemValue(item, latest, settings.unitSystem)}`

  // A fully bounded range (e.g. a 0-100 percent) is easiest to set with a slider.
  const slider =
    item.min !== null && item.max !== null && item.min < item.max
      ? { min: item.min, max: item.max }
      : null
  const typed = Number(text)
  const sliderValue = !slider
    ? 0
    : text.trim() !== '' && Number.isFinite(typed)
      ? Math.min(slider.max, Math.max(slider.min, typed))
      : (slider.min + slider.max) / 2
  const sliderStep = slider && Number.isInteger(slider.min) && Number.isInteger(slider.max) ? 1 : 'any'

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
      timestamp: combineDateAndTime(date, time ?? defaultTime(date)).toISOString(),
      value: n,
      choices,
    })
    setTime(null)
    reset()
  }

  return (
    <CardShell summary={valueSummary}>
      <ChoicePicker item={item} choices={choices} onPick={pick} />
      {slider && (
        <div className="slider-row">
          <input
            type="range"
            min={slider.min}
            max={slider.max}
            step={sliderStep}
            value={sliderValue}
            onChange={(e) => {
              setText(e.target.value)
              setError(null)
            }}
            aria-label={`${item.name} slider`}
          />
        </div>
      )}
      <form
        className="row gap wrap"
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
        <label className="inline-field">
          <span className="muted">at</span>
          <input
            type="time"
            value={time ?? defaultTime(date)}
            onChange={(e) => setTime(e.target.value)}
          />
        </label>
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
      <strong>{formatItemValue(item, v, settings.unitSystem)}</strong>
    </li>
  )
}
