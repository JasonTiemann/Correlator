import type { Entry, Item } from '../../types'
import { addDays, dateKey, diffDays, parseDateKey, todayKey } from '../dates'
import {
  HEALTH_METRICS_BY_KEY,
  durationSeconds,
  roundTo,
  toNumber,
  type HealthMetric,
} from '../healthCatalog'
import { AuthRequiredError } from './auth'
import { apiFetch } from './http'

const HEALTH = 'https://health.googleapis.com/v4'

type Json = Record<string, unknown>

export interface DayValue {
  date: string
  value: number
}

// ---- Identity -------------------------------------------------------------

/** Confirms the signed-in Google account is linked to a Google Health profile. */
export async function getHealthIdentity(): Promise<{ healthUserId?: string }> {
  return apiFetch<{ healthUserId?: string }>('health', `${HEALTH}/users/me/identity`)
}

// ---- Civil time helpers ----------------------------------------------------

export function civilDateTime(key: string) {
  const [year, month, day] = key.split('-').map(Number)
  return {
    date: { year, month, day },
    time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 },
  }
}

export function civilToKey(c: unknown): string | undefined {
  if (!c || typeof c !== 'object') return undefined
  const date = (c as Json).date ?? c
  if (!date || typeof date !== 'object') return undefined
  const { year, month, day } = date as Record<string, unknown>
  if (typeof year !== 'number' || typeof month !== 'number' || typeof day !== 'number') {
    return undefined
  }
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export interface DayChunk {
  /** Inclusive first day. */
  start: string
  /** Exclusive end day (the next day at 00:00). */
  end: string
}

/**
 * Splits [from, to] (inclusive) into consecutive chunks of at most `maxDays`
 * days, because dailyRollUp caps the span of a single request.
 */
export function chunkRange(from: string, to: string, maxDays: number): DayChunk[] {
  const chunks: DayChunk[] = []
  const total = diffDays(from, to) + 1
  for (let offset = 0; offset < total; offset += maxDays) {
    const len = Math.min(maxDays, total - offset)
    chunks.push({ start: addDays(from, offset), end: addDays(from, offset + len) })
  }
  return chunks
}

// ---- Fetching --------------------------------------------------------------

interface DailyRollUpResponse {
  rollupDataPoints?: Json[]
  nextPageToken?: string
}

async function fetchDailyRollupPoints(
  dataType: string,
  maxRangeDays: number,
  from: string,
  to: string,
): Promise<Json[]> {
  const points: Json[] = []
  for (const chunk of chunkRange(from, to, maxRangeDays)) {
    let pageToken: string | undefined
    do {
      const res: DailyRollUpResponse = await apiFetch<DailyRollUpResponse>(
        'health',
        `${HEALTH}/users/me/dataTypes/${dataType}/dataPoints:dailyRollUp`,
        {
          body: {
            range: { start: civilDateTime(chunk.start), end: civilDateTime(chunk.end) },
            windowSizeDays: 1,
            pageSize: maxRangeDays <= 14 ? 14 : 90,
            ...(pageToken ? { pageToken } : {}),
          },
        },
      )
      points.push(...(res.rollupDataPoints ?? []))
      pageToken = res.nextPageToken || undefined
    } while (pageToken)
  }
  return points
}

function extractRollupDays(metric: HealthMetric, points: Json[]): DayValue[] {
  const out: DayValue[] = []
  for (const point of points) {
    const date = civilToKey(point.civilStartTime)
    const value = metric.extract(point)
    if (date && value !== undefined) {
      out.push({ date, value: roundTo(value, metric.decimals) })
    }
  }
  return out
}

async function fetchDailyRollup(
  metric: HealthMetric,
  from: string,
  to: string,
): Promise<DayValue[]> {
  const points = await fetchDailyRollupPoints(
    metric.dataType ?? metric.key,
    metric.maxRangeDays,
    from,
    to,
  )
  return extractRollupDays(metric, points)
}

/** The calendar day a sleep session belongs to: the day the user woke up. */
export function sleepEndDate(dataPoint: Json): string | undefined {
  const interval = (dataPoint.sleep as Json | undefined)?.interval as Json | undefined
  if (!interval) return undefined

  const civil = interval.civilEndTime
  const fromCivil = civilToKey(civil)
  if (fromCivil) return fromCivil
  if (typeof civil === 'string' && /^\d{4}-\d{2}-\d{2}/.test(civil)) return civil.slice(0, 10)

  const end = interval.endTime
  if (typeof end === 'string') {
    const t = Date.parse(end)
    if (!Number.isNaN(t)) {
      const offset = durationSeconds(interval.endUtcOffset)
      return offset === undefined
        ? dateKey(new Date(t))
        : new Date(t + offset * 1000).toISOString().slice(0, 10)
    }
  }
  return undefined
}

export function sleepMinutes(dataPoint: Json): number | undefined {
  const summary = (dataPoint.sleep as Json | undefined)?.summary as Json | undefined
  return toNumber(summary?.minutesAsleep)
}

interface ListResponse {
  dataPoints?: Json[]
  nextPageToken?: string
}

async function fetchSleep(metric: HealthMetric, from: string, to: string): Promise<DayValue[]> {
  const filter =
    `sleep.interval.civil_end_time >= "${from}" AND ` +
    `sleep.interval.civil_end_time < "${addDays(to, 1)}"`
  const minutesByDay = new Map<string, number>()
  let pageToken: string | undefined
  do {
    const params = new URLSearchParams({ filter, pageSize: '25' })
    if (pageToken) params.set('pageToken', pageToken)
    const res: ListResponse = await apiFetch<ListResponse>(
      'health',
      `${HEALTH}/users/me/dataTypes/sleep/dataPoints?${params}`,
    )
    for (const dp of res.dataPoints ?? []) {
      const date = sleepEndDate(dp)
      const minutes = sleepMinutes(dp)
      if (date && minutes !== undefined) {
        minutesByDay.set(date, (minutesByDay.get(date) ?? 0) + minutes)
      }
    }
    pageToken = res.nextPageToken || undefined
  } while (pageToken)

  return [...minutesByDay].map(([date, minutes]) => ({
    date,
    value: roundTo(minutes / 60, metric.decimals),
  }))
}

export function fetchMetricDays(metric: HealthMetric, from: string, to: string): Promise<DayValue[]> {
  return metric.mode === 'sleep' ? fetchSleep(metric, from, to) : fetchDailyRollup(metric, from, to)
}

// ---- Sync ------------------------------------------------------------------

export function healthEntryId(itemId: string, date: string): string {
  return `h-${itemId}-${date}`
}

/** Health values are daily, so they are stamped at local noon of their day. */
export function healthEntryTimestamp(date: string): string {
  const d = parseDateKey(date)
  d.setHours(12, 0, 0, 0)
  return d.toISOString()
}

export function toHealthEntries(item: Item, days: DayValue[]): Entry[] {
  return days.map((d) => ({
    id: healthEntryId(item.id, d.date),
    itemId: item.id,
    timestamp: healthEntryTimestamp(d.date),
    date: d.date,
    value: d.value,
    choices: {},
  }))
}

/** Only the entries that are new or whose value changed. */
export function changedEntries(existing: Entry[], fetched: Entry[]): Entry[] {
  const byId = new Map(existing.map((e) => [e.id, e]))
  return fetched.filter((f) => {
    const cur = byId.get(f.id)
    return !cur || cur.value !== f.value
  })
}

export interface SyncResult {
  entries: Entry[]
  errors: Record<string, string>
}

async function mapWithConcurrency<T, R>(
  list: T[],
  limit: number,
  fn: (x: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(list.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (next < list.length) {
      const i = next++
      results[i] = await fn(list[i])
    }
  })
  await Promise.all(workers)
  return results
}

/** Fetches the last `days` days for each enabled Google Health item. */
export async function syncHealthItems(items: Item[], days: number): Promise<SyncResult> {
  const to = todayKey()
  const from = addDays(to, -(Math.max(1, days) - 1))
  const targets = items.filter((i) => i.source === 'health' && i.enabled)
  const errors: Record<string, string> = {}
  const entries: Entry[] = []
  // Multiple metrics (e.g. calories, protein, fat) can share one dailyRollUp endpoint.
  const rollupCache = new Map<string, Promise<Json[]>>()

  await mapWithConcurrency(targets, 3, async (item) => {
    const metric = HEALTH_METRICS_BY_KEY[item.healthKey]
    if (!metric) {
      errors[item.id] = `Unknown Google Health metric "${item.healthKey}"`
      return
    }
    try {
      let values: DayValue[]
      if (metric.mode === 'sleep') {
        values = await fetchMetricDays(metric, from, to)
      } else {
        const dataType = metric.dataType ?? metric.key
        const cacheKey = `${dataType}:${metric.maxRangeDays}`
        let pending = rollupCache.get(cacheKey)
        if (!pending) {
          pending = fetchDailyRollupPoints(dataType, metric.maxRangeDays, from, to)
          rollupCache.set(cacheKey, pending)
        }
        values = extractRollupDays(metric, await pending)
      }
      entries.push(...toHealthEntries(item, values))
    } catch (err) {
      // An expired/missing sign-in affects every metric; surface it once.
      if (err instanceof AuthRequiredError) throw err
      errors[item.id] = err instanceof Error ? err.message : String(err)
    }
  })

  return { entries, errors }
}
