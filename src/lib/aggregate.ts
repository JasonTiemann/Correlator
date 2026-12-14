import type { Entry, Item, Settings } from '../types'
import { dayStartAt } from './dates'

const HOUR_MS = 3_600_000

/**
 * Time-weighted average of a day's percent entries.
 *
 * Each entry is weighted by the hours since the previous entry. The first
 * entry is weighted by the hours since the day's start (default 8am). An entry
 * logged before the day start therefore carries no weight; if every entry has
 * zero weight we fall back to a plain average so the day still has a value.
 *
 * Returns null when there are no entries.
 */
export function percentDayValue(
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

/** The single number that represents an item on a given day, or null if untracked. */
export function dailyValue(
  item: Item,
  dayEntries: Entry[],
  date: string,
  settings: Settings,
): number | null {
  switch (item.type) {
    case 'boolean':
      return dayEntries.length > 0 ? 1 : 0
    case 'timestamp':
      return dayEntries.length
    case 'percent':
      return percentDayValue(dayEntries, date, settings.dayStartHour)
    case 'value': {
      let latest: Entry | null = null
      for (const e of dayEntries) {
        if (e.value === null) continue
        if (!latest || e.timestamp >= latest.timestamp) latest = e
      }
      return latest ? latest.value : null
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

export function formatItemValue(item: Item, value: number | null): string {
  if (value === null) return '—'
  switch (item.type) {
    case 'boolean':
      return value ? 'Yes' : 'No'
    case 'percent':
      return `${formatNumber(value, 1)}%`
    case 'timestamp':
      return value === 1 ? '1 time' : `${formatNumber(value, 0)} times`
    case 'value':
      return item.unit ? `${formatNumber(value)} ${item.unit}` : formatNumber(value)
  }
}
