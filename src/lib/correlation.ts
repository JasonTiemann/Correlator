import { dailyValue, groupEntriesByItemAndDate, hasSchedule } from './aggregate'
import { breakdownLabel, breakdownsOf, filterByBreakdown, type Breakdown } from './categories'
import { dateKey, dayRange, diffDays, parseDateKey, todayKey } from './dates'
import { eventCoincidence, type DayTimes } from './eventCoincidence'
import { findGroupFindings } from './groupCorrelation'
import {
  benjaminiHochberg,
  effectiveN,
  fisherExact,
  hashSeed,
  pearsonPValue,
  pearsonR,
  permutationPValue,
  rankitR,
} from './stats'
import type { CorrelationRole, Entry, Item, ItemSource, Settings } from '../types'

export const MIN_CORRELATION_DAYS = 7
export const MIN_ABS_R = 0.3
/** Benjamini-Hochberg false discovery rate, applied within each family of tests. */
export const MAX_Q_VALUE = 0.1
export const MAX_LAG_DAYS = 7
/** Lag windows (days) tested for delayed cause -> effect pairs: 1d, 2d, 3d, 5d, and 1 week. */
export const LAG_DAYS = [1, 2, 3, 5, 7] as const
/** Multi-day rolling event-count windows (days) for timestamp items. */
export const COUNT_WINDOWS_DAYS = [3, 5, 7] as const
/** Below this many days an analytic p-value must also pass a permutation test (Bishara & Hittner). */
export const SMALL_SAMPLE_DAYS = 20
/** A yes/no split needs at least this many days on its smaller side to say anything. */
export const MIN_SPLIT_DAYS = 3
export const TRIGGER_WINDOW_MINUTES = 180
/** Candidate within-day trigger windows (minutes): 30m, 1h, 2h, 3h, 6h, 12h. */
export const TRIGGER_WINDOWS_MINUTES = [30, 60, 120, 180, 360, 720] as const
export const MIN_TRIGGER_EVENTS = 5
export const MIN_TRIGGER_LIFT = 1.5
export const MIN_TRIGGER_RATE = 0.3
/** Minimum |r| advantage for a lagged link to establish temporal cause-and-effect over reverse/same-day. */
const CAUSAL_MARGIN = 0.08
const CONFIRM_P = 0.05
const PERMUTATION_ROUNDS = 999
/** Days of overlap before checking whether a link is just a weekday pattern (fewer for scheduled items). */
const WEEKDAY_CHECK_DAYS = 21
const WEEKDAY_CHECK_DAYS_SCHEDULED = 14
/** A link is "mostly a weekday pattern" when less than this share survives removing weekday means. */
const WEEKDAY_KEEP_SHARE = 0.5
/** Share of days with exactly one event above which first/last time collapse into one "time" series. */
const SINGLE_EVENT_SHARE = 0.8

/**
 * What a series measures, which decides the statistic used on it:
 * binary (yes/no days), count (events per day), continuous (any number),
 * bounded (a value with min and max, e.g. a 0-100 rating; treated as ordinal),
 * timeOfDay (minutes after midnight of a timestamp item's first/last event).
 */
export type SeriesKind = 'binary' | 'count' | 'continuous' | 'bounded' | 'timeOfDay'
export type TimeFeature = 'first' | 'last' | 'time' | 'any' | 'gap' | 'span' | 'sum3d' | 'sum5d' | 'sum7d'

export interface Series {
  /** Unique key: item.id, `${item.id}::${category}::${option}` for a breakdown, `${item.id}@first` etc. for a time. */
  key: string
  itemId: string
  label: string
  itemName: string
  kind: SeriesKind
  /** The item's stored unit (Health units are metric; convert for display). */
  unit: string
  source: ItemSource
  healthKey: string
  role: CorrelationRole
  breakdown: Breakdown | null
  timeFeature: TimeFeature | null
  /** Built partly from a weekly schedule, so it tracks the weekday by design. */
  scheduled: boolean
  firstDate: string
  lastDate: string
  values: Map<string, number>
  /** Count series only: each day's event clock times (minutes after local midnight). */
  times: Map<string, number[]> | null
}

export type CorrelationDirection = 'a-to-b' | 'b-to-a' | 'same-day'
export type CorrelationStrength = 'strong' | 'moderate' | 'mild'
/** phi: yes/no against yes/no (Fisher exact test). rankit: everything else. */
export type CorrelationMethod = 'phi' | 'rankit'
export type Confidence = 'very likely' | 'likely' | 'possible'

interface FindingBase {
  id: string
  /** The test's p-value (analytic, or from surrogates for triggers). */
  pValue: number
  /** Benjamini-Hochberg adjusted p-value within the finding's family. */
  qValue: number
  confidence: Confidence
  /** Days the finding is based on. */
  sampleSize: number
  strength: CorrelationStrength
  /** 0..1 effect size comparable across kinds (ranking, graph edge width). */
  score: number
  /** +1 when the effect rises with the cause (or condition), −1 when it falls. */
  sign: 1 | -1
}

/** The other side's average on days with vs without the yes/no side. */
export interface Contrast {
  on: 'cause' | 'effect'
  withMean: number
  withoutMean: number
  withDays: number
  withoutDays: number
}

/** A day-level correlation between two series, same day or with the cause leading by lagDays. */
export interface PairFinding extends FindingBase {
  kind: 'pair'
  cause: Series
  effect: Series
  /** Correlation coefficient (-1 to 1): phi for two yes/no series, otherwise rankit r. */
  r: number
  method: CorrelationMethod
  /** 0 for same-day association; >= 1 means `cause` precedes `effect` by `lagDays` days. */
  lagDays: number
  /** Whether temporal precedence established a probable cause -> effect direction. */
  isCausal: boolean
  direction: CorrelationDirection
  /** The link mostly disappears once each series' weekday averages are removed. */
  weekdayPattern: boolean
  contrast: Contrast | null
}

/** Effect events that follow cause events within hours (event coincidence analysis). */
export interface TriggerFinding extends FindingBase {
  kind: 'trigger'
  cause: Series
  effect: Series
  windowMinutes: number
  /** Share of cause events followed by an effect event within the window. */
  triggerRate: number
  /** Share of effect events preceded by a cause event within the window. */
  precursorRate: number
  causeEvents: number
  effectEvents: number
  /** Observed coincidences relative to day-shuffled surrogates. */
  lift: number
}

export interface GroupCondition {
  series: Series
  /** true: value above `threshold` (for yes/no: it happened). false: at or below. */
  high: boolean
  threshold: number
}

export interface GroupCell {
  days: number
  /** Effect's average (share of days for yes/no) in this cell, in the effect's own units. */
  mean: number
}

/** Two conditions that together go with the effect more than either alone. */
export interface GroupFinding extends FindingBase {
  kind: 'group'
  conditions: [GroupCondition, GroupCondition]
  effect: Series
  both: GroupCell
  firstOnly: GroupCell
  secondOnly: GroupCell
  neither: GroupCell
  /** |r| of "both conditions" against the effect, and of the better single condition. */
  groupR: number
  bestSingleR: number
}

export type CorrelationResult = PairFinding | TriggerFinding | GroupFinding
export type LinkFinding = PairFinding | TriggerFinding

export const isLinkFinding = (f: CorrelationResult): f is LinkFinding => f.kind !== 'group'

/** Whether the finding has a time order (lagged pair or within-hours trigger). */
export const isDirected = (f: LinkFinding): boolean => f.kind === 'trigger' || f.isCausal

// ---- Series construction ---------------------------------------------------

function seriesKind(item: Item): SeriesKind {
  switch (item.type) {
    case 'boolean':
      return 'binary'
    case 'timestamp':
      return 'count'
    case 'value':
      return item.min !== null && item.max !== null ? 'bounded' : 'continuous'
  }
}

function minutesAfterMidnight(iso: string): number {
  const d = new Date(iso)
  return d.getHours() * 60 + d.getMinutes()
}

function timesByDate(byDate: Map<string, Entry[]>, breakdown: Breakdown | null) {
  const out = new Map<string, number[]>()
  for (const [date, es] of byDate) {
    const times = filterByBreakdown(es, breakdown)
      .map((e) => minutesAfterMidnight(e.timestamp))
      .sort((a, b) => a - b)
    if (times.length > 0) out.set(date, times)
  }
  return out
}

/** Binary presence series (days with vs without the activity) when count isn't already 0/1. */
function presenceSeries(base: Series): Series | null {
  let hasMulti = false
  let withDays = 0
  const values = new Map<string, number>()
  for (const [date, count] of base.values) {
    if (count > 1) hasMulti = true
    if (count > 0) withDays++
    values.set(date, count > 0 ? 1 : 0)
  }
  const withoutDays = values.size - withDays
  if (!hasMulti || withDays < MIN_SPLIT_DAYS || withoutDays < MIN_SPLIT_DAYS) return null
  return {
    ...base,
    key: `${base.itemId}@any`,
    label: `${base.itemName} (any)`,
    kind: 'binary',
    unit: '',
    timeFeature: 'any',
    values,
    times: null,
  }
}

/** Average minutes between consecutive events on multi-event days. */
function gapSeries(base: Series, times: Map<string, number[]>): Series | null {
  const values = new Map<string, number>()
  for (const [date, t] of times) {
    if (t.length < 2) continue
    const gaps = t.length - 1
    values.set(date, (t[t.length - 1] - t[0]) / gaps)
  }
  if (values.size < MIN_CORRELATION_DAYS) return null
  return {
    ...base,
    key: `${base.itemId}@gap`,
    label: `${base.itemName} (time between)`,
    kind: 'continuous',
    unit: 'min',
    timeFeature: 'gap',
    values,
    times: null,
  }
}

/** Elapsed minutes from first to last event on days with 2+ events (only when 3+ occurs). */
function spanSeries(base: Series, times: Map<string, number[]>): Series | null {
  let hasThree = false
  const values = new Map<string, number>()
  for (const [date, t] of times) {
    if (t.length < 2) continue
    if (t.length >= 3) hasThree = true
    values.set(date, t[t.length - 1] - t[0])
  }
  if (!hasThree || values.size < MIN_CORRELATION_DAYS) return null
  return {
    ...base,
    key: `${base.itemId}@span`,
    label: `${base.itemName} (duration)`,
    kind: 'continuous',
    unit: 'min',
    timeFeature: 'span',
    values,
    times: null,
  }
}

/** Multi-day rolling event counts (how many times the action happened over 3, 5, or 7 days). */
function rollingCountSeries(base: Series): Series[] {
  const span = dayRange(base.firstDate, base.lastDate)
  const out: Series[] = []
  for (const w of COUNT_WINDOWS_DAYS) {
    if (span.length < w + MIN_CORRELATION_DAYS - 1) continue
    const values = new Map<string, number>()
    let running = 0
    for (let i = 0; i < span.length; i++) {
      running += base.values.get(span[i]) ?? 0
      if (i >= w) running -= base.values.get(span[i - w]) ?? 0
      if (i >= w - 1) values.set(span[i], running)
    }
    const feature = `sum${w}d` as TimeFeature
    out.push({
      ...base,
      key: `${base.itemId}@${feature}`,
      label: `${base.itemName} (${w}-day total)`,
      kind: 'count',
      timeFeature: feature,
      firstDate: span[w - 1],
      values,
      times: null,
    })
  }
  return out
}

/** First/last clock-time series for a timestamp item; one "time" series when it is logged once a day. */
function timeOfDaySeries(base: Series, times: Map<string, number[]>): Series[] {
  if (times.size < MIN_CORRELATION_DAYS) return []
  const singles = [...times.values()].filter((t) => t.length === 1).length
  const features: TimeFeature[] =
    singles / times.size >= SINGLE_EVENT_SHARE ? ['time'] : ['first', 'last']
  return features.map((feature) => {
    const values = new Map<string, number>()
    for (const [date, t] of times) values.set(date, feature === 'last' ? t[t.length - 1] : t[0])
    return {
      ...base,
      key: `${base.itemId}@${feature}`,
      label: `${base.itemName} (${feature === 'time' ? 'time' : `${feature} time`})`,
      kind: 'timeOfDay',
      unit: '',
      timeFeature: feature,
      values,
      times: null,
    }
  })
}

/**
 * Builds one daily-value series per enabled item, plus one per sub-category
 * breakdown and, for timestamp items, clock-time series. Each item is evaluated
 * only across its own active span [firstEntryDate, lastEntryDate] so staggered
 * start/end dates do not inject artificial zeros.
 */
export function buildAllSeries(items: Item[], entries: Entry[], settings: Settings): Series[] {
  // Future days do not exist, so nothing after today feeds a calculation.
  const today = todayKey()
  const grouped = groupEntriesByItemAndDate(entries.filter((e) => e.date <= today))
  const out: Series[] = []

  for (const item of items) {
    if (!item.enabled) continue
    const byDate = grouped.get(item.id) ?? new Map<string, Entry[]>()
    const scheduled = hasSchedule(item)
    // Unmarked yes/no and timestamp days mean false / 0, so they run from creation until today.
    const runsToToday = scheduled || item.type === 'boolean' || item.type === 'timestamp'
    if (byDate.size === 0 && !runsToToday) continue

    const dates = [...byDate.keys()].sort()
    let firstDate = dates[0] ?? ''
    let lastDate = dates[dates.length - 1] ?? ''
    if (runsToToday) {
      const createdTs = Date.parse(item.createdAt)
      const created = Number.isFinite(createdTs) ? dateKey(new Date(createdTs)) : today
      const start = created > today ? today : created
      firstDate = firstDate ? (start < firstDate ? start : firstDate) : start
      lastDate = lastDate ? (today > lastDate ? today : lastDate) : today
    }
    const span = dayRange(firstDate, lastDate)
    const kind = seriesKind(item)

    const buildMap = (breakdown: Breakdown | null): Map<string, number> => {
      const map = new Map<string, number>()
      for (const date of span) {
        const es = filterByBreakdown(byDate.get(date) ?? [], breakdown)
        const v = dailyValue(item, es, date, settings, breakdown === null)
        if (v !== null) map.set(date, v)
      }
      return map
    }

    const base: Series = {
      key: item.id,
      itemId: item.id,
      label: item.name,
      itemName: item.name,
      kind,
      unit: item.unit,
      source: item.source,
      healthKey: item.healthKey,
      role: item.role,
      breakdown: null,
      timeFeature: null,
      scheduled,
      firstDate,
      lastDate,
      values: buildMap(null),
      times: kind === 'count' ? timesByDate(byDate, null) : null,
    }
    out.push(base)

    for (const b of breakdownsOf(item)) {
      out.push({
        ...base,
        key: `${item.id}::${b.category}::${b.option}`,
        label: `${item.name} (${breakdownLabel(b)})`,
        breakdown: b,
        scheduled: false,
        values: buildMap(b),
        times: kind === 'count' ? timesByDate(byDate, b) : null,
      })
    }

    if (base.times) {
      out.push(...timeOfDaySeries(base, base.times))
      const any = presenceSeries(base)
      if (any) out.push(any)
      const gap = gapSeries(base, base.times)
      if (gap) out.push(gap)
      const span = spanSeries(base, base.times)
      if (span) out.push(span)
      out.push(...rollingCountSeries(base))
    }
  }

  return out
}

// ---- Aligned tracks ---------------------------------------------------------

/** A series laid out on the run's shared day grid (NaN = no value that day). */
export interface Track {
  series: Series
  values: Float64Array
  firstIndex: number
  lastIndex: number
  /** Lag-1 autocorrelation over consecutive tracked days (0 when unknown). */
  autocorr: number
}

interface Grid {
  start: string
  length: number
  /** Weekday (0 = Sun) of day index 0. */
  startWeekday: number
}

function buildGrid(series: Series[]): Grid | null {
  if (series.length === 0) return null
  let start = series[0].firstDate
  let end = series[0].lastDate
  for (const s of series) {
    if (s.firstDate < start) start = s.firstDate
    if (s.lastDate > end) end = s.lastDate
  }
  return { start, length: diffDays(start, end) + 1, startWeekday: parseDateKey(start).getDay() }
}

function lag1Autocorrelation(values: Float64Array): number {
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i + 1 < values.length; i++) {
    if (Number.isNaN(values[i]) || Number.isNaN(values[i + 1])) continue
    xs.push(values[i])
    ys.push(values[i + 1])
  }
  return pearsonR(xs, ys) ?? 0
}

function toTrack(series: Series, grid: Grid): Track {
  const values = new Float64Array(grid.length).fill(Number.NaN)
  for (const [date, v] of series.values) values[diffDays(grid.start, date)] = v
  return {
    series,
    values,
    firstIndex: diffDays(grid.start, series.firstDate),
    lastIndex: diffDays(grid.start, series.lastDate),
    autocorr: lag1Autocorrelation(values),
  }
}

/** Pairs x[i] with y[i + lag] wherever both have a value. */
function aligned(x: Track, y: Track, lag: number): { xs: number[]; ys: number[] } {
  const xs: number[] = []
  const ys: number[] = []
  const from = Math.max(x.firstIndex, y.firstIndex - lag)
  const to = Math.min(x.lastIndex, y.lastIndex - lag)
  for (let i = from; i <= to; i++) {
    const a = x.values[i]
    const b = y.values[i + lag]
    if (Number.isNaN(a) || Number.isNaN(b)) continue
    xs.push(a)
    ys.push(b)
  }
  return { xs, ys }
}

// ---- Pair statistics --------------------------------------------------------

interface LagStat {
  r: number
  p: number
  q: number
  n: number
  method: CorrelationMethod
}

function splitSizes(values: number[]): [number, number] {
  let yes = 0
  for (const v of values) if (v > 0) yes++
  return [yes, values.length - yes]
}

const hasBothSides = (values: number[]) => Math.min(...splitSizes(values)) >= MIN_SPLIT_DAYS

/**
 * Correlation of x[d] with y[d + lag]. Yes/no against yes/no uses phi with a
 * Fisher exact test; everything else uses rankit r. Either way the t-test runs
 * on an autocorrelation-adjusted sample size, because day-to-day carry-over
 * makes unrelated series look correlated (Dean & Dunsmuir 2016).
 */
function lagStat(x: Track, y: Track, lag: number): LagStat | null {
  const { xs, ys } = aligned(x, y, lag)
  const n = xs.length
  if (n < MIN_CORRELATION_DAYS) return null
  const xBinary = x.series.kind === 'binary'
  const yBinary = y.series.kind === 'binary'
  if ((xBinary && !hasBothSides(xs)) || (yBinary && !hasBothSides(ys))) return null
  const nEff = effectiveN(n, x.autocorr, y.autocorr)

  if (xBinary && yBinary) {
    const r = pearsonR(xs, ys)
    if (r === null) return null
    const table = [0, 0, 0, 0]
    for (let i = 0; i < n; i++) table[(xs[i] > 0 ? 0 : 2) + (ys[i] > 0 ? 0 : 1)]++
    const fisher = fisherExact(table[0], table[1], table[2], table[3])
    return { r, p: Math.max(fisher, pearsonPValue(r, nEff)), q: 1, n, method: 'phi' }
  }

  const r = rankitR(xs, ys)
  if (r === null) return null
  return { r, p: pearsonPValue(r, nEff), q: 1, n, method: 'rankit' }
}

function isViable(stat: LagStat | null): stat is LagStat {
  return stat !== null && Math.abs(stat.r) >= MIN_ABS_R && stat.q <= MAX_Q_VALUE
}

/** Short series: the analytic p-value must also hold up under a permutation test. */
function holdsUpInSmallSample(stat: LagStat, x: Track, y: Track, lag: number, id: string): boolean {
  if (stat.n >= SMALL_SAMPLE_DAYS) return true
  const { xs, ys } = aligned(x, y, lag)
  const statistic = stat.method === 'phi' ? pearsonR : rankitR
  const p = permutationPValue(
    xs,
    ys,
    (a, b) => statistic(a, b) ?? 0,
    PERMUTATION_ROUNDS,
    hashSeed(id),
  )
  return p <= CONFIRM_P
}

/**
 * A lead/lag only counts once the cause's own autocorrelation is filtered out
 * of both series (prewhitening) and the same-signed correlation remains.
 */
function survivesPrewhitening(cause: Track, effect: Track, lag: number, r: number): boolean {
  const phi = cause.autocorr
  const xs: number[] = []
  const ys: number[] = []
  const from = Math.max(cause.firstIndex + 1, effect.firstIndex - lag + 1)
  const to = Math.min(cause.lastIndex, effect.lastIndex - lag)
  for (let i = from; i <= to; i++) {
    const x = cause.values[i]
    const xPrev = cause.values[i - 1]
    const y = effect.values[i + lag]
    const yPrev = effect.values[i + lag - 1]
    if (Number.isNaN(x) || Number.isNaN(xPrev) || Number.isNaN(y) || Number.isNaN(yPrev)) continue
    xs.push(x - phi * xPrev)
    ys.push(y - phi * yPrev)
  }
  if (xs.length < MIN_CORRELATION_DAYS) return false
  const rp = rankitR(xs, ys)
  return rp !== null && Math.sign(rp) === Math.sign(r) && pearsonPValue(rp, xs.length) <= CONFIRM_P
}

function weekdayAdjusted(track: Track, grid: Grid): Float64Array {
  const sums = new Array<number>(7).fill(0)
  const counts = new Array<number>(7).fill(0)
  track.values.forEach((v, i) => {
    if (Number.isNaN(v)) return
    const w = (grid.startWeekday + i) % 7
    sums[w] += v
    counts[w]++
  })
  return track.values.map((v, i) => {
    const w = (grid.startWeekday + i) % 7
    return Number.isNaN(v) ? v : v - sums[w] / counts[w]
  })
}

/** True when removing each series' weekday averages leaves no meaningful link. */
function isWeekdayPattern(
  cause: Track,
  effect: Track,
  lag: number,
  adjusted: (t: Track) => Float64Array,
): boolean {
  const scheduled = cause.series.scheduled || effect.series.scheduled
  const raw = aligned(cause, effect, lag)
  if (raw.xs.length < (scheduled ? WEEKDAY_CHECK_DAYS_SCHEDULED : WEEKDAY_CHECK_DAYS)) return false
  const r0 = pearsonR(raw.xs, raw.ys)
  if (r0 === null) return false
  const ac: Track = { ...cause, values: adjusted(cause) }
  const ae: Track = { ...effect, values: adjusted(effect) }
  const pairs = aligned(ac, ae, lag)
  const ra = pearsonR(pairs.xs, pairs.ys)
  if (ra === null) return true
  // Relative, not against MIN_ABS_R: removing 7 weekday means always costs a little,
  // which would flag every borderline link.
  return Math.sign(ra) !== Math.sign(r0) || Math.abs(ra) < Math.abs(r0) * WEEKDAY_KEEP_SHARE
}

function contrastOf(cause: Track, effect: Track, lag: number): Contrast | null {
  const on = cause.series.kind === 'binary' ? 'cause' : effect.series.kind === 'binary' ? 'effect' : null
  if (!on) return null
  const { xs, ys } = aligned(cause, effect, lag)
  const flag = on === 'cause' ? xs : ys
  const other = on === 'cause' ? ys : xs
  let withSum = 0
  let withDays = 0
  let withoutSum = 0
  let withoutDays = 0
  flag.forEach((f, i) => {
    if (f > 0) {
      withSum += other[i]
      withDays++
    } else {
      withoutSum += other[i]
      withoutDays++
    }
  })
  if (withDays === 0 || withoutDays === 0) return null
  return {
    on,
    withMean: withSum / withDays,
    withoutMean: withoutSum / withoutDays,
    withDays,
    withoutDays,
  }
}

function strengthOf(score: number): CorrelationStrength {
  if (score >= 0.7) return 'strong'
  if (score >= 0.5) return 'moderate'
  return 'mild'
}

export function confidenceOf(q: number): Confidence {
  if (q < 0.01) return 'very likely'
  if (q < 0.05) return 'likely'
  return 'possible'
}

// ---- Obvious & disallowed pair filtering ----------------------------------

/** Order-independent canonical key for a pair of series. */
export function correlationPairKey(keyA: string, keyB: string): string {
  return keyA < keyB ? JSON.stringify([keyA, keyB]) : JSON.stringify([keyB, keyA])
}

/** Key of a group's conditions, used as one side of its disallow pair key. */
export function groupConditionsKey(a: Series, b: Series): string {
  return [a.key, b.key].sort().join(' + ')
}

/** The key stored when the user disallows a finding. */
export function findingPairKey(f: CorrelationResult): string {
  if (f.kind === 'group') {
    return correlationPairKey(groupConditionsKey(f.conditions[0].series, f.conditions[1].series), f.effect.key)
  }
  return correlationPairKey(f.cause.key, f.effect.key)
}

/** Labels shown for a disallowed finding in Settings. */
export function findingLabels(f: CorrelationResult): [string, string] {
  if (f.kind === 'group') {
    return [`${f.conditions[0].series.label} + ${f.conditions[1].series.label}`, f.effect.label]
  }
  return [f.cause.label, f.effect.label]
}

/**
 * Pairs of Google Health keys that are mechanically/physically redundant
 * (e.g. steps directly determine distance; floors directly determine elevation gain).
 */
const OBVIOUS_HEALTH_PAIRS: readonly [string, string][] = [
  ['steps', 'distance'],
  ['floors', 'altitude'],
  ['active-minutes', 'active-zone-minutes'],
  ['total-calories', 'active-energy-burned'],
]

const OBVIOUS_HEALTH_SET = new Set(
  OBVIOUS_HEALTH_PAIRS.map(([a, b]) => correlationPairKey(a, b)),
)

const NAME_ALIAS_GROUPS: readonly (readonly [string, RegExp])[] = [
  ['steps', /^(daily\s+)?steps?$/i],
  ['distance', /^(total\s+|walking\s+|running\s+)?distance$/i],
  ['floors', /^(floors?(\s+climbed)?|stairs?(\s+climbed)?)$/i],
  ['altitude', /^(elevation(\s+gain)?|altitude(\s+gained)?)$/i],
  ['active-minutes', /^active\s+minutes?$/i],
  ['active-zone-minutes', /^active\s+zone\s+minutes?$/i],
  ['total-calories', /^total\s+calories(\s+burned)?$/i],
  ['active-energy-burned', /^active\s+(calories|energy)(\s+burned)?$/i],
]

function canonicalConcept(s: Series): string | null {
  if (s.timeFeature) return null
  if (s.healthKey) return s.healthKey
  const name = s.itemName.trim()
  for (const [concept, re] of NAME_ALIAS_GROUPS) {
    if (re.test(name)) return concept
  }
  return null
}

/** True when two series measure essentially the same physical quantity or a direct derivative. */
export function isObviousPair(a: Series, b: Series): boolean {
  const ca = canonicalConcept(a)
  const cb = canonicalConcept(b)
  if (!ca || !cb) return false
  return OBVIOUS_HEALTH_SET.has(correlationPairKey(ca, cb))
}

/** Can `a` and `b` be compared at all (different items, compatible roles, not filtered)? */
function comparable(a: Series, b: Series, disallowed: Set<string>): boolean {
  // Never an item against its own breakdowns, clock times, or two views of the same item.
  if (a.itemId === b.itemId) return false
  // Two causes or two effects cannot be correlated.
  if (a.role === 'cause' && b.role === 'cause') return false
  if (a.role === 'effect' && b.role === 'effect') return false
  if (isObviousPair(a, b)) return false
  return !disallowed.has(correlationPairKey(a.key, b.key))
}

const canLead = (cause: Series, effect: Series) => cause.role !== 'effect' && effect.role !== 'cause'

// ---- Day-level pairs -------------------------------------------------------

interface PairCandidate {
  a: Track
  b: Track
  same: LagStat | null
  aToB: (LagStat | null)[]
  bToA: (LagStat | null)[]
}

function pairFindings(tracks: Track[], grid: Grid, disallowed: Set<string>): PairFinding[] {
  const candidates: PairCandidate[] = []
  const family: LagStat[] = []
  const lags = LAG_DAYS

  for (let i = 0; i < tracks.length; i++) {
    for (let j = i + 1; j < tracks.length; j++) {
      const a = tracks[i]
      const b = tracks[j]
      if (!comparable(a.series, b.series, disallowed)) continue
      const c: PairCandidate = {
        a,
        b,
        same: lagStat(a, b, 0),
        aToB: canLead(a.series, b.series) ? lags.map((lag) => lagStat(a, b, lag)) : [],
        bToA: canLead(b.series, a.series) ? lags.map((lag) => lagStat(b, a, lag)) : [],
      }
      for (const s of [c.same, ...c.aToB, ...c.bToA]) if (s) family.push(s)
      candidates.push(c)
    }
  }

  const qs = benjaminiHochberg(family.map((s) => s.p))
  family.forEach((s, k) => (s.q = qs[k]))

  const adjustedCache = new Map<Track, Float64Array>()
  const adjusted = (t: Track) => {
    let v = adjustedCache.get(t)
    if (!v) adjustedCache.set(t, (v = weekdayAdjusted(t, grid)))
    return v
  }

  const results: PairFinding[] = []
  for (const { a, b, same, aToB, bToA } of candidates) {
    const bestLag = (cause: Track, effect: Track, stats: (LagStat | null)[]) => {
      let best: { lag: number; stat: LagStat } | null = null
      stats.forEach((stat, k) => {
        const lag = lags[k]
        if (!isViable(stat)) return
        if (best && Math.abs(stat.r) <= Math.abs(best.stat.r)) return
        if (!survivesPrewhitening(cause, effect, lag, stat.r)) return
        if (!holdsUpInSmallSample(stat, cause, effect, lag, `${cause.series.key}->${effect.series.key}@${lag}`)) {
          return
        }
        best = { lag, stat }
      })
      return best as { lag: number; stat: LagStat } | null
    }

    const sameOk =
      isViable(same) && holdsUpInSmallSample(same, a, b, 0, `${a.series.key}<->${b.series.key}`)
    const viableSame = sameOk ? same : null
    const ab = bestLag(a, b, aToB)
    const ba = bestLag(b, a, bToA)
    if (!viableSame && !ab && !ba) continue

    const r0 = viableSame ? Math.abs(viableSame.r) : 0
    const rAB = ab ? Math.abs(ab.stat.r) : 0
    const rBA = ba ? Math.abs(ba.stat.r) : 0

    // Establish cause -> effect when a forward lag is viable, beats the reverse lag
    // by at least CAUSAL_MARGIN (or reverse isn't viable), and is at least as strong
    // as same-day (or same-day isn't viable).
    const abBeatsBa = ab !== null && (!ba || rAB >= rBA + CAUSAL_MARGIN)
    const baBeatsAb = ba !== null && (!ab || rBA >= rAB + CAUSAL_MARGIN)

    let pick: { cause: Track; effect: Track; stat: LagStat; lag: number; direction: CorrelationDirection } | null =
      null
    if (abBeatsBa && ab && (!viableSame || rAB >= r0)) {
      pick = { cause: a, effect: b, stat: ab.stat, lag: ab.lag, direction: 'a-to-b' }
    } else if (baBeatsAb && ba && (!viableSame || rBA >= r0)) {
      pick = { cause: b, effect: a, stat: ba.stat, lag: ba.lag, direction: 'b-to-a' }
    } else if (viableSame) {
      const flip = b.series.role === 'cause' || a.series.role === 'effect'
      pick = {
        cause: flip ? b : a,
        effect: flip ? a : b,
        stat: viableSame,
        lag: 0,
        direction: 'same-day',
      }
    } else if (abBeatsBa && ab) {
      pick = { cause: a, effect: b, stat: ab.stat, lag: ab.lag, direction: 'a-to-b' }
    } else if (baBeatsAb && ba) {
      pick = { cause: b, effect: a, stat: ba.stat, lag: ba.lag, direction: 'b-to-a' }
    }
    if (!pick) continue

    const { cause, effect, stat, lag, direction } = pick
    const score = Math.abs(stat.r)
    results.push({
      kind: 'pair',
      id:
        lag === 0
          ? `${cause.series.key}<->${effect.series.key}@0`
          : `${cause.series.key}->${effect.series.key}@${lag}`,
      cause: cause.series,
      effect: effect.series,
      r: stat.r,
      method: stat.method,
      pValue: stat.p,
      qValue: stat.q,
      confidence: confidenceOf(stat.q),
      sampleSize: stat.n,
      lagDays: lag,
      isCausal: lag > 0,
      direction,
      strength: strengthOf(score),
      score,
      sign: stat.r > 0 ? 1 : -1,
      weekdayPattern: isWeekdayPattern(cause, effect, lag, adjusted),
      contrast: contrastOf(cause, effect, lag),
    })
  }
  return results
}

// ---- Within-hours triggers --------------------------------------------------

function dayTimes(track: Track, grid: Grid): DayTimes {
  const out = new Map<number, number[]>()
  for (const [date, times] of track.series.times ?? []) out.set(diffDays(grid.start, date), times)
  return out
}

function triggerFindings(tracks: Track[], grid: Grid, disallowed: Set<string>): TriggerFinding[] {
  const eventTracks = tracks.filter((t) => t.series.times !== null)
  const timesOf = new Map(eventTracks.map((t) => [t, dayTimes(t, grid)]))

  interface Test {
    cause: Track
    effect: Track
    windowMinutes: number
    days: number
    stats: NonNullable<ReturnType<typeof eventCoincidence>>
    q: number
  }
  const tests: Test[] = []
  for (const cause of eventTracks) {
    for (const effect of eventTracks) {
      if (cause === effect || !comparable(cause.series, effect.series, disallowed)) continue
      if (!canLead(cause.series, effect.series)) continue
      const from = Math.max(cause.firstIndex, effect.firstIndex)
      const to = Math.min(cause.lastIndex, effect.lastIndex)
      if (to - from + 1 < MIN_CORRELATION_DAYS) continue
      const days = Array.from({ length: to - from + 1 }, (_, i) => from + i)
      const causeTimes = timesOf.get(cause) ?? new Map()
      const effectTimes = timesOf.get(effect) ?? new Map()
      for (const windowMinutes of TRIGGER_WINDOWS_MINUTES) {
        const stats = eventCoincidence(
          causeTimes,
          effectTimes,
          days,
          windowMinutes,
          hashSeed(`${cause.series.key}=>${effect.series.key}@${windowMinutes}m`),
        )
        if (!stats || stats.causeEvents < MIN_TRIGGER_EVENTS || stats.effectEvents < MIN_TRIGGER_EVENTS) {
          continue
        }
        tests.push({ cause, effect, windowMinutes, days: days.length, stats, q: 1 })
      }
    }
  }

  const qs = benjaminiHochberg(tests.map((t) => t.stats.pValue))
  tests.forEach((t, k) => (t.q = qs[k]))

  // One finding per unordered pair: lowest q, highest lift, then shortest (most specific) window.
  const best = new Map<string, Test>()
  for (const t of tests) {
    const s = t.stats
    const triggerRate = s.triggered / s.causeEvents
    const precursorRate = s.coincidences / s.effectEvents
    if (t.q > MAX_Q_VALUE || s.lift < MIN_TRIGGER_LIFT || s.coincidences < MIN_SPLIT_DAYS) continue
    if (Math.max(triggerRate, precursorRate) < MIN_TRIGGER_RATE) continue
    const key = correlationPairKey(t.cause.series.key, t.effect.series.key)
    const prev = best.get(key)
    const better =
      !prev ||
      t.q < prev.q ||
      (t.q === prev.q && s.lift > prev.stats.lift) ||
      (t.q === prev.q && s.lift === prev.stats.lift && t.windowMinutes < prev.windowMinutes)
    if (better) best.set(key, t)
  }

  return [...best.values()].map(({ cause, effect, windowMinutes, days, stats: s, q }) => {
    const triggerRate = s.triggered / s.causeEvents
    const precursorRate = s.coincidences / s.effectEvents
    return {
      kind: 'trigger',
      id: `${cause.series.key}=>${effect.series.key}@${windowMinutes}m`,
      cause: cause.series,
      effect: effect.series,
      windowMinutes,
      triggerRate,
      precursorRate,
      causeEvents: s.causeEvents,
      effectEvents: s.effectEvents,
      lift: s.lift,
      pValue: s.pValue,
      qValue: q,
      confidence: confidenceOf(q),
      sampleSize: days,
      strength: s.lift >= 3 ? 'strong' : s.lift >= 2 ? 'moderate' : 'mild',
      score: Math.max(triggerRate, precursorRate),
      sign: 1,
    }
  })
}

// ---- Orchestration -----------------------------------------------------------

const CONFIDENCE_RANK: Record<Confidence, number> = { 'very likely': 0, likely: 1, possible: 2 }

function involvesManual(f: CorrelationResult): boolean {
  if (f.kind === 'group') {
    return f.effect.source === 'manual' || f.conditions.some((c) => c.series.source === 'manual')
  }
  return f.cause.source === 'manual' || f.effect.source === 'manual'
}

// ---- Correlation matrix ----------------------------------------------------

export interface MatrixCell {
  r: number
  n: number
  p: number
  q: number
  method: CorrelationMethod
  /** Clears the same |r| and q bars a finding must (same-day, within the matrix's own tests). */
  reliable: boolean
}

export interface CorrelationMatrix {
  /** One series per item, most reliably linked first. */
  series: Series[]
  /** Lower triangle only: cells[row][col] exists for col < row. null = not comparable or too little data. */
  cells: (MatrixCell | null)[][]
}

/**
 * Same-day correlation of every item with every other, shown as a triangle:
 * a full square would repeat each pair on both sides of the diagonal.
 * Uses each item's overall daily value (no sub-category or clock-time variants)
 * and the same statistics, filters and autocorrelation adjustment as findings.
 */
export function computeCorrelationMatrix(
  items: Item[],
  entries: Entry[],
  settings: Settings,
): CorrelationMatrix | null {
  const all = buildAllSeries(items, entries, settings).filter((s) => s.key === s.itemId)
  const grid = buildGrid(all)
  if (!grid) return null
  const tracks = all.map((s) => toTrack(s, grid))
  const disallowed = new Set(settings.disallowedCorrelations.map((d) => d.pairKey))

  // Stats are symmetric at lag 0, so each pair is computed once and shared by both orders.
  const stats: (LagStat | null)[][] = tracks.map(() => tracks.map(() => null))
  const family: LagStat[] = []
  for (let i = 0; i < tracks.length; i++) {
    for (let j = 0; j < i; j++) {
      if (!comparable(tracks[i].series, tracks[j].series, disallowed)) continue
      const s = lagStat(tracks[j], tracks[i], 0)
      if (!s) continue
      stats[i][j] = s
      stats[j][i] = s
      family.push(s)
    }
  }
  const qs = benjaminiHochberg(family.map((s) => s.p))
  family.forEach((s, k) => (s.q = qs[k]))

  const reliableCount = (i: number) => stats[i].filter((s) => s && isViable(s)).length
  const order = tracks
    .map((_, i) => i)
    .filter((i) => stats[i].some(Boolean))
    .sort(
      (a, b) =>
        reliableCount(b) - reliableCount(a) ||
        tracks[a].series.label.localeCompare(tracks[b].series.label),
    )
  if (order.length < 2) return null

  const cells = order.map((i, row) =>
    order.slice(0, row).map((j): MatrixCell | null => {
      const s = stats[i][j]
      return s ? { r: s.r, n: s.n, p: s.p, q: s.q, method: s.method, reliable: isViable(s) } : null
    }),
  )
  return { series: order.map((i) => tracks[i].series), cells }
}

/**
 * Slices a precomputed matrix to `includedKeys` while preserving the original
 * item ordering and Benjamini-Hochberg `q`-values.
 */
export function filterCorrelationMatrix(
  matrix: CorrelationMatrix,
  includedKeys: ReadonlySet<string>,
): CorrelationMatrix | null {
  const kept: number[] = []
  for (let i = 0; i < matrix.series.length; i++) {
    if (includedKeys.has(matrix.series[i].key)) kept.push(i)
  }
  if (kept.length < 2) return null
  return {
    series: kept.map((i) => matrix.series[i]),
    cells: kept.map((origRow, newRow) =>
      kept.slice(0, newRow).map((origCol) => matrix.cells[origRow][origCol]),
    ),
  }
}

const itemPairKey = (a: Series, b: Series) => [a.itemId, b.itemId].sort().join('|')

/**
 * First/last clock times of the same items restate one link several times, so
 * only the strongest time-of-day variant per pair of items is kept. Same-day
 * clock time vs clock time is dropped when a trigger between the two items
 * already explains it (Y comes a little after X, so their times move together).
 */
function collapseTimeVariants(pairs: PairFinding[], triggers: TriggerFinding[]): PairFinding[] {
  const triggered = new Set(triggers.map((t) => itemPairKey(t.cause, t.effect)))
  const bestTime = new Map<string, PairFinding>()
  const bestCountOrAny = new Map<string, PairFinding>()
  const bestGapOrSpan = new Map<string, PairFinding>()
  const out: PairFinding[] = []

  const keepBetter = (map: Map<string, PairFinding>, key: string, f: PairFinding) => {
    const kept = map.get(key)
    if (!kept || f.score > kept.score || (f.score === kept.score && f.qValue < kept.qValue)) {
      map.set(key, f)
    }
  }

  for (const f of pairs) {
    const key = itemPairKey(f.cause, f.effect)
    const timeSides = Number(f.cause.kind === 'timeOfDay') + Number(f.effect.kind === 'timeOfDay')
    if (timeSides > 0) {
      if (triggered.has(key)) continue
      keepBetter(bestTime, key, f)
      continue
    }
    const isGapOrSpan =
      f.cause.timeFeature === 'gap' ||
      f.cause.timeFeature === 'span' ||
      f.effect.timeFeature === 'gap' ||
      f.effect.timeFeature === 'span'
    if (isGapOrSpan) {
      keepBetter(bestGapOrSpan, key, f)
      continue
    }
    const isCountOrAny =
      f.cause.kind === 'count' ||
      f.cause.timeFeature === 'any' ||
      f.effect.kind === 'count' ||
      f.effect.timeFeature === 'any'
    if (isCountOrAny && f.cause.breakdown === null && f.effect.breakdown === null) {
      keepBetter(bestCountOrAny, key, f)
      continue
    }
    out.push(f)
  }
  return [...out, ...bestCountOrAny.values(), ...bestGapOrSpan.values(), ...bestTime.values()]
}

/**
 * Computes every finding across enabled items and their derived series:
 * day-level pairs (same day or lagged 1..MAX_LAG_DAYS), within-hours triggers
 * between timestamp items, and groups of two conditions that predict an effect
 * better together. Each family is controlled for false discoveries separately.
 */
export function computeCorrelations(
  items: Item[],
  entries: Entry[],
  settings: Settings,
): CorrelationResult[] {
  const allSeries = buildAllSeries(items, entries, settings)
  const grid = buildGrid(allSeries)
  if (!grid) return []
  const tracks = allSeries.map((s) => toTrack(s, grid))
  const disallowed = new Set(settings.disallowedCorrelations.map((d) => d.pairKey))

  const triggers = triggerFindings(tracks, grid, disallowed)
  const results: CorrelationResult[] = [
    ...collapseTimeVariants(pairFindings(tracks, grid, disallowed), triggers),
    ...triggers,
    ...findGroupFindings(tracks, {
      maxQ: MAX_Q_VALUE,
      minAbsR: MIN_ABS_R,
      confidenceOf,
      isRedundant: isObviousPair,
      isDisallowed: (a, b, effect) =>
        disallowed.has(correlationPairKey(groupConditionsKey(a, b), effect.key)),
    }),
  ]

  // Most certain first; actionable (manual) links before Health-only ones, as users
  // rate surprising and useful findings above merely strong ones (Jones & Kelly).
  results.sort((x, y) => {
    const conf = CONFIDENCE_RANK[x.confidence] - CONFIDENCE_RANK[y.confidence]
    if (conf !== 0) return conf
    const weekdayX = x.kind === 'pair' && x.weekdayPattern ? 1 : 0
    const weekdayY = y.kind === 'pair' && y.weekdayPattern ? 1 : 0
    if (weekdayX !== weekdayY) return weekdayX - weekdayY
    const manual = Number(involvesManual(y)) - Number(involvesManual(x))
    if (manual !== 0) return manual
    const diff = y.score - x.score
    if (Math.abs(diff) > 0.02) return diff
    return x.qValue - y.qValue
  })

  return results
}
