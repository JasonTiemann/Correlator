import type { Entry, Item } from '../types'
import { scheduledValueForDate } from './aggregate'

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isValidReminderTime(time: string): boolean {
  return TIME_RE.test(time.trim())
}

/** Minutes since local midnight for an `HH:mm` string (defaults to 21:00 if invalid). */
export function reminderMinutes(time: string): number {
  const m = TIME_RE.exec(time.trim())
  if (!m) return 21 * 60
  return Number(m[1]) * 60 + Number(m[2])
}

/**
 * Enabled manual value items that have neither an entry logged on `date` nor a
 * weekday schedule providing a default value for `date`.
 *
 * Unmarked boolean and timestamp items default to false / 0, so they are never
 * considered missing.
 */
export function missingItemsForDate(
  items: Item[],
  grouped: ReadonlyMap<string, ReadonlyMap<string, Entry[]>>,
  date: string,
): Item[] {
  return items.filter(
    (item) =>
      item.enabled &&
      item.source === 'manual' &&
      item.type === 'value' &&
      (grouped.get(item.id)?.get(date)?.length ?? 0) === 0 &&
      scheduledValueForDate(item, date) === null,
  )
}

export function shouldShowReminder(input: {
  enabled: boolean
  reminderTime: string
  now: Date
  today: string
  lastDismissedDate: string | null
  missingCount: number
}): boolean {
  if (!input.enabled || input.missingCount <= 0) return false
  if (input.lastDismissedDate === input.today) return false
  const nowMinutes = input.now.getHours() * 60 + input.now.getMinutes()
  return nowMinutes >= reminderMinutes(input.reminderTime)
}

export function formatReminderMessage(missing: Pick<Item, 'name'>[]): string {
  if (missing.length === 0) return ''
  const shown = missing.slice(0, 3).map((i) => i.name)
  const extra = missing.length - shown.length
  const list = extra > 0 ? `${shown.join(', ')}, and ${extra} more` : shown.join(', ')
  return missing.length === 1
    ? `Missing today's data for ${list}.`
    : `Missing today's data for ${missing.length} items: ${list}.`
}
