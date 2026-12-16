import { dailyValue, groupEntriesByItemAndDate, hasSchedule } from './aggregate'
import { breakdownLabel, breakdownsOf, filterByBreakdown, type Breakdown } from './categories'
import { addDays, dateKey, dayRange, todayKey } from './dates'
import type { CorrelationRole, Entry, Item, ItemSource, Settings } from '../types'

export const MIN_CORRELATION_DAYS = 7
export const MIN_ABS_R = 0.3
export const MAX_P_VALUE = 0.05
export const MAX_LAG_DAYS = 3
/** Minimum |r| advantage for a lagged link to establish temporal cause-and-effect over reverse/same-day. */
const CAUSAL_MARGIN = 0.08

export interface Series {
  /** Unique key: item.id, or `${item.id}::${category}::${option}` for a breakdown. */
  key: string
  itemId: string
  label: string
  itemName: string
  source: ItemSource
  healthKey: string
  role: CorrelationRole
  breakdown: Breakdown | null
  firstDate: string
  lastDate: string
  values: Map<string, number>
}

export type CorrelationDirection = 'a-to-b' | 'b-to-a' | 'same-day'
export type CorrelationStrength = 'strong' | 'moderate' | 'mild'

export interface CorrelationResult {
  id: string
  /** Primary (cause when directional, otherwise first series). */
  cause: Series
  /** Secondary (effect when directional, otherwise second series). */
  effect: Series
  /** Pearson correlation coefficient (-1 to 1). */
  r: number
  /** Two-tailed p-value from Student's t-distribution. */
  pValue: number
  /** Number of overlapping days used in the calculation. */
  sampleSize: number
  /** 0 for same-day association; >= 1 means `cause` precedes `effect` by `lagDays` days. */
  lagDays: number
  /** Whether temporal precedence established a probable cause -> effect direction. */
  isCausal: boolean
  direction: CorrelationDirection
  strength: CorrelationStrength
}

interface PairStat {
  r: number
  pValue: number
  n: number
}

// ---- Statistical helpers ---------------------------------------------------

function logGamma(z: number): number {
  const g = 7
  const c = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ]
  if (z < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z)
  }
  const x = z - 1
  let sum = c[0]
  for (let i = 1; i < g + 2; i++) sum += c[i] / (x + i)
  const t = x + g + 0.5
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum)
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200
  const EPS = 3e-7
  const FPMIN = 1e-30
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < FPMIN) d = FPMIN
  d = 1 / d
  let h = d
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < EPS) break
  }
  return h
}

/** Regularized incomplete beta function I_x(a, b) for 0 <= x <= 1. */
function regularizedBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  )
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a
  return 1 - (bt * betacf(b, a, 1 - x)) / b
}

/** Two-tailed p-value for Pearson r with n paired observations. */
export function pearsonPValue(r: number, n: number): number {
  if (n <= 2) return 1
  const absR = Math.min(1, Math.abs(r))
  if (absR >= 1 - 1e-12) return 0
  if (absR === 0) return 1
  const df = n - 2
  const t2 = (df * absR * absR) / (1 - absR * absR)
  return regularizedBeta(df / 2, 0.5, df / (df + t2))
}

/** Pearson r on paired arrays of equal length. Returns null when variance is zero or n < 3. */
export function pearsonR(xs: number[], ys: number[]): number | null {
  const n = xs.length
  if (n !== ys.length || n < 3) return null
  let sumX = 0
  let sumY = 0
  for (let i = 0; i < n; i++) {
    sumX += xs[i]
    sumY += ys[i]
  }
  const meanX = sumX / n
  const meanY = sumY / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX
    const dy = ys[i] - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const den = Math.sqrt(denX * denY)
  if (den === 0) return null
  return Math.max(-1, Math.min(1, num / den))
}

// ---- Series construction ---------------------------------------------------

/**
 * Builds one daily-value series per enabled item, plus one per sub-category breakdown.
 * Each item is evaluated only across its own active span [firstEntryDate, lastEntryDate]
 * so staggered start/end dates do not inject artificial zeros.
 */
export function buildAllSeries(items: Item[], entries: Entry[], settings: Settings): Series[] {
  const grouped = groupEntriesByItemAndDate(entries)
  const out: Series[] = []

  for (const item of items) {
    if (!item.enabled) continue
    const byDate = grouped.get(item.id)
    const scheduled = hasSchedule(item)
    if ((!byDate || byDate.size === 0) && !scheduled) continue

    const dates = byDate ? [...byDate.keys()].sort() : []
    let firstDate = dates[0] ?? ''
    let lastDate = dates[dates.length - 1] ?? ''
    if (scheduled) {
      const createdTs = Date.parse(item.createdAt)
      const start = Number.isFinite(createdTs) ? dateKey(new Date(createdTs)) : todayKey()
      const today = todayKey()
      firstDate = firstDate ? (start < firstDate ? start : firstDate) : start
      lastDate = lastDate ? (today > lastDate ? today : lastDate) : today
    }
    const span = dayRange(firstDate, lastDate)

    const buildMap = (breakdown: Breakdown | null): Map<string, number> => {
      const map = new Map<string, number>()
      for (const date of span) {
        const es = filterByBreakdown(byDate?.get(date) ?? [], breakdown)
        const v = dailyValue(item, es, date, settings, breakdown === null)
        if (v !== null) map.set(date, v)
      }
      return map
    }

    out.push({
      key: item.id,
      itemId: item.id,
      label: item.name,
      itemName: item.name,
      source: item.source,
      healthKey: item.healthKey,
      role: item.role,
      breakdown: null,
      firstDate,
      lastDate,
      values: buildMap(null),
    })

    for (const b of breakdownsOf(item)) {
      out.push({
        key: `${item.id}::${b.category}::${b.option}`,
        itemId: item.id,
        label: `${item.name} (${breakdownLabel(b)})`,
        itemName: item.name,
        source: item.source,
        healthKey: item.healthKey,
        role: item.role,
        breakdown: b,
        firstDate,
        lastDate,
        values: buildMap(b),
      })
    }
  }

  return out
}

// ---- Lagged correlation & causal inference ---------------------------------

/**
 * Evaluates Pearson r between `a[d]` and `b[d + lagDays]`.
 * Positive `lagDays` tests whether `a` precedes (and predicts) `b`.
 */
function laggedStat(a: Series, b: Series, lagDays: number): PairStat | null {
  const xs: number[] = []
  const ys: number[] = []
  for (const [dateA, valA] of a.values) {
    const dateB = lagDays === 0 ? dateA : addDays(dateA, lagDays)
    const valB = b.values.get(dateB)
    if (valB === undefined) continue
    xs.push(valA)
    ys.push(valB)
  }
  if (xs.length < MIN_CORRELATION_DAYS) return null
  const r = pearsonR(xs, ys)
  if (r === null) return null
  return { r, pValue: pearsonPValue(r, xs.length), n: xs.length }
}

function isViable(stat: PairStat | null): stat is PairStat {
  return stat !== null && Math.abs(stat.r) >= MIN_ABS_R && stat.pValue <= MAX_P_VALUE
}

function strengthOf(r: number): CorrelationStrength {
  const abs = Math.abs(r)
  if (abs >= 0.7) return 'strong'
  if (abs >= 0.5) return 'moderate'
  return 'mild'
}

interface BestLag {
  lag: number
  stat: PairStat
}

function pickBestForwardLag(a: Series, b: Series, maxLag: number): BestLag | null {
  let best: BestLag | null = null
  for (let lag = 1; lag <= maxLag; lag++) {
    const stat = laggedStat(a, b, lag)
    if (!isViable(stat)) continue
    if (!best || Math.abs(stat.r) > Math.abs(best.stat.r)) best = { lag, stat }
  }
  return best
}

// ---- Obvious & disallowed pair filtering ----------------------------------

/** Order-independent canonical key for a pair of series. */
export function correlationPairKey(keyA: string, keyB: string): string {
  return keyA < keyB ? JSON.stringify([keyA, keyB]) : JSON.stringify([keyB, keyA])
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

/**
 * Computes all viable correlations across enabled items and their breakdowns,
 * establishing probable cause-and-effect via temporal precedence (1..MAX_LAG_DAYS)
 * when one direction clearly dominates the reverse and same-day association.
 */
export function computeCorrelations(
  items: Item[],
  entries: Entry[],
  settings: Settings,
): CorrelationResult[] {
  const allSeries = buildAllSeries(items, entries, settings)
  const disallowed = new Set(settings.disallowedCorrelations.map((d) => d.pairKey))
  const results: CorrelationResult[] = []

  for (let i = 0; i < allSeries.length; i++) {
    const a = allSeries[i]
    for (let j = i + 1; j < allSeries.length; j++) {
      const b = allSeries[j]
      // Do not correlate an item with its own breakdown or two breakdowns of the same item.
      if (a.itemId === b.itemId) continue
      // Two causes or two effects cannot be correlated.
      if (a.role === 'cause' && b.role === 'cause') continue
      if (a.role === 'effect' && b.role === 'effect') continue
      if (isObviousPair(a, b)) continue
      if (disallowed.has(correlationPairKey(a.key, b.key))) continue

      const canABeCause = a.role !== 'effect' && b.role !== 'cause'
      const canBBeCause = b.role !== 'effect' && a.role !== 'cause'

      const sameDay = laggedStat(a, b, 0)
      const aToB = canABeCause ? pickBestForwardLag(a, b, MAX_LAG_DAYS) : null
      const bToA = canBBeCause ? pickBestForwardLag(b, a, MAX_LAG_DAYS) : null

      const viableSame = isViable(sameDay) ? sameDay : null
      if (!viableSame && !aToB && !bToA) continue

      const r0 = viableSame ? Math.abs(viableSame.r) : 0
      const rAB = aToB ? Math.abs(aToB.stat.r) : 0
      const rBA = bToA ? Math.abs(bToA.stat.r) : 0

      // Establish cause -> effect when a forward lag is viable, beats the reverse lag
      // by at least CAUSAL_MARGIN (or reverse isn't viable), and is at least as strong
      // as same-day (or same-day isn't viable).
      const abBeatsBa = aToB !== null && (!bToA || rAB >= rBA + CAUSAL_MARGIN)
      const baBeatsAb = bToA !== null && (!aToB || rBA >= rAB + CAUSAL_MARGIN)

      let chosen: CorrelationResult | null = null

      if (abBeatsBa && aToB && (!viableSame || rAB >= r0)) {
        chosen = {
          id: `${a.key}->${b.key}@${aToB.lag}`,
          cause: a,
          effect: b,
          r: aToB.stat.r,
          pValue: aToB.stat.pValue,
          sampleSize: aToB.stat.n,
          lagDays: aToB.lag,
          isCausal: true,
          direction: 'a-to-b',
          strength: strengthOf(aToB.stat.r),
        }
      } else if (baBeatsAb && bToA && (!viableSame || rBA >= r0)) {
        chosen = {
          id: `${b.key}->${a.key}@${bToA.lag}`,
          cause: b,
          effect: a,
          r: bToA.stat.r,
          pValue: bToA.stat.pValue,
          sampleSize: bToA.stat.n,
          lagDays: bToA.lag,
          isCausal: true,
          direction: 'b-to-a',
          strength: strengthOf(bToA.stat.r),
        }
      } else if (viableSame) {
        const flip = b.role === 'cause' || a.role === 'effect'
        const first = flip ? b : a
        const second = flip ? a : b
        chosen = {
          id: `${first.key}<->${second.key}@0`,
          cause: first,
          effect: second,
          r: viableSame.r,
          pValue: viableSame.pValue,
          sampleSize: viableSame.n,
          lagDays: 0,
          isCausal: false,
          direction: 'same-day',
          strength: strengthOf(viableSame.r),
        }
      } else if (abBeatsBa && aToB) {
        chosen = {
          id: `${a.key}->${b.key}@${aToB.lag}`,
          cause: a,
          effect: b,
          r: aToB.stat.r,
          pValue: aToB.stat.pValue,
          sampleSize: aToB.stat.n,
          lagDays: aToB.lag,
          isCausal: true,
          direction: 'a-to-b',
          strength: strengthOf(aToB.stat.r),
        }
      } else if (baBeatsAb && bToA) {
        chosen = {
          id: `${b.key}->${a.key}@${bToA.lag}`,
          cause: b,
          effect: a,
          r: bToA.stat.r,
          pValue: bToA.stat.pValue,
          sampleSize: bToA.stat.n,
          lagDays: bToA.lag,
          isCausal: true,
          direction: 'b-to-a',
          strength: strengthOf(bToA.stat.r),
        }
      }

      if (chosen) results.push(chosen)
    }
  }

  // Sort causal links first if comparable, then by |r| descending, then lower p-value.
  results.sort((x, y) => {
    const diff = Math.abs(y.r) - Math.abs(x.r)
    if (Math.abs(diff) > 0.02) return diff
    if (x.isCausal !== y.isCausal) return x.isCausal ? -1 : 1
    return x.pValue - y.pValue
  })

  return results
}
