import type { ItemSchedule, ItemType } from '../types'

const WEEKDAYS: { day: number; label: string }[] = [
  { day: 1, label: 'Mon' },
  { day: 2, label: 'Tue' },
  { day: 3, label: 'Wed' },
  { day: 4, label: 'Thu' },
  { day: 5, label: 'Fri' },
  { day: 6, label: 'Sat' },
  { day: 0, label: 'Sun' },
]

export function ScheduleEditor({
  type,
  unit,
  min,
  max,
  value,
  onChange,
}: {
  type: ItemType
  unit?: string
  min?: number | null
  max?: number | null
  value: ItemSchedule
  onChange: (next: ItemSchedule) => void
}) {
  if (type === 'timestamp') return null

  const hasAny = WEEKDAYS.some(({ day }) => typeof value[day] === 'number')

  const cycleBoolean = (day: number) => {
    const cur = value[day]
    const next: ItemSchedule = { ...value }
    if (cur === undefined) next[day] = 1
    else if (cur === 1) next[day] = 0
    else delete next[day]
    onChange(next)
  }

  const setWorkweek = () => {
    onChange({ 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 0, 0: 0 })
  }

  const setDayNumber = (day: number, raw: string) => {
    const next: ItemSchedule = { ...value }
    if (raw.trim() === '') {
      delete next[day]
      onChange(next)
      return
    }
    const n = Number(raw)
    if (Number.isFinite(n)) {
      next[day] = n
      onChange(next)
    }
  }

  return (
    <fieldset className="schedule-box">
      <legend>Weekly schedule (optional)</legend>
      <p className="muted small-text">
        Set default values by day of the week (e.g. work). You can still override any day.
      </p>

      {type === 'boolean' ? (
        <>
          <div className="schedule-grid-bool">
            {WEEKDAYS.map(({ day, label }) => {
              const v = value[day]
              const stateClass = v === 1 ? 'yes' : v === 0 ? 'no' : ''
              const stateText = v === 1 ? 'Yes' : v === 0 ? 'No' : '—'
              return (
                <button
                  key={day}
                  type="button"
                  className={`schedule-day-btn ${stateClass}`}
                  onClick={() => cycleBoolean(day)}
                  aria-label={`${label}: ${stateText}`}
                >
                  <span className="schedule-day-name">{label}</span>
                  <span className="schedule-day-val">{stateText}</span>
                </button>
              )
            })}
          </div>
          <div className="row gap wrap">
            <button type="button" className="btn small" onClick={setWorkweek}>
              Mon–Fri Yes
            </button>
            {hasAny && (
              <button type="button" className="btn small ghost" onClick={() => onChange({})}>
                Clear
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="schedule-grid-val">
            {WEEKDAYS.map(({ day, label }) => (
              <label key={day} className="schedule-val-cell">
                <span>{label}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min={min ?? undefined}
                  max={max ?? undefined}
                  value={value[day] ?? ''}
                  placeholder="—"
                  onChange={(e) => setDayNumber(day, e.target.value)}
                  aria-label={`${label} scheduled value${unit ? ` (${unit})` : ''}`}
                />
              </label>
            ))}
          </div>
          {hasAny && (
            <div>
              <button type="button" className="btn small ghost" onClick={() => onChange({})}>
                Clear
              </button>
            </div>
          )}
        </>
      )}
    </fieldset>
  )
}
