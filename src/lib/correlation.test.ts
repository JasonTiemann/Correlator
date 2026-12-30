import { describe, expect, it } from 'vitest'
import { addDays, todayKey } from './dates'
import {
  buildAllSeries,
  computeCorrelationMatrix,
  computeCorrelations,
  correlationPairKey,
  filterCorrelationMatrix,
  type CorrelationResult,
  type GroupFinding,
  type PairFinding,
  type TriggerFinding,
} from './correlation'
import { pearsonPValue, pearsonR, seededRandom } from './stats'
import { DEFAULT_SETTINGS, type Entry, type Item } from '../types'

const makeItem = (overrides: Partial<Item> & { id: string; name: string }): Item => ({
  type: 'value',
  unit: '',
  min: null,
  max: null,
  source: 'manual',
  healthKey: '',
  enabled: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  categories: [],
  role: 'either',
  aggregation: 'timeWeighted',
  schedule: {},
  ...overrides,
})

let entryId = 0

/** ISO instant for a local clock time, so time-of-day features see the intended minutes. */
const localIso = (date: string, minutes: number): string => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60).toISOString()
}

const makeEntry = (
  itemId: string,
  date: string,
  value: number | null,
  choices: Record<string, string> = {},
  minutes = 12 * 60,
): Entry => ({
  id: `${itemId}-${date}-${entryId++}`,
  itemId,
  date,
  timestamp: localIso(date, minutes),
  value,
  choices,
})

const pairsOf = (rs: CorrelationResult[]) => rs.filter((r): r is PairFinding => r.kind === 'pair')
const triggersOf = (rs: CorrelationResult[]) =>
  rs.filter((r): r is TriggerFinding => r.kind === 'trigger')
const groupsOf = (rs: CorrelationResult[]) => rs.filter((r): r is GroupFinding => r.kind === 'group')

const findPair = (rs: CorrelationResult[], id1: string, id2: string) =>
  pairsOf(rs).find(
    (c) =>
      (c.cause.itemId === id1 && c.effect.itemId === id2) ||
      (c.cause.itemId === id2 && c.effect.itemId === id1),
  )

/** Seeded yes/no pattern with at least `min` days on each side. */
const coinFlips = (n: number, seed: number, min = 4): boolean[] => {
  for (let s = seed; ; s++) {
    const rand = seededRandom(s)
    const flips = Array.from({ length: n }, () => rand() < 0.5)
    const yes = flips.filter(Boolean).length
    if (yes >= min && n - yes >= min) return flips
  }
}

/** AR(1) series: strongly autocorrelated, like slowly drifting real-life measures. */
const ar1 = (n: number, phi: number, rand: () => number): number[] => {
  const out: number[] = []
  let x = 0
  for (let i = 0; i < n; i++) {
    x = phi * x + (rand() - 0.5) * 2
    out.push(50 + x * 5)
  }
  return out
}

describe('computeCorrelations: day-level pairs', () => {
  it('detects strong same-day positive and negative correlations', () => {
    const mood = makeItem({ id: 'mood', name: 'Mood' })
    const exercise = makeItem({ id: 'ex', name: 'Exercise', type: 'boolean' })
    const stress = makeItem({ id: 'stress', name: 'Stress' })

    const rand = seededRandom(11)
    const flips = coinFlips(24, 1)
    const entries: Entry[] = []
    flips.forEach((didEx, i) => {
      const date = addDays('2026-01-01', i)
      entries.push(makeEntry('ex', date, didEx ? 1 : 0))
      const mood = (didEx ? 8 : 4) + rand() * 0.5
      entries.push(makeEntry('mood', date, mood))
      entries.push(makeEntry('stress', date, 11 - mood + rand() * 0.2))
    })

    const results = computeCorrelations([mood, exercise, stress], entries, DEFAULT_SETTINGS)

    const moodEx = findPair(results, 'mood', 'ex')
    expect(moodEx).toBeDefined()
    // Point-biserial on ranks can't reach 1: the yes/no side is all ties.
    expect(moodEx?.r).toBeGreaterThan(0.7)
    expect(moodEx?.qValue).toBeLessThan(0.01)
    expect(moodEx?.confidence).toBe('very likely')
    expect(moodEx?.isCausal).toBe(false)
    expect(moodEx?.lagDays).toBe(0)
    expect(moodEx?.method).toBe('rankit')
    expect(moodEx?.weekdayPattern).toBe(false)
    // Yes/no vs a number is explained as "with vs without", not as a bare coefficient.
    expect(moodEx?.contrast?.withMean).toBeGreaterThan(8)
    expect(moodEx?.contrast?.withoutMean).toBeLessThan(4.6)

    const moodStress = findPair(results, 'mood', 'stress')
    expect(moodStress?.r).toBeLessThan(-0.8)
    expect(moodStress?.sign).toBe(-1)
  })

  it('uses phi for two yes/no items', () => {
    const a = makeItem({ id: 'a', name: 'Alcohol', type: 'boolean' })
    const b = makeItem({ id: 'b', name: 'Bad sleep', type: 'boolean' })
    const flips = coinFlips(30, 7, 8)
    const entries: Entry[] = []
    flips.forEach((yes, i) => {
      const date = addDays('2026-01-01', i)
      entries.push(makeEntry('a', date, yes ? 1 : 0))
      // One disagreement keeps it realistic.
      entries.push(makeEntry('b', date, (i === 3 ? !yes : yes) ? 1 : 0))
    })
    const link = findPair(computeCorrelations([a, b], entries, DEFAULT_SETTINGS), 'a', 'b')
    expect(link?.method).toBe('phi')
    expect(link?.r).toBeGreaterThan(0.8)
  })

  it('establishes cause and effect when one item precedes the other by a day', () => {
    const caffeine = makeItem({ id: 'caf', name: 'Late Caffeine', type: 'timestamp' })
    const sleep = makeItem({ id: 'sleep', name: 'Sleep Quality', source: 'health' })

    // Irregular sequence so same-day and reverse-lag correlations stay weak while lag +1 is exact.
    const pattern = [0, 2, 0, 0, 3, 1, 0, 2, 2, 0, 1, 3, 0, 0, 2, 1, 0, 3, 1, 0]
    const entries: Entry[] = []
    for (let i = 0; i < pattern.length; i++) {
      const date = addDays('2026-02-01', i)
      for (let k = 0; k < pattern[i]; k++) entries.push(makeEntry('caf', date, null))
      const prev = i > 0 ? pattern[i - 1] : 1
      entries.push(makeEntry('sleep', date, 9 - prev * 2))
    }

    const results = computeCorrelations([caffeine, sleep], entries, DEFAULT_SETTINGS)
    expect(results).toHaveLength(1)
    const link = pairsOf(results)[0]
    expect(link.isCausal).toBe(true)
    expect(link.cause.itemId).toBe('caf')
    expect(link.effect.itemId).toBe('sleep')
    expect(link.lagDays).toBe(1)
    expect(link.r).toBeLessThan(-0.9)
  })

  it('filters out correlations below viable thresholds (small N)', () => {
    const a = makeItem({ id: 'a', name: 'Item A' })
    const b = makeItem({ id: 'b', name: 'Item B' })
    const entries: Entry[] = []
    for (let i = 0; i < 5; i++) {
      const date = addDays('2026-03-01', i)
      entries.push(makeEntry('a', date, i))
      entries.push(makeEntry('b', date, i * 2))
    }
    expect(computeCorrelations([a, b], entries, DEFAULT_SETTINGS)).toEqual([])
  })

  it('correlates sub-category breakdowns against other items but not their own parent', () => {
    const meal = makeItem({
      id: 'meal',
      name: 'Meal',
      type: 'timestamp',
      categories: [{ name: 'Size', options: ['Light', 'Heavy'] }],
    })
    const energy = makeItem({ id: 'energy', name: 'Energy' })

    const entries: Entry[] = []
    coinFlips(20, 3).forEach((heavy, i) => {
      const date = addDays('2026-04-01', i)
      entries.push(makeEntry('meal', date, null, { Size: heavy ? 'Heavy' : 'Light' }))
      // Energy is low after Heavy meals, high after Light meals; total Meal count is always 1.
      entries.push(makeEntry('energy', date, heavy ? 3 : 8))
    })

    const results = pairsOf(computeCorrelations([meal, energy], entries, DEFAULT_SETTINGS))
    expect(results.every((c) => c.cause.itemId !== c.effect.itemId)).toBe(true)
    const mentions = (text: string) =>
      results.some((c) => c.cause.label.includes(text) || c.effect.label.includes(text))
    expect(mentions('Heavy')).toBe(true)
    expect(mentions('Light')).toBe(true)
  })

  it('ignores disabled items', () => {
    const a = makeItem({ id: 'a', name: 'A', enabled: true })
    const b = makeItem({ id: 'b', name: 'B', enabled: false })
    const entries: Entry[] = []
    for (let i = 0; i < 10; i++) {
      const date = addDays('2026-05-01', i)
      entries.push(makeEntry('a', date, i))
      entries.push(makeEntry('b', date, i * 3))
    }
    expect(computeCorrelations([a, b], entries, DEFAULT_SETTINGS)).toEqual([])
  })

  it('excludes obvious redundant pairs like steps/distance and floors/elevation', () => {
    const steps = makeItem({ id: 'h-steps', name: 'Steps', source: 'health', healthKey: 'steps' })
    const distance = makeItem({
      id: 'h-dist',
      name: 'Distance',
      source: 'health',
      healthKey: 'distance',
    })
    const floors = makeItem({
      id: 'h-floors',
      name: 'Floors climbed',
      source: 'health',
      healthKey: 'floors',
    })
    const elevation = makeItem({
      id: 'h-alt',
      name: 'Elevation gain',
      source: 'health',
      healthKey: 'altitude',
    })
    const manualFloors = makeItem({ id: 'm-floors', name: 'Floors' })
    const manualElev = makeItem({ id: 'm-elev', name: 'Elevation' })

    const rand = seededRandom(5)
    const entries: Entry[] = []
    for (let i = 0; i < 24; i++) {
      const date = addDays('2026-06-01', i)
      const s = rand()
      const f = Math.floor(rand() * 8)
      entries.push(makeEntry('h-steps', date, 5000 + s * 8000))
      entries.push(makeEntry('h-dist', date, 3.5 + s * 5.6))
      entries.push(makeEntry('h-floors', date, f))
      entries.push(makeEntry('h-alt', date, f * 3))
      entries.push(makeEntry('m-floors', date, f * 2))
      entries.push(makeEntry('m-elev', date, f * 6))
    }

    const results = computeCorrelations(
      [steps, distance, floors, elevation, manualFloors, manualElev],
      entries,
      DEFAULT_SETTINGS,
    )
    expect(findPair(results, 'h-steps', 'h-dist')).toBeUndefined()
    expect(findPair(results, 'h-floors', 'h-alt')).toBeUndefined()
    expect(findPair(results, 'm-floors', 'm-elev')).toBeUndefined()
  })

  it('excludes user-disallowed correlation pairs regardless of order', () => {
    const a = makeItem({ id: 'a', name: 'Coffee' })
    const b = makeItem({ id: 'b', name: 'Focus' })
    const rand = seededRandom(9)
    const entries: Entry[] = []
    for (let i = 0; i < 12; i++) {
      const date = addDays('2026-07-01', i)
      const v = rand() * 10
      entries.push(makeEntry('a', date, v))
      entries.push(makeEntry('b', date, v * 2 + rand() * 0.5))
    }

    expect(computeCorrelations([a, b], entries, DEFAULT_SETTINGS)).toHaveLength(1)

    const withDisallowed = {
      ...DEFAULT_SETTINGS,
      disallowedCorrelations: [
        { pairKey: correlationPairKey('b', 'a'), labelA: 'Focus', labelB: 'Coffee' },
      ],
    }
    expect(computeCorrelations([a, b], entries, withDisallowed)).toEqual([])
  })

  it('does not correlate two causes or two effects, and respects role direction', () => {
    const c1 = makeItem({ id: 'c1', name: 'Cause 1', role: 'cause' })
    const c2 = makeItem({ id: 'c2', name: 'Cause 2', role: 'cause' })
    const e1 = makeItem({ id: 'e1', name: 'Effect 1', role: 'effect' })
    const e2 = makeItem({ id: 'e2', name: 'Effect 2', role: 'effect' })
    const either = makeItem({ id: 'x1', name: 'Either 1', role: 'either' })

    const pattern = [0, 3, 1, 0, 2, 3, 0, 1, 2, 0, 3, 2, 0, 1, 3, 0]
    const entries: Entry[] = []
    for (let i = 0; i < pattern.length; i++) {
      const date = addDays('2026-08-01', i)
      const val = pattern[i]
      entries.push(makeEntry('c1', date, val))
      entries.push(makeEntry('c2', date, val * 2))
      entries.push(makeEntry('e1', date, val * 3))
      entries.push(makeEntry('e2', date, val * 4))
      entries.push(makeEntry('x1', date, val * 5))
    }

    const results = computeCorrelations([c1, c2, e1, e2, either], entries, DEFAULT_SETTINGS)
    expect(findPair(results, 'c1', 'c2')).toBeUndefined()
    expect(findPair(results, 'e1', 'e2')).toBeUndefined()
    expect(findPair(results, 'c1', 'e1')).toBeDefined()
    expect(findPair(results, 'c1', 'x1')).toBeDefined()
    expect(findPair(results, 'e1', 'x1')).toBeDefined()

    const c1e1 = findPair(results, 'c1', 'e1')
    expect(c1e1?.cause.itemId).toBe('c1')
    expect(c1e1?.effect.itemId).toBe('e1')
  })

  it('does not report drifting, autocorrelated series that merely look correlated', () => {
    let naive = 0
    let reported = 0
    for (let seed = 1; seed <= 20; seed++) {
      const rand = seededRandom(seed * 101)
      const xs = ar1(60, 0.95, rand)
      const ys = ar1(60, 0.95, rand)
      const r = pearsonR(xs, ys)
      if (r !== null && pearsonPValue(r, xs.length) < 0.05) naive++

      const entries: Entry[] = []
      xs.forEach((x, i) => {
        const date = addDays('2026-01-01', i)
        entries.push(makeEntry('x', date, x))
        entries.push(makeEntry('y', date, ys[i]))
      })
      const items = [makeItem({ id: 'x', name: 'X' }), makeItem({ id: 'y', name: 'Y' })]
      if (computeCorrelations(items, entries, DEFAULT_SETTINGS).length > 0) reported++
    }
    // A plain Pearson test flags many of these unrelated pairs; the effective-n test should not.
    expect(naive).toBeGreaterThanOrEqual(6)
    expect(reported).toBeLessThanOrEqual(2)
  })

  it('flags links that only reflect a weekly routine', () => {
    const work = makeItem({
      id: 'work',
      name: 'Work day',
      type: 'boolean',
      createdAt: localIso('2026-01-05', 0),
      schedule: { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1 },
    })
    const stress = makeItem({ id: 'stress', name: 'Stress' })
    const rand = seededRandom(21)
    const entries: Entry[] = []
    for (let i = 0; i < 35; i++) {
      const date = addDays('2026-01-05', i)
      const weekday = new Date(localIso(date, 720)).getDay()
      const workday = weekday >= 1 && weekday <= 5
      entries.push(makeEntry('stress', date, (workday ? 6 : 3) + rand() * 2))
    }
    const link = findPair(computeCorrelations([work, stress], entries, DEFAULT_SETTINGS), 'work', 'stress')
    expect(link).toBeDefined()
    expect(link?.weekdayPattern).toBe(true)
  })
})

describe('computeCorrelations: time of day', () => {
  it('finds that a later coffee is followed by worse sleep the next night', () => {
    const coffee = makeItem({ id: 'coffee', name: 'Coffee', type: 'timestamp' })
    const sleep = makeItem({ id: 'sleep', name: 'Sleep score', source: 'health' })
    const rand = seededRandom(33)
    const entries: Entry[] = []
    let previous = 10 * 60
    for (let i = 0; i < 35; i++) {
      const date = addDays('2026-03-01', i)
      const minutes = 7 * 60 + Math.floor(rand() * 12 * 60)
      entries.push(makeEntry('coffee', date, null, {}, minutes))
      entries.push(makeEntry('sleep', date, 90 - (previous - 7 * 60) / 30 + rand() * 4))
      previous = minutes
    }

    const results = computeCorrelations([coffee, sleep], entries, DEFAULT_SETTINGS)
    const link = pairsOf(results).find((f) => f.cause.key === 'coffee@time')
    expect(link).toBeDefined()
    expect(link?.effect.itemId).toBe('sleep')
    expect(link?.lagDays).toBe(1)
    expect(link?.isCausal).toBe(true)
    expect(link?.r).toBeLessThan(-0.7)
    expect(link?.cause.kind).toBe('timeOfDay')
  })
})

describe('computeCorrelations: within-hours triggers', () => {
  it('finds events that follow another within a few hours', () => {
    const coffee = makeItem({ id: 'coffee', name: 'Coffee', type: 'timestamp' })
    const headache = makeItem({ id: 'headache', name: 'Headache', type: 'timestamp' })
    const rand = seededRandom(44)
    const entries: Entry[] = []
    for (let i = 0; i < 40; i++) {
      const date = addDays('2026-04-01', i)
      const cups = rand() < 0.5 ? 1 : 2
      for (let k = 0; k < cups; k++) {
        const t = 7 * 60 + Math.floor(rand() * 9 * 60)
        entries.push(makeEntry('coffee', date, null, {}, t))
        if (rand() < 0.6) {
          entries.push(makeEntry('headache', date, null, {}, t + 30 + Math.floor(rand() * 120)))
        }
      }
      if (rand() < 0.15) {
        entries.push(makeEntry('headache', date, null, {}, Math.floor(rand() * 23 * 60)))
      }
    }

    const triggers = triggersOf(computeCorrelations([coffee, headache], entries, DEFAULT_SETTINGS))
    expect(triggers).toHaveLength(1)
    const t = triggers[0]
    expect(t.cause.itemId).toBe('coffee')
    expect(t.effect.itemId).toBe('headache')
    expect(t.lift).toBeGreaterThan(1.5)
    expect(t.precursorRate).toBeGreaterThan(0.7)
    expect(t.qValue).toBeLessThan(0.05)
  })

  it('does not call a fixed daily routine a trigger', () => {
    const start = addDays(todayKey(), -39)
    const created = `${start}T00:00:00.000Z`
    const coffee = makeItem({ id: 'coffee', name: 'Coffee', type: 'timestamp', createdAt: created })
    const headache = makeItem({
      id: 'headache',
      name: 'Headache',
      type: 'timestamp',
      createdAt: created,
    })
    const rand = seededRandom(55)
    const entries: Entry[] = []
    for (let i = 0; i < 40; i++) {
      const date = addDays(start, i)
      // Both happen at the same clock time whenever they happen, but independently of each other.
      if (rand() < 0.6) entries.push(makeEntry('coffee', date, null, {}, 8 * 60))
      if (rand() < 0.6) entries.push(makeEntry('headache', date, null, {}, 10 * 60))
    }
    const triggers = triggersOf(computeCorrelations([coffee, headache], entries, DEFAULT_SETTINGS))
    expect(triggers).toEqual([])
  })
})

describe('computeCorrelations: groups', () => {
  it('finds two conditions that predict an outcome together but not alone', () => {
    const short = makeItem({ id: 'short', name: 'Short sleep', type: 'boolean' })
    const coffee = makeItem({ id: 'coffee', name: '3+ coffees', type: 'boolean' })
    const headache = makeItem({ id: 'headache', name: 'Headache', type: 'boolean' })

    // 60 days: 6 with both (5 headaches), 12 short only (2), 12 coffee only (2), 30 neither (2).
    const cells: [boolean, boolean, boolean][] = []
    const add = (n: number, a: boolean, b: boolean, hits: number) => {
      for (let k = 0; k < n; k++) cells.push([a, b, k < hits])
    }
    add(6, true, true, 5)
    add(12, true, false, 2)
    add(12, false, true, 2)
    add(30, false, false, 2)
    const rand = seededRandom(66)
    for (let i = cells.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[cells[i], cells[j]] = [cells[j], cells[i]]
    }

    const entries: Entry[] = []
    cells.forEach(([a, b, h], i) => {
      const date = addDays('2026-06-01', i)
      entries.push(makeEntry('short', date, a ? 1 : 0))
      entries.push(makeEntry('coffee', date, b ? 1 : 0))
      entries.push(makeEntry('headache', date, h ? 1 : 0))
    })

    const results = computeCorrelations([short, coffee, headache], entries, DEFAULT_SETTINGS)
    const group = groupsOf(results).find((g) => g.effect.itemId === 'headache')
    expect(group).toBeDefined()
    expect(group?.conditions.map((c) => c.series.itemId).sort()).toEqual(['coffee', 'short'])
    expect(group?.conditions.every((c) => c.high)).toBe(true)
    expect(group?.both.days).toBe(6)
    expect(group?.both.mean).toBeCloseTo(5 / 6, 5)
    expect(Math.abs(group?.groupR ?? 0)).toBeGreaterThan(Math.abs(group?.bestSingleR ?? 0) + 0.1)

    const disallowed = {
      ...DEFAULT_SETTINGS,
      disallowedCorrelations: [
        {
          pairKey: correlationPairKey('coffee + short', 'headache'),
          labelA: 'Short sleep + 3+ coffees',
          labelB: 'Headache',
        },
      ],
    }
    const after = computeCorrelations([short, coffee, headache], entries, disallowed)
    expect(groupsOf(after).some((g) => g.effect.itemId === 'headache')).toBe(false)
  })

  it('still finds a planted group among many unrelated items', () => {
    // ~250 group hypotheses here, so it takes about three months of days with both conditions.
    const rand = seededRandom(7)
    const created = '2026-10-01T12:00:00.000Z'
    const items = [
      makeItem({ id: 'late', name: 'Late night', type: 'boolean', createdAt: created }),
      makeItem({ id: 'stress', name: 'Stressful day', type: 'boolean', createdAt: created }),
      makeItem({ id: 'irritable', name: 'Irritable', type: 'boolean', createdAt: created }),
    ]
    for (let k = 0; k < 6; k++) {
      items.push(
        makeItem({
          id: `noise${k}`,
          name: `Noise ${k}`,
          type: k % 2 ? 'boolean' : 'value',
          createdAt: created,
        }),
      )
    }
    const entries: Entry[] = []
    for (let i = 0; i < 90; i++) {
      const date = addDays('2026-10-01', i)
      const late = rand() < 0.35
      const stress = rand() < 0.35
      entries.push(makeEntry('late', date, late ? 1 : 0))
      entries.push(makeEntry('stress', date, stress ? 1 : 0))
      const irritable = late && stress ? rand() < 0.85 : rand() < 0.1
      entries.push(makeEntry('irritable', date, irritable ? 1 : 0))
      for (let k = 0; k < 6; k++) {
        entries.push(makeEntry(`noise${k}`, date, k % 2 ? (rand() < 0.5 ? 1 : 0) : rand() * 10))
      }
    }

    const groups = groupsOf(computeCorrelations(items, entries, DEFAULT_SETTINGS))
    const planted = groups.find((g) => g.effect.itemId === 'irritable')
    expect(planted?.conditions.map((c) => c.series.itemId).sort()).toEqual(['late', 'stress'])
    expect(groups.every((g) => g.conditions.every((c) => !c.series.itemId.startsWith('noise')))).toBe(
      true,
    )
  })
})

describe('buildAllSeries: yes/no items', () => {
  it('counts unmarked days as false from creation until today, and not before', () => {
    const created = '2026-03-05T12:00:00.000Z'
    const item = makeItem({ id: 'b', name: 'Walked', type: 'boolean', createdAt: created })
    const series = buildAllSeries([item], [makeEntry('b', '2026-03-08', 1)], DEFAULT_SETTINGS)
    const s = series.find((x) => x.key === 'b')!
    expect(s.values.has('2026-03-04')).toBe(false)
    expect(s.values.get('2026-03-05')).toBe(0)
    expect(s.values.get('2026-03-08')).toBe(1)
    expect(s.values.get('2026-03-09')).toBe(0)
    expect(s.lastDate).toBe(todayKey())
  })

  it('still includes a yes/no item that has never been marked', () => {
    const item = makeItem({ id: 'b', name: 'Walked', type: 'boolean' })
    expect(buildAllSeries([item], [], DEFAULT_SETTINGS)).toHaveLength(1)
  })

  it('counts unmarked timestamp days as 0 from creation until today', () => {
    const created = '2026-03-05T12:00:00.000Z'
    const item = makeItem({ id: 't', name: 'Coffee', type: 'timestamp', createdAt: created })
    const series = buildAllSeries([item], [makeEntry('t', '2026-03-08', null)], DEFAULT_SETTINGS)
    const s = series.find((x) => x.key === 't')!
    expect(s.values.has('2026-03-04')).toBe(false)
    expect(s.values.get('2026-03-05')).toBe(0)
    expect(s.values.get('2026-03-08')).toBe(1)
    expect(s.values.get('2026-03-09')).toBe(0)
    expect(s.lastDate).toBe(todayKey())
  })

  it('derives presence (@any), time between (@gap), and duration (@span) for multi-event timestamp items', () => {
    const start = addDays(todayKey(), -13)
    const item = makeItem({
      id: 'meal',
      name: 'Meal',
      type: 'timestamp',
      createdAt: `${start}T00:00:00.000Z`,
    })
    const entries: Entry[] = []
    for (let i = 0; i < 8; i++) {
      const date = addDays(start, i)
      // 3 events: 08:00, 12:00, 18:00 -> span 600 min, avg gap 300 min
      entries.push(makeEntry('meal', date, null, {}, 8 * 60))
      entries.push(makeEntry('meal', date, null, {}, 12 * 60))
      entries.push(makeEntry('meal', date, null, {}, 18 * 60))
    }
    const series = buildAllSeries([item], entries, DEFAULT_SETTINGS)
    const any = series.find((x) => x.key === 'meal@any')
    const gap = series.find((x) => x.key === 'meal@gap')
    const span = series.find((x) => x.key === 'meal@span')

    expect(any?.kind).toBe('binary')
    expect(any?.values.get(start)).toBe(1)
    expect(any?.values.get(addDays(start, 9))).toBe(0)
    expect(gap?.values.get(start)).toBe(300)
    expect(gap?.unit).toBe('min')
    expect(span?.values.get(start)).toBe(600)
    expect(span?.unit).toBe('min')
  })

  it('computes 3-day, 5-day, and 7-day rolling event counts for timestamp items', () => {
    const start = addDays(todayKey(), -19)
    const item = makeItem({
      id: 'tea',
      name: 'Tea',
      type: 'timestamp',
      createdAt: `${start}T00:00:00.000Z`,
    })
    const entries: Entry[] = []
    for (let i = 0; i < 10; i++) {
      const date = addDays(start, i)
      // 2 events on day i for the first 10 days -> 3d sum = 6, 5d sum = 10, 7d sum = 14
      entries.push(makeEntry('tea', date, null, {}, 9 * 60))
      entries.push(makeEntry('tea', date, null, {}, 15 * 60))
    }
    const series = buildAllSeries([item], entries, DEFAULT_SETTINGS)
    const sum3 = series.find((x) => x.key === 'tea@sum3d')
    const sum5 = series.find((x) => x.key === 'tea@sum5d')
    const sum7 = series.find((x) => x.key === 'tea@sum7d')

    expect(sum3?.values.get(addDays(start, 6))).toBe(6)
    expect(sum5?.values.get(addDays(start, 6))).toBe(10)
    expect(sum7?.values.get(addDays(start, 6))).toBe(14)
    expect(sum3?.label).toBe('Tea (3-day total)')
    expect(sum7?.label).toBe('Tea (7-day total)')
  })

  it('ignores entries dated after today', () => {
    const tomorrow = addDays(todayKey(), 1)
    const item = makeItem({ id: 'v', name: 'Energy' })
    const entries = [makeEntry('v', todayKey(), 5), makeEntry('v', tomorrow, 9)]
    const s = buildAllSeries([item], entries, DEFAULT_SETTINGS).find((x) => x.key === 'v')!
    expect(s.lastDate).toBe(todayKey())
    expect(s.values.has(tomorrow)).toBe(false)
  })
})

describe('computeCorrelationMatrix', () => {
  const build = () => {
    const mood = makeItem({ id: 'mood', name: 'Mood' })
    const exercise = makeItem({ id: 'ex', name: 'Exercise', type: 'boolean' })
    const noise = makeItem({ id: 'noise', name: 'Noise' })
    const rand = seededRandom(11)
    const entries: Entry[] = []
    coinFlips(24, 1).forEach((didEx, i) => {
      const date = addDays('2026-01-01', i)
      entries.push(makeEntry('ex', date, didEx ? 1 : 0))
      entries.push(makeEntry('mood', date, (didEx ? 8 : 4) + rand() * 0.5))
      entries.push(makeEntry('noise', date, rand() * 10))
    })
    return { items: [mood, exercise, noise], entries }
  }

  it('is a lower triangle with each pair once, most reliably linked items first', () => {
    const { items, entries } = build()
    const m = computeCorrelationMatrix(items, entries, DEFAULT_SETTINGS)!
    expect(m.series).toHaveLength(3)
    expect(m.cells.map((row) => row.length)).toEqual([0, 1, 2])

    const cellOf = (a: string, b: string) => {
      const ia = m.series.findIndex((s) => s.itemId === a)
      const ib = m.series.findIndex((s) => s.itemId === b)
      return ia > ib ? m.cells[ia][ib] : m.cells[ib][ia]
    }
    expect(cellOf('mood', 'ex')?.reliable).toBe(true)
    expect(cellOf('mood', 'ex')?.r).toBeGreaterThan(0.7)
    expect(cellOf('mood', 'noise')?.reliable).toBe(false)
    expect(['mood', 'ex']).toContain(m.series[0].itemId)
    expect(m.series[2].itemId).toBe('noise')
  })

  it('leaves out disallowed pairs and returns null without comparable data', () => {
    const { items, entries } = build()
    const settings = {
      ...DEFAULT_SETTINGS,
      disallowedCorrelations: [
        { pairKey: correlationPairKey('mood', 'ex'), labelA: 'Mood', labelB: 'Exercise' },
      ],
    }
    const m = computeCorrelationMatrix(items, entries, settings)!
    expect(m.cells.flat().filter((c) => c?.reliable)).toHaveLength(0)
    expect(computeCorrelationMatrix([], [], DEFAULT_SETTINGS)).toBeNull()
  })

  it('filters to selected items while preserving original statistics and returning null under 2', () => {
    const { items, entries } = build()
    const m = computeCorrelationMatrix(items, entries, DEFAULT_SETTINGS)!
    const idxMood = m.series.findIndex((s) => s.itemId === 'mood')
    const idxNoise = m.series.findIndex((s) => s.itemId === 'noise')
    const origCell = idxMood > idxNoise ? m.cells[idxMood][idxNoise] : m.cells[idxNoise][idxMood]

    const sliced = filterCorrelationMatrix(m, new Set(['mood', 'noise', 'unknown-id']))!
    expect(sliced.series.map((s) => s.itemId)).toEqual(
      idxMood < idxNoise ? ['mood', 'noise'] : ['noise', 'mood'],
    )
    expect(sliced.cells.map((row) => row.length)).toEqual([0, 1])
    expect(sliced.cells[1][0]).toEqual(origCell)

    expect(filterCorrelationMatrix(m, new Set(['mood']))).toBeNull()
    expect(filterCorrelationMatrix(m, new Set())).toBeNull()
  })
})

describe('computeCorrelations: de-duplication', () => {
  it('keeps one clock-time variant per item pair and lets triggers explain same-day times', () => {
    const start = '2026-10-01'
    const created = `${start}T00:00:00.000Z`
    const coffee = makeItem({ id: 'coffee', name: 'Coffee', type: 'timestamp', createdAt: created })
    const headache = makeItem({
      id: 'headache',
      name: 'Headache',
      type: 'timestamp',
      createdAt: created,
    })
    const sleep = makeItem({ id: 'sleep', name: 'Sleep score', source: 'health', createdAt: created })
    const rand = seededRandom(7)
    const entries: Entry[] = []
    let lastCoffee = 600
    for (let i = 0; i < 60; i++) {
      const date = addDays('2026-10-01', i)
      let latest = 0
      for (let k = 0; k < (rand() < 0.5 ? 1 : 2); k++) {
        const t = 7 * 60 + Math.floor(rand() * 9 * 60)
        latest = Math.max(latest, t)
        entries.push(makeEntry('coffee', date, null, {}, t))
        if (rand() < 0.6) {
          entries.push(makeEntry('headache', date, null, {}, t + 30 + Math.floor(rand() * 120)))
        }
      }
      entries.push(makeEntry('sleep', date, 90 - (lastCoffee - 420) / 25 + rand() * 5))
      lastCoffee = latest
    }

    const results = computeCorrelations([coffee, headache, sleep], entries, DEFAULT_SETTINGS)
    expect(triggersOf(results)).toHaveLength(1)
    const timePairs = pairsOf(results).filter(
      (f) => f.cause.kind === 'timeOfDay' || f.effect.kind === 'timeOfDay',
    )
    const keys = timePairs.map((f) => [f.cause.itemId, f.effect.itemId].sort().join('|'))
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).not.toContain('coffee|headache')
    expect(keys).toContain('coffee|sleep')
  })
})
