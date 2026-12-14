import { useState } from 'react'
import { useApp } from '../state/app'
import {
  ITEM_TYPE_HELP,
  ITEM_TYPE_LABELS,
  type Item,
  type ItemType,
} from '../types'

const TYPES: ItemType[] = ['boolean', 'percent', 'timestamp', 'value']

function parseBound(text: string): number | null | 'invalid' {
  if (text.trim() === '') return null
  const n = Number(text)
  return Number.isFinite(n) ? n : 'invalid'
}

function NewItemForm() {
  const { addItem } = useApp()
  const [name, setName] = useState('')
  const [type, setType] = useState<ItemType>('boolean')
  const [unit, setUnit] = useState('')
  const [min, setMin] = useState('')
  const [max, setMax] = useState('')
  const [error, setError] = useState<string | null>(null)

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
    setError(null)
    void addItem({
      name: trimmed,
      type,
      unit: type === 'boolean' || type === 'timestamp' || type === 'percent' ? '' : unit,
      min: lo,
      max: hi,
    })
    setName('')
    setUnit('')
    setMin('')
    setMax('')
  }

  return (
    <form
      className="card stack-sm"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <h2>New item</h2>
      <label className="field">
        <span>Name</span>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Meditated, Energy, Coffee, Weight"
          maxLength={80}
        />
      </label>

      <fieldset className="type-picker">
        <legend>Category</legend>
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
        </div>
      )}

      {error && <p className="field-error">{error}</p>}
      <div>
        <button className="btn primary" type="submit">
          Add item
        </button>
      </div>
    </form>
  )
}

function ItemRow({ item }: { item: Item }) {
  const { updateItem, deleteItem, entries } = useApp()
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(item.name)
  const [unit, setUnit] = useState(item.unit)
  const [min, setMin] = useState(item.min?.toString() ?? '')
  const [max, setMax] = useState(item.max?.toString() ?? '')
  const [error, setError] = useState<string | null>(null)
  const count = entries.reduce((n, e) => (e.itemId === item.id ? n + 1 : n), 0)

  const save = () => {
    if (!name.trim()) return setError('Name is required.')
    let lo = item.min
    let hi = item.max
    if (item.type === 'value' && item.source === 'manual') {
      const a = parseBound(min)
      const b = parseBound(max)
      if (a === 'invalid' || b === 'invalid') return setError('Range limits must be numbers.')
      if (a !== null && b !== null && a > b) return setError('Minimum must not exceed maximum.')
      lo = a
      hi = b
    }
    setError(null)
    void updateItem({
      ...item,
      name: name.trim(),
      unit: item.source === 'manual' && item.type === 'value' ? unit.trim() : item.unit,
      min: lo,
      max: hi,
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
          {item.type === 'value' && item.source === 'manual' && (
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
            </div>
          )}
          {error && <p className="field-error">{error}</p>}
          <div className="row gap">
            <button className="btn primary" onClick={save}>
              Save
            </button>
            <button
              className="btn ghost"
              onClick={() => {
                setEditing(false)
                setError(null)
              }}
            >
              Cancel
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
                {item.unit && <span> · {item.unit}</span>}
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
              <button className="btn small" onClick={() => setEditing(true)}>
                Edit
              </button>
              <button className="btn small danger" onClick={remove}>
                Delete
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
  return (
    <div className="stack">
      <NewItemForm />
      <h2 className="section-title">Your items</h2>
      {items.length === 0 ? (
        <p className="muted">No items yet. Add one above to get started.</p>
      ) : (
        <ul className="stack plain-list">
          {items.map((item) => (
            <ItemRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </div>
  )
}
