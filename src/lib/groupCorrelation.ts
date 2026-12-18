import type {
  Confidence,
  GroupCell,
  GroupCondition,
  GroupFinding,
  Series,
  Track,
} from './correlation'
import {
  benjaminiHochberg,
  effectiveN,
  fisherExact,
  hashSeed,
  pearsonPValue,
  pearsonR,
  permutationPValue,
  rankit,
} from './stats'

export const MIN_GROUP_DAYS = 14
/** Every cell of the 2x2 day table (both / first only / second only / neither) needs this many days. */
export const MIN_GROUP_CELL_DAYS = 3
/** The combination must beat the better single condition's |r| by at least this much. */
export const GROUP_MARGIN = 0.1
/** Users drown in findings (Jones & Kelly), so only the best-supported groups are kept. */
export const MAX_GROUP_FINDINGS = 10
const CONFIRM_P = 0.05
const PERMUTATION_ROUNDS = 999

export interface GroupOptions {
  maxQ: number
  minAbsR: number
  confidenceOf: (q: number) => Confidence
  /** The two conditions measure the same thing (e.g. steps and distance). */
  isRedundant: (a: Series, b: Series) => boolean
  isDisallowed: (a: Series, b: Series, effect: Series) => boolean
}

interface Condition {
  track: Track
  /** Per grid day: 1 above threshold, 0 at or below, -1 no value. */
  flags: Int8Array
  threshold: number
}

interface Outcome {
  track: Track
  /** Rankit-transformed values (raw 0/1 for yes/no), NaN when missing. */
  scaled: Float64Array
}

interface Test {
  a: Condition
  b: Condition
  y: Outcome
  days: number[]
  rawMeans: number[]
  /** Cell (a * 2 + b) that stands out most: the combination being reported. */
  chosen: number
  groupR: number
  bestSingleR: number
  p: number
  q: number
}

function median(values: number[]): number {
  const s = [...values].sort((x, y) => x - y)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Yes/no as is; counts, values and clock times split at their median. */
function toCondition(track: Track): Condition | null {
  const present: number[] = []
  track.values.forEach((v) => {
    if (!Number.isNaN(v)) present.push(v)
  })
  if (present.length < MIN_GROUP_DAYS) return null
  const threshold = track.series.kind === 'binary' ? 0 : median(present)
  const flags = new Int8Array(track.values.length).fill(-1)
  let high = 0
  track.values.forEach((v, i) => {
    if (Number.isNaN(v)) return
    flags[i] = v > threshold ? 1 : 0
    if (v > threshold) high++
  })
  if (Math.min(high, present.length - high) < MIN_GROUP_CELL_DAYS) return null
  return { track, flags, threshold }
}

function toOutcome(track: Track): Outcome | null {
  const idx: number[] = []
  const vals: number[] = []
  track.values.forEach((v, i) => {
    if (Number.isNaN(v)) return
    idx.push(i)
    vals.push(v)
  })
  if (vals.length < MIN_GROUP_DAYS) return null
  const scaled = new Float64Array(track.values.length).fill(Number.NaN)
  const transformed = track.series.kind === 'binary' ? vals : rankit(vals)
  idx.forEach((i, k) => (scaled[i] = transformed[k]))
  return { track, scaled }
}

/** Interaction contrast (Ȳ_both − Ȳ_firstOnly) − (Ȳ_secondOnly − Ȳ_neither) over cells a*2+b. */
function interaction(cells: ArrayLike<number>, ys: ArrayLike<number>): number {
  const sums = [0, 0, 0, 0]
  const counts = [0, 0, 0, 0]
  for (let i = 0; i < cells.length; i++) {
    sums[cells[i]] += ys[i]
    counts[cells[i]]++
  }
  const m = sums.map((s, c) => s / Math.max(1, counts[c]))
  return m[3] - m[2] - (m[1] - m[0])
}

function evaluate(a: Condition, b: Condition, y: Outcome): Test | null {
  const counts = [0, 0, 0, 0]
  const sums = [0, 0, 0, 0]
  const rawSums = [0, 0, 0, 0]
  let sumSq = 0
  const days: number[] = []
  for (let i = y.track.firstIndex; i <= y.track.lastIndex; i++) {
    const fa = a.flags[i]
    const fb = b.flags[i]
    const v = y.scaled[i]
    if (fa < 0 || fb < 0 || Number.isNaN(v)) continue
    const c = fa * 2 + fb
    counts[c]++
    sums[c] += v
    rawSums[c] += y.track.values[i]
    sumSq += v * v
    days.push(i)
  }
  const n = days.length
  if (n < MIN_GROUP_DAYS || Math.min(...counts) < MIN_GROUP_CELL_DAYS) return null

  const total = sums.reduce((s, x) => s + x, 0)
  const mean = total / n
  const sd = Math.sqrt(Math.max(0, sumSq / n - mean * mean))
  if (sd <= 1e-12) return null

  // Point-biserial r of "day is in these cells" against the outcome.
  const rOf = (cells: number[]) => {
    let n1 = 0
    let s1 = 0
    for (const c of cells) {
      n1 += counts[c]
      s1 += sums[c]
    }
    const n0 = n - n1
    if (n1 === 0 || n0 === 0) return 0
    return ((s1 / n1 - (total - s1) / n0) * Math.sqrt((n1 * n0) / (n * n))) / sd
  }

  let chosen = 3
  let groupR = 0
  for (let c = 0; c < 4; c++) {
    const r = rOf([c])
    if (Math.abs(r) > Math.abs(groupR)) {
      groupR = r
      chosen = c
    }
  }
  const bestSingleR = Math.max(Math.abs(rOf([2, 3])), Math.abs(rOf([1, 3])))

  const inCell = days.map((i) => (a.flags[i] * 2 + b.flags[i] === chosen ? 1 : 0))
  const nEff = effectiveN(n, indicatorAutocorrelation(days, inCell), y.track.autocorr)
  let p = pearsonPValue(groupR, nEff)
  if (y.track.series.kind === 'binary') {
    const yesIn = sums[chosen]
    const yesOut = total - yesIn
    const fisher = fisherExact(yesIn, counts[chosen] - yesIn, yesOut, n - counts[chosen] - yesOut)
    p = Math.max(p, fisher)
  }
  return {
    a,
    b,
    y,
    days,
    rawMeans: rawSums.map((s, c) => s / counts[c]),
    chosen,
    groupR,
    bestSingleR,
    // The cell is picked after looking at all four, so pay for four looks.
    p: Math.min(1, p * 4),
    q: 1,
  }
}

/** Lag-1 autocorrelation of a 0/1 indicator over consecutive grid days. */
function indicatorAutocorrelation(days: readonly number[], flags: readonly number[]): number {
  const xs: number[] = []
  const ys: number[] = []
  for (let k = 0; k + 1 < days.length; k++) {
    if (days[k + 1] !== days[k] + 1) continue
    xs.push(flags[k])
    ys.push(flags[k + 1])
  }
  return pearsonR(xs, ys) ?? 0
}

function toFinding(t: Test, confidenceOf: (q: number) => Confidence): GroupFinding {
  const ca = t.chosen >> 1
  const cb = t.chosen & 1
  const counts = [0, 0, 0, 0]
  for (const i of t.days) counts[t.a.flags[i] * 2 + t.b.flags[i]]++
  const cell = (a: number, b: number): GroupCell => ({
    days: counts[a * 2 + b],
    mean: t.rawMeans[a * 2 + b],
  })
  const condition = (c: Condition, high: number): GroupCondition => ({
    series: c.track.series,
    high: high === 1,
    threshold: c.threshold,
  })
  const score = Math.abs(t.groupR)
  return {
    kind: 'group',
    id: `${t.a.track.series.key}&${t.b.track.series.key}=>${t.y.track.series.key}`,
    conditions: [condition(t.a, ca), condition(t.b, cb)],
    effect: t.y.track.series,
    both: cell(ca, cb),
    firstOnly: cell(ca, 1 - cb),
    secondOnly: cell(1 - ca, cb),
    neither: cell(1 - ca, 1 - cb),
    groupR: t.groupR,
    bestSingleR: t.bestSingleR,
    pValue: t.p,
    qValue: t.q,
    confidence: confidenceOf(t.q),
    sampleSize: t.days.length,
    strength: score >= 0.7 ? 'strong' : score >= 0.5 ? 'moderate' : 'mild',
    score,
    sign: t.groupR > 0 ? 1 : -1,
  }
}

/**
 * Searches pairs of conditions (from two different items) for an effect they
 * predict better together than either alone. Each condition is binarized and
 * days fall into a 2x2 table. Benjamini-Hochberg runs on the standout cell's
 * association with the effect; survivors must beat the better single condition
 * by GROUP_MARGIN and pass a permutation test of the interaction contrast (the
 * part of "both" not explained by adding the two single effects). The
 * interaction itself is too weak a test to survive hundreds of comparisons
 * on a few months of days, so it confirms rather than screens.
 */
export function findGroupFindings(tracks: Track[], options: GroupOptions): GroupFinding[] {
  const conditions = tracks
    .filter((t) => t.series.role !== 'effect')
    .map(toCondition)
    .filter((c): c is Condition => c !== null)
  const outcomes = tracks
    .filter((t) => t.series.role !== 'cause')
    .map(toOutcome)
    .filter((o): o is Outcome => o !== null)

  const tests: Test[] = []
  for (const y of outcomes) {
    const ys = y.track.series
    for (let i = 0; i < conditions.length; i++) {
      const a = conditions[i]
      const as = a.track.series
      if (as.itemId === ys.itemId) continue
      for (let j = i + 1; j < conditions.length; j++) {
        const b = conditions[j]
        const bs = b.track.series
        if (bs.itemId === ys.itemId || bs.itemId === as.itemId) continue
        if (options.isRedundant(as, bs) || options.isDisallowed(as, bs, ys)) continue
        const test = evaluate(a, b, y)
        if (test) tests.push(test)
      }
    }
  }

  const qs = benjaminiHochberg(tests.map((t) => t.p))
  tests.forEach((t, k) => (t.q = qs[k]))

  const candidates = tests
    .filter(
      (t) =>
        t.q <= options.maxQ &&
        Math.abs(t.groupR) >= options.minAbsR &&
        Math.abs(t.groupR) >= t.bestSingleR + GROUP_MARGIN,
    )
    .sort((x, y) => x.q - y.q || Math.abs(y.groupR) - Math.abs(x.groupR))

  const out: GroupFinding[] = []
  for (const t of candidates) {
    if (out.length >= MAX_GROUP_FINDINGS) break
    const cells = t.days.map((i) => t.a.flags[i] * 2 + t.b.flags[i])
    const ys = t.days.map((i) => t.y.scaled[i])
    const finding = toFinding(t, options.confidenceOf)
    const p = permutationPValue(cells, ys, interaction, PERMUTATION_ROUNDS, hashSeed(finding.id))
    if (p <= CONFIRM_P) out.push(finding)
  }
  return out
}
