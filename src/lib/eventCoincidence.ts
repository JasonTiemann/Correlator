import { seededRandom } from './stats'

/** Event clock times per day: day index -> minutes since local midnight. */
export type DayTimes = Map<number, readonly number[]>

export interface CoincidenceStats {
  /** Effect events with at least one cause event in the window before them. */
  coincidences: number
  /** Cause events with at least one effect event in the window after them. */
  triggered: number
  causeEvents: number
  effectEvents: number
  /** Mean coincidences over day-shuffled surrogates. */
  expected: number
  /** coincidences / expected. */
  lift: number
  /** One-sided surrogate p-value for "more coincidences than unrelated days give". */
  pValue: number
}

const BASE_ROUNDS = 999
const MAX_ROUNDS = 9_999

/** Effect times with a cause time in [t − window, t] (Donges et al.'s precursor coincidences). */
function precursorCount(cause: readonly number[], effect: readonly number[], window: number): number {
  let count = 0
  for (const t of effect) {
    if (cause.some((c) => t - c >= 0 && t - c <= window)) count++
  }
  return count
}

function triggerCount(cause: readonly number[], effect: readonly number[], window: number): number {
  let count = 0
  for (const c of cause) {
    if (effect.some((t) => t - c >= 0 && t - c <= window)) count++
  }
  return count
}

/**
 * Event coincidence analysis between two timestamp series on the given days.
 *
 * Coincidences are counted within the same calendar day. The null model re-pairs
 * every effect day with a random other day's cause times (day-shuffled
 * surrogates) rather than assuming Poisson-random events, so fixed daily
 * routines such as "coffee at 8, headache at 10 every day" do not count as a
 * trigger; only day-to-day co-variation does.
 */
export function eventCoincidence(
  cause: DayTimes,
  effect: DayTimes,
  days: readonly number[],
  windowMinutes: number,
  seed: number,
): CoincidenceStats | null {
  const dayCount = days.length
  if (dayCount < 2) return null

  const causeRows: (readonly number[])[] = []
  const rowOfPosition = new Int32Array(dayCount).fill(-1)
  const effectDays: { position: number; times: readonly number[] }[] = []
  let causeEvents = 0
  let effectEvents = 0
  days.forEach((day, position) => {
    const c = cause.get(day)
    if (c && c.length > 0) {
      rowOfPosition[position] = causeRows.length
      causeRows.push(c)
      causeEvents += c.length
    }
    const e = effect.get(day)
    if (e && e.length > 0) {
      effectDays.push({ position, times: e })
      effectEvents += e.length
    }
  })
  if (causeRows.length === 0 || effectDays.length === 0) return null

  // counts[row * effectDays + j]: coincidences if cause day `row` were placed on effect day j.
  const counts = new Int32Array(causeRows.length * effectDays.length)
  for (let row = 0; row < causeRows.length; row++) {
    for (let j = 0; j < effectDays.length; j++) {
      counts[row * effectDays.length + j] = precursorCount(
        causeRows[row],
        effectDays[j].times,
        windowMinutes,
      )
    }
  }

  let coincidences = 0
  let triggered = 0
  for (let j = 0; j < effectDays.length; j++) {
    const row = rowOfPosition[effectDays[j].position]
    if (row < 0) continue
    coincidences += counts[row * effectDays.length + j]
    triggered += triggerCount(causeRows[row], effectDays[j].times, windowMinutes)
  }

  const rand = seededRandom(seed)
  const pool = Int32Array.from({ length: dayCount }, (_, i) => i)
  let rounds = 0
  let atLeast = 0
  let total = 0
  while (rounds < MAX_ROUNDS) {
    // Partial Fisher-Yates: a random distinct cause day for every effect day.
    let k = 0
    for (let j = 0; j < effectDays.length; j++) {
      const pick = j + Math.floor(rand() * (dayCount - j))
      const tmp = pool[j]
      pool[j] = pool[pick]
      pool[pick] = tmp
      const row = rowOfPosition[pool[j]]
      if (row >= 0) k += counts[row * effectDays.length + j]
    }
    rounds++
    total += k
    if (k >= coincidences) atLeast++
    // Only strong candidates need the extra rounds for a finer p-value.
    if (rounds === BASE_ROUNDS && (atLeast + 1) / (rounds + 1) > 0.01) break
  }

  const expected = total / rounds
  return {
    coincidences,
    triggered,
    causeEvents,
    effectEvents,
    expected,
    lift: coincidences / Math.max(expected, 0.5),
    pValue: (atLeast + 1) / (rounds + 1),
  }
}
