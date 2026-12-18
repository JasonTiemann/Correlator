import type { Entry, Item, ItemType } from '../types'
import { healthEntryTimestamp } from './google/health'

/**
 * Converts one item's existing entries when its `type` changes, returning the
 * updated full entry list and the touched `(itemId, date)` pairs to rewrite in Sheets.
 */
export function convertEntriesForType(
  itemId: string,
  fromType: ItemType,
  toType: ItemType,
  entries: Entry[],
): { entries: Entry[]; touched: [string, string][] } {
  if (fromType === toType) return { entries, touched: [] }

  const others: Entry[] = []
  const byDate = new Map<string, Entry[]>()
  for (const e of entries) {
    if (e.itemId !== itemId) {
      others.push(e)
      continue
    }
    const list = byDate.get(e.date)
    if (list) list.push(e)
    else byDate.set(e.date, [e])
  }

  const touched: [string, string][] = []
  const converted: Entry[] = []

  for (const [date, dayEntries] of byDate) {
    touched.push([itemId, date])
    if (toType === 'boolean') {
      const hasPositive =
        fromType === 'timestamp'
          ? dayEntries.length > 0
          : dayEntries.some((e) => (e.value ?? 1) > 0)
      converted.push({
        id: `${itemId}:${date}:-:0`,
        itemId,
        date,
        timestamp: healthEntryTimestamp(date),
        value: hasPositive ? 1 : 0,
        choices: dayEntries[0]?.choices ?? {},
      })
    } else if (toType === 'timestamp') {
      for (const e of dayEntries) {
        converted.push({ ...e, value: null })
      }
    } else if (fromType === 'timestamp') {
      // Preserve the daily count rather than averaging individual 1s together.
      const latest = dayEntries.reduce((a, b) =>
        Date.parse(b.timestamp) > Date.parse(a.timestamp) ? b : a,
      )
      converted.push({
        id: `${itemId}:${date}:-:0`,
        itemId,
        date,
        timestamp: latest.timestamp,
        value: dayEntries.length,
        choices: {},
      })
    } else {
      // boolean -> value: keep explicit 1/0 values.
      for (const e of dayEntries) {
        converted.push({ ...e, value: (e.value ?? 1) > 0 ? 1 : 0 })
      }
    }
  }

  return { entries: [...others, ...converted], touched }
}

/** Short explanation shown when editing an item and switching to a different input type. */
export function typeChangeNote(fromType: ItemType, toType: ItemType): string {
  if (fromType === toType) return ''
  if (toType === 'boolean') {
    return fromType === 'timestamp'
      ? 'Existing days with timestamps will become Yes.'
      : 'Existing positive values will become Yes and zeros will become No.'
  }
  if (toType === 'value') {
    return fromType === 'timestamp'
      ? 'Existing days will convert to their daily event count.'
      : 'Existing Yes/No days will convert to 1/0.'
  }
  return 'Existing days will keep their recorded time as timestamp entries.'
}

export function normalizeItemForType(item: Item, nextType: ItemType): Item {
  if (item.type === nextType) return item
  return {
    ...item,
    type: nextType,
    unit: nextType === 'value' ? item.unit : '',
    min: nextType === 'value' ? item.min : null,
    max: nextType === 'value' ? item.max : null,
    aggregation: nextType === 'value' ? item.aggregation : 'timeWeighted',
    schedule: {},
  }
}
