import { useEffect, useRef, useState } from 'react'
import { formatScheduleSummary } from '../lib/aggregate'
import { cleanCategories } from '../lib/categories'
import { addDays, todayKey } from '../lib/dates'
import { MAX_HISTORY_DAYS, type HistoryFill } from '../lib/google/dailySheet'
import { typeChangeNote } from '../lib/itemType'
import { displayItemUnit } from '../lib/units'
import { useApp } from '../state/app'
import {
  CORRELATION_ROLE_LABELS,
  ITEM_TYPE_HELP,
  ITEM_TYPE_LABELS,
  VALUE_AGGREGATION_HELP,
  VALUE_AGGREGATION_LABELS,
  type CorrelationRole,
  type Item,
  type ItemCategory,
  type ItemSchedule,
  type ItemType,
  type ValueAggregation,
} from '../types'
import { CategoriesEditor } from './CategoriesEditor'
import { ScheduleEditor } from './ScheduleEditor'

const TYPES: ItemType[] = ['boolean', 'timestamp', 'value']
const ROLES: CorrelationRole[] = ['either', 'cause', 'effect']
const AGGREGATIONS: ValueAggregation[] = ['timeWeighted', 'latest']

function AggregationPicker({
  value,
  onChange,
}: {
  value: ValueAggregation
  onChange: (a: ValueAggregation) => void
}) {
  return (
    <div className="field">
      <span>Daily value</span>
      <div className="segmented full" role="group" aria-label="Daily value">
        {AGGREGATIONS.map((a) => (
          <button
            key={a}
            type="button"
            className={value === a ? 'active' : ''}
            onClick={() => onChange(a)}
          >
            {VALUE_AGGREGATION_LABELS[a]}
          </button>
        ))}
      </div>
      <span className="muted small-text">{VALUE_AGGREGATION_HELP[value]}</span>
    </div>
  )
}

function RolePicker({
  value,
  onChange,
}: {
  value: CorrelationRole
  onChange: (r: CorrelationRole) => void
}) {
  return (
    <div className="field">
      <span>Correlation role</span>
      <div className="segmented full" role="group" aria-label="Correlation role">
        {ROLES.map((r) => (
          <button
            key={r}
            type="button"
            className={value === r ? 'active' : ''}
            onClick={() => onChange(r)}
          >
            {CORRELATION_ROLE_LABELS[r]}
          </button>
        ))}
      </div>
    </div>
  )
}

function parseBound(text: string): number | null | 'invalid' {
  if (text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : 'invalid'
}

/** Native modal dialog: gives us focus trapping, Esc to close and a backdrop for free. */
function NewItemModal({ onClose }: { onClose: () => void }) {
  const { addItem } = useApp()
  const dialogRef = useRef<HTMLDialogElement>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const [name, setName] = useState('')
  const [type, setType] = useState<ItemType>('boolean')
  const [unit, setUnit] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [aggregation, setAggregation] = useState<ValueAggregation>('timeWeighted')
  const [schedule, setSchedule] = useState<ItemSchedule>({})
  const [categories, setCategories] = useState<ItemCategory[]>([])
  const [role, setRole] = useState<CorrelationRole>('either')
  const earliest = addDays(todayKey(), -MAX_HISTORY_DAYS)
  const [fillHistory, setFillHistory] = useState(false)
  const [historyFrom, setHistoryFrom] = useState(() => addDays(todayKey(), -7))
  const [historyValue, setHistoryValue] = useState('')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    // The guard keeps React StrictMode's double effect run from throwing.
    if (dialog && !dialog.open) dialog.showModal()
    nameRef.current?.focus()
  }, [])

  // Closing through the element restores focus to the "New Item" tile; its `close` event unmounts us.
  const close = () => dialogRef.current?.close()

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return setError('Give your item a name.')
    let lo: number | null = null
    let hi: number | null = null
    if (type === 'value') {
      const a = parseBound(min)
      const b = parseBound(max)
      if (a === 'invalid' || b === 'invalid') return setError('Range limits must be numbers.')
      if (a !== null && b !== null && a > b) return setError('Minimum must not exceed maximum.')
      lo = a
      hi = b
    }
    const cleaned = cleanCategories(categories)
    if ('error' in cleaned) return setError(cleaned.error)

    let history: HistoryFill | null = null
    if (fillHistory && type !== 'timestamp') {
      const yesterday = addDays(todayKey(), -1)
      if (!/^\d{4}-\d{2}-\d{2}$/.test(historyFrom)) return setError('Pick the first day to fill in.')
      if (historyFrom > yesterday) return setError('The first day to fill in must be before today.')
      if (historyFrom < earliest) {
        return setError(`History can go back at most ${MAX_HISTORY_DAYS} days.`)
      }
      let fill = 0
      if (type === 'value') {
        const n = parseBound(historyValue)
        if (n === null || n === 'invalid') return setError('Enter the number to fill earlier days with.')
        if (lo !== null && n < lo) return setError(`The fill value must be at least ${lo}.`)
        if (hi !== null && n > hi) return setError(`The fill value must be at most ${hi}.`)
        fill = n
      }
      history = { from: historyFrom, value: fill }
    }
    setError(null)
    void addItem({
      name: trimmed,
      type,
      unit: type === 'boolean' || type === 'timestamp' ? '' : unit,
      min: lo,
      max: hi,
      categories: cleaned.categories,
      role,
      aggregation: type === 'value' ? aggregation : 'timeWeighted',
      schedule: type === 'timestamp' ? {} : schedule,
      history,
    })
    close()
  }

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-labelledby="new-item-title"
      onClose={onClose}
      // Clicks on the backdrop land on the dialog element itself, not on its content.
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <form
        className="stack-sm"
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <div className="row modal-header">
          <h2 id="new-item-title">New item</h2>
          <button type="button" className="btn small ghost" onClick={close}>
            Close
          </button>
        </div>
        <label className="field">
          <span>Name</span>
          <input
            ref={nameRef}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Meditated, Energy, Coffee, Weight"
            maxLength={80}
          />
        </label>

        <fieldset className="type-picker">
          <legend>Type</legend>
          {TYPES.map((t) => (
            <label key={t} className={`type-option ${type === t ? 'selected' : ''}`}>
              <input
                type="radio"
                name="item-type"
                value={t}
                checked={type === t}
                onChange={() => setType(t)}
              />
              <strong>{ITEM_TYPE_LABELS[t]}</strong>
              <span className="muted">{ITEM_TYPE_HELP[t]}</span>
            </label>
          ))}
        </fieldset>

        {type === 'value' && (
          <>
            <div className="row gap wrap">
              <label className="field grow">
                <span>Unit (optional)</span>
                <input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="kg, cups, hrs…" />
              </label>
              <label className="field grow">
                <span>Minimum (optional)</span>
                <input
                  type="number"
                  step="any"
                  value={min}
                  onChange={(e) => setMin(e.target.value)}
                  placeholder="no limit"
                />
              </label>
              <label className="field grow">
                <span>Maximum (optional)</span>
                <input
                  type="number"
                  step="any"
                  value={max}
                  onChange={(e) => setMax(e.target.value)}
                  placeholder="no limit"
                />
              </label>
              <button
                type="button"
                className="btn small"
                onClick={() => {
                  setUnit('%')
                  setMin('0')
                  setMax('100')
                }}
              >
                Use 0–100 %
              </button>
            </div>
            <AggregationPicker value={aggregation} onChange={setAggregation} />
          </>
        )}

        <CategoriesEditor value={categories} onChange={setCategories} />

        <ScheduleEditor
          type={type}
          unit={unit}
          min={parseBound(min) === 'invalid' ? null : (parseBound(min) as number | null)}
          max={parseBound(max) === 'invalid' ? null : (parseBound(max) as number | null)}
          value={schedule}
          onChange={setSchedule}
        />

        <RolePicker value={role} onChange={setRole} />

        {type !== 'timestamp' && (
          <fieldset className="history-fill">
            <legend>Earlier days (optional)</legend>
            <p className="muted small-text">
              Your sheet gets a new column for this item. Earlier days stay blank unless you fill
              them in here.
            </p>
            <label className="row gap">
              <input
                type="checkbox"
                checked={fillHistory}
                onChange={(e) => setFillHistory(e.target.checked)}
              />
              <span>Fill in earlier days</span>
            </label>
            {fillHistory && (
              <div className="row gap wrap">
                <label className="field grow">
                  <span>From</span>
                  <input
                    type="date"
                    value={historyFrom}
                    min={earliest}
                    max={addDays(todayKey(), -1)}
                    onChange={(e) => setHistoryFrom(e.target.value)}
                  />
                </label>
                {type === 'value' ? (
                  <label className="field grow">
                    <span>Value for those days{unit ? ` (${unit})` : ''}</span>
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={historyValue}
                      onChange={(e) => setHistoryValue(e.target.value)}
                    />
                  </label>
                ) : (
                  <p className="muted small-text grow">Those days are recorded as “No”.</p>
                )}
              </div>
            )}
          </fieldset>
        )}

        {error && <p className="field-error">{error}</p>}
        <div className="row gap">
          <button className="btn primary" type="submit">
            Add item
          </button>
          <button className="btn ghost" type="button" onClick={close}>
            Cancel
          </button>
        </div>
      </form>
    </dialog>
  )
}

function ItemRow({ item }: { item: Item }) {
  const { updateItem, deleteItem, entries, settings } = useApp()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(item.name)
  const [type, setType] = useState<ItemType>(item.type)
  const [unit, setUnit] = useState(item.unit)
  const [min, setMin] = useState(item.min?.toString() ?? '')
  const [max, setMax] = useState(item.max?.toString() ?? '')
  const [aggregation, setAggregation] = useState<ValueAggregation>(item.aggregation)
  const [schedule, setSchedule] = useState<ItemSchedule>(item.schedule)
  const [categories, setCategories] = useState<ItemCategory[]>(item.categories)
  const [role, setRole] = useState<CorrelationRole>(item.role)
  const [error, setError] = useState<string | null>(null)
  const count = entries.reduce((n, e) => (e.itemId === item.id ? n + 1 : n), 0)

  const save = () => {
    if (!name.trim()) return setError('Name is required.')
    let lo = item.min
    let hi = item.max
    if (type === 'value' && item.source === 'manual') {
      const a = parseBound(min)
      const b = parseBound(max)
      if (a === 'invalid' || b === 'invalid') return setError('Range limits must be numbers.')
      if (a !== null && b !== null && a > b) return setError('Minimum must not exceed maximum.')
      lo = a
      hi = b
    } else if (item.source === 'manual') {
      lo = null
      hi = null
    }
    let nextCategories = item.categories
    if (item.source === 'manual') {
      const cleaned = cleanCategories(categories)
      if ('error' in cleaned) return setError(cleaned.error)
      nextCategories = cleaned.categories
    }
    const nextType = item.source === 'manual' ? type : item.type
    setError(null)
    void updateItem({
      ...item,
      name: name.trim(),
      type: nextType,
      unit: item.source === 'manual' && nextType === 'value' ? unit.trim() : '',
      min: lo,
      max: hi,
      categories: nextCategories,
      role,
      aggregation: nextType === 'value' && item.source === 'manual' ? aggregation : 'timeWeighted',
      schedule:
        item.source === 'manual' && nextType !== 'timestamp' && nextType === item.type
          ? schedule
          : item.source === 'manual' && nextType !== 'timestamp'
            ? schedule
            : {},
    })
    setEditing(false)
  }

  const remove = () => {
    const msg =
      count > 0
        ? `Delete "${item.name}" and its ${count} saved ${count === 1 ? 'entry' : 'entries'}? This removes them from your sheet too.`
        : `Delete "${item.name}"?`
    if (window.confirm(msg)) void deleteItem(item.id)
  }

  return (
    <li className={`card item-row ${item.enabled ? '' : 'disabled'}`}>
      {editing ? (
        <div className="stack-sm">
          <label className="field">
            <span>Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </label>
          {item.source === 'manual' && (
            <div className="field">
              <span>Type</span>
              <div className="segmented full" role="group" aria-label="Input type">
                {TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={type === t ? 'active' : ''}
                    onClick={() => {
                      if (t !== type) {
                        setType(t)
                        setSchedule(t === item.type ? item.schedule : {})
                      }
                    }}
                  >
                    {ITEM_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>
              {type !== item.type && count > 0 && (
                <span className="muted small-text">
                  {typeChangeNote(item.type, type)} Your sheet will be updated automatically.
                </span>
              )}
            </div>
          )}
          {type === 'value' && item.source === 'manual' && (
            <>
              <div className="row gap wrap">
                <label className="field grow">
                  <span>Unit</span>
                  <input value={unit} onChange={(e) => setUnit(e.target.value)} />
                </label>
                <label className="field grow">
                  <span>Minimum</span>
                  <input type="number" step="any" value={min} onChange={(e) => setMin(e.target.value)} />
                </label>
                <label className="field grow">
                  <span>Maximum</span>
                  <input type="number" step="any" value={max} onChange={(e) => setMax(e.target.value)} />
                </label>
                <button
                  type="button"
                  className="btn small"
                  onClick={() => {
                    setUnit('%')
                    setMin('0')
                    setMax('100')
                  }}
                >
                  Use 0–100 %
                </button>
              </div>
              <AggregationPicker value={aggregation} onChange={setAggregation} />
            </>
          )}
          {item.source === 'manual' && (
            <>
              <CategoriesEditor value={categories} onChange={setCategories} />
              <p className="muted small-text">
                Past entries keep the options they were logged with. Renaming one starts a new
                option from now on.
              </p>
              <ScheduleEditor
                type={type}
                unit={unit}
                min={parseBound(min) === 'invalid' ? null : (parseBound(min) as number | null)}
                max={parseBound(max) === 'invalid' ? null : (parseBound(max) as number | null)}
                value={schedule}
                onChange={setSchedule}
              />
            </>
          )}
          <RolePicker value={role} onChange={setRole} />
          {error && <p className="field-error">{error}</p>}
          <div className="row gap wrap">
            <button type="button" className="btn primary" onClick={save}>
              Save
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setEditing(false)
                setError(null)
                setType(item.type)
                setUnit(item.unit)
                setMin(item.min?.toString() ?? '')
                setMax(item.max?.toString() ?? '')
                setCategories(item.categories)
                setRole(item.role)
                setAggregation(item.aggregation)
                setSchedule(item.schedule)
              }}
            >
              Cancel
            </button>
            <button
              type="button"
              className="btn danger"
              style={{ marginLeft: 'auto' }}
              onClick={remove}
            >
              Delete
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="item-row-main">
            <div>
              <strong>{item.name}</strong>
              <div className="muted small-text">
                <span className="badge">{ITEM_TYPE_LABELS[item.type]}</span>
                {item.source === 'health' && <span className="badge health">Google Health</span>}
                {item.role !== 'either' && (
                  <span className="badge">{CORRELATION_ROLE_LABELS[item.role]}</span>
                )}
                {item.type === 'value' && item.aggregation === 'latest' && (
                  <span className="badge">{VALUE_AGGREGATION_LABELS.latest}</span>
                )}
                {formatScheduleSummary(item.type, item.schedule, item.unit) && (
                  <span className="badge">
                    {formatScheduleSummary(item.type, item.schedule, item.unit)}
                  </span>
                )}
                {item.unit && <span> · {displayItemUnit(item, settings.unitSystem)}</span>}
                {(item.min !== null || item.max !== null) && (
                  <span>
                    {' '}
                    · {item.min ?? '−∞'} to {item.max ?? '∞'}
                  </span>
                )}
                <span>
                  {' '}
                  · {count} {count === 1 ? 'entry' : 'entries'}
                </span>
              </div>
              {item.categories.length > 0 && (
                <ul className="category-summary muted small-text">
                  {item.categories.map((c) => (
                    <li key={c.name}>
                      <strong>{c.name}:</strong> {c.options.join(' / ')}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="row gap">
              <label className="switch" title={item.enabled ? 'Tracking' : 'Paused'}>
                <input
                  type="checkbox"
                  checked={item.enabled}
                  onChange={(e) => void updateItem({ ...item, enabled: e.target.checked })}
                  aria-label={`Track ${item.name}`}
                />
                <span className="slider" />
              </label>
              <button
                type="button"
                className="btn icon ghost"
                onClick={() => setEditing(true)}
                aria-label={`Edit ${item.name}`}
                title="Item settings"
              >
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden
                >
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            </div>
          </div>
        </>
      )}
    </li>
  )
}

export function ItemsPage() {
  const { items } = useApp()
  const [creating, setCreating] = useState(false)
  return (
    <div className="stack">
      <h2 className="section-title">Your items</h2>
      <ul className="stack plain-list">
        <li>
          <button type="button" className="new-item-tile" onClick={() => setCreating(true)}>
            <span aria-hidden>+</span> New Item
          </button>
        </li>
        {items.map((item) => (
          <ItemRow key={item.id} item={item} />
        ))}
      </ul>
      {items.length === 0 && <p className="muted">No items yet. Add one to get started.</p>}
      {creating && <NewItemModal onClose={() => setCreating(false)} />}
    </div>
  )
}
