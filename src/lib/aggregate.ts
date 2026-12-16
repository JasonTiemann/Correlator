import type { Entry, Item, Settings, UnitSystem } from '../types'
import { dayStartAt, parseDateKey } from './dates'
import { displayItemValue } from './units'

const HOUR_MS = 3_600_000

/**
 * Time-weighted average of a day's numeric entries.
 *
 * Each entry is weighted by the hours since the previous entry. The first
 * entry is weighted by the hours since the day's start (default 8am). An entry
 * logged before the day start therefore carries no weight; if every entry has
 * zero weight we fall back to a plain average so the day still has a value.
 * A day with a single entry is simply that entry's value (so one-per-day Google
 * Health values pass through unchanged).
 *
 * Returns null when there are no entries.
 */
export function timeWeightedDayValue(
  entries: Pick<Entry, 'timestamp' | 'value'>[],
  date: string,
  dayStartHour: number,
): number | null {
  const points = entries
    .filter((e): e is { timestamp: string; value: number } => e.value !== null)
    .map((e) => ({ t: new Date(e.timestamp).getTime(), v: e.value }))
    .sort((a, b) => a.t - b.t)
  if (points.length === 0) return null

  let prev = dayStartAt(date, dayStartHour).getTime()
  let weighted = 0
  let totalWeight = 0
  for (const p of points) {
    const w = Math.max(0, (p.t - prev) / HOUR_MS)
    weighted += p.v * w
    totalWeight += w
    prev = p.t
  }

  if (totalWeight === 0) {
    return points.reduce((sum, p) => sum + p.v, 0) / points.length
  }
  return weighted / totalWeight
}

/** Value of the chronologically latest numeric entry, or null when there are none. */
export function latestDayValue(entries: Pick<Entry, 'timestamp' | 'value'>[]): number | null {
  let bestTime = -Infinity
  let bestValue: number | null = null
  for (const e of entries) {
    if (e.value === null) continue
    const t = new Date(e.timestamp).getTime()
    if (Number.isFinite(t) && t >= bestTime) {
      bestTime = t
      bestValue = e.value
    }
  }
  return bestValue
}

export function hasSchedule(item: Pick<Item, 'type' | 'source' | 'schedule'>): boolean {
  if (item.source !== 'manual' || item.type === 'timestamp') return false
  return Object.values(item.schedule).some((v) => typeof v === 'number' && Number.isFinite(v))
}

export function formatScheduleSummary(
  type: Item['type'],
  schedule: Item['schedule'],
  unit = '',
): string {
  const labels: Record<number, string> = {
    1: 'Mon',
    2: 'Tue',
    3: 'Wed',
    4: 'Thu',
    5: 'Fri',
    6: 'Sat',
    0: 'Sun',
  }
  const order = [1, 2, 3, 4, 5, 6, 0]
  const active = order.filter((day) => typeof schedule[day] === 'number')
  if (active.length === 0) return ''
  if (type === 'boolean') {
    const yes = active.filter((day) => schedule[day] === 1).map((day) => labels[day])
    if (
      yes.length === 5 &&
      schedule[6] === 0 &&
      schedule[0] === 0 &&
      yes.join(',') === 'Mon,Tue,Wed,Thu,Fri'
    ) {
      return 'Mon–Fri'
    }
    return yes.length > 0 ? yes.join(', ') : 'Scheduled'
  }
  return unit ? `${active.length}d scheduled (${unit})` : `${active.length}d scheduled`
}

/** Scheduled value for `date`'s weekday (0..6), or null when that day is unscheduled. */
export function scheduledValueForDate(
  item: Pick<Item, 'type' | 'source' | 'schedule'>,
  date: string,
): number | null {
  if (item.source !== 'manual' || item.type === 'timestamp') return null
  const day = parseDateKey(date).getDay()
  const v = item.schedule[day]
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** The single number that represents an item on a given day, or null if untracked. */
export function dailyValue(
  item: Item,
  dayEntries: Entry[],
  date: string,
  settings: Settings,
  applySchedule = true,
): number | null {
  switch (item.type) {
    case 'boolean':
      if (dayEntries.length > 0) return dayEntries.some((e) => (e.value ?? 1) > 0) ? 1 : 0
      return applySchedule ? (scheduledValueForDate(item, date) ?? 0) : 0
    case 'timestamp':
      return dayEntries.length
    case 'value': {
      const v =
        item.aggregation === 'latest'
          ? latestDayValue(dayEntries)
          : timeWeightedDayValue(dayEntries, date, settings.dayStartHour)
      if (v !== null) return v
      return applySchedule ? scheduledValueForDate(item, date) : null
    }
  }
}

export function groupEntriesByItemAndDate(entries: Entry[]): Map<string, Map<string, Entry[]>> {
  const out = new Map<string, Map<string, Entry[]>>()
  for (const e of entries) {
    let byDate = out.get(e.itemId)
    if (!byDate) out.set(e.itemId, (byDate = new Map()))
    const list = byDate.get(e.date)
    if (list) list.push(e)
    else byDate.set(e.date, [e])
  }
  return out
}

export function formatNumber(n: number, maxDecimals = 2): string {
  return Number(n.toFixed(maxDecimals)).toLocaleString(undefined, {
    maximumFractionDigits: maxDecimals,
  })
}

/** A number with its unit; "%" hugs the number ("40%"), other units are spaced ("3 kg"). */
export function formatWithUnit(value: number, unit: string): string {
  const n = formatNumber(value)
  if (!unit) return n
  return unit === '%' ? `${n}%` : `${n} ${unit}`
}

export function formatItemValue(
  item: Item,
  value: number | null,
  unitSystem: UnitSystem = 'metric',
): string {
  if (value === null) return '—'
  switch (item.type) {
    case 'boolean':
      return value ? 'Yes' : 'No'
    case 'timestamp':
      return value === 1 ? '1 time' : `${formatNumber(value, 0)} times`
    case 'value': {
      const converted = displayItemValue(item, value, unitSystem)
      return formatWithUnit(converted.value, converted.unit)
    }
  }
}
