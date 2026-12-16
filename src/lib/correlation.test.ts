import { describe, expect, it } from 'vitest'
import { addDays } from './dates'
import { computeCorrelations, correlationPairKey, pearsonPValue, pearsonR } from './correlation'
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

const makeEntry = (
  itemId: string,
  date: string,
  value: number | null,
  choices: Record<string, string> = {},
): Entry => ({
  id: `${itemId}-${date}-${Math.random()}`,
  itemId,
  date,
  timestamp: `${date}T12:00:00.000Z`,
  value,
  choices,
})

describe('pearsonR and pearsonPValue', () => {
  it('computes exact +1 and -1 correlations', () => {
    expect(pearsonR([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBeCloseTo(1, 10)
    expect(pearsonR([1, 2, 3, 4, 5], [10, 8, 6, 4, 2])).toBeCloseTo(-1, 10)
  })

  it('returns null for constant series or fewer than 3 points', () => {
    expect(pearsonR([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull()
    expect(pearsonR([1, 2], [3, 4])).toBeNull()
  })

  it('computes accurate two-tailed p-values', () => {
    expect(pearsonPValue(0, 20)).toBe(1)
    expect(pearsonPValue(1, 20)).toBe(0)
    // For n=12 (df=10), r=0.576 corresponds to ~0.05 two-tailed p-value
    expect(pearsonPValue(0.576, 12)).toBeCloseTo(0.05, 2)
    expect(pearsonPValue(0.8, 20)).toBeLessThan(0.0001)
  })
})

describe('computeCorrelations', () => {
  it('detects strong same-day positive and negative correlations', () => {
    const mood = makeItem({ id: 'mood', name: 'Mood' })
    const exercise = makeItem({ id: 'ex', name: 'Exercise', type: 'boolean' })
    const stress = makeItem({ id: 'stress', name: 'Stress' })

    const entries: Entry[] = []
    for (let i = 0; i < 14; i++) {
      const date = addDays('2026-01-01', i)
      const didEx = i % 2 === 0
      if (didEx) entries.push(makeEntry('ex', date, 1))
      entries.push(makeEntry('mood', date, didEx ? 8 + (i % 3) * 0.2 : 4 + (i % 3) * 0.2))
      entries.push(makeEntry('stress', date, didEx ? 2 : 7))
    }

    const results = computeCorrelations([mood, exercise, stress], entries, DEFAULT_SETTINGS)
    expect(results.length).toBeGreaterThanOrEqual(3)

    const moodEx = results.find(
      (c) =>
        (c.cause.itemId === 'mood' && c.effect.itemId === 'ex') ||
        (c.cause.itemId === 'ex' && c.effect.itemId === 'mood'),
    )
    expect(moodEx).toBeDefined()
    expect(moodEx?.r).toBeGreaterThan(0.9)
    expect(moodEx?.pValue).toBeLessThan(0.001)
    expect(moodEx?.isCausal).toBe(false)
    expect(moodEx?.lagDays).toBe(0)

    const moodStress = results.find(
      (c) =>
        (c.cause.itemId === 'mood' && c.effect.itemId === 'stress') ||
        (c.cause.itemId === 'stress' && c.effect.itemId === 'mood'),
    )
    expect(moodStress).toBeDefined()
    expect(moodStress?.r).toBeLessThan(-0.9)
  })

  it('establishes cause and effect when one item precedes the other by 1-2 days', () => {
    const caffeine = makeItem({ id: 'caf', name: 'Late Caffeine', type: 'timestamp' })
    const sleep = makeItem({ id: 'sleep', name: 'Sleep Quality', source: 'health' })

    // Irregular sequence so same-day and reverse-lag correlations stay weak while lag +1 is exact.
    const pattern = [0, 2, 0, 0, 3, 1, 0, 2, 2, 0, 1, 3, 0, 0, 2, 1, 0, 3, 1, 0]
    const entries: Entry[] = []
    for (let i = 0; i < pattern.length; i++) {
      const date = addDays('2026-02-01', i)
      for (let k = 0; k < pattern[i]; k++) {
        entries.push(makeEntry('caf', date, null))
      }
      // Next day's sleep drops proportionally to yesterday's caffeine
      const prev = i > 0 ? pattern[i - 1] : 1
      entries.push(makeEntry('sleep', date, 9 - prev * 2))
    }

    const results = computeCorrelations([caffeine, sleep], entries, DEFAULT_SETTINGS)
    expect(results).toHaveLength(1)
    const link = results[0]
    expect(link.isCausal).toBe(true)
    expect(link.cause.itemId).toBe('caf')
    expect(link.effect.itemId).toBe('sleep')
    expect(link.lagDays).toBe(1)
    expect(link.r).toBeLessThan(-0.9)
  })

  it('filters out correlations below viable thresholds (small N or non-significant)', () => {
    const a = makeItem({ id: 'a', name: 'Item A' })
    const b = makeItem({ id: 'b', name: 'Item B' })

    // Only 5 days -> below MIN_CORRELATION_DAYS (7)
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
    for (let i = 0; i < 14; i++) {
      const date = addDays('2026-04-01', i)
      const heavy = i % 2 === 0
      entries.push(makeEntry('meal', date, null, { Size: heavy ? 'Heavy' : 'Light' }))
      // Energy is low after Heavy meals, high after Light meals; total Meal count is always 1.
      entries.push(makeEntry('energy', date, heavy ? 3 : 8))
    }

    const results = computeCorrelations([meal, energy], entries, DEFAULT_SETTINGS)
    // Should never pair `meal` with `meal (Size: Heavy)`
    expect(results.every((c) => c.cause.itemId !== c.effect.itemId)).toBe(true)
    // Should find Energy vs Meal (Size: Heavy) and Energy vs Meal (Size: Light)
    expect(results.some((c) => c.cause.label.includes('Heavy') || c.effect.label.includes('Heavy'))).toBe(
      true,
    )
    expect(results.some((c) => c.cause.label.includes('Light') || c.effect.label.includes('Light'))).toBe(
      true,
    )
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
    const floors = makeItem({ id: 'h-floors', name: 'Floors climbed', source: 'health', healthKey: 'floors' })
    const elevation = makeItem({
      id: 'h-alt',
      name: 'Elevation gain',
      source: 'health',
      healthKey: 'altitude',
    })
    const manualFloors = makeItem({ id: 'm-floors', name: 'Floors' })
    const manualElev = makeItem({ id: 'm-elev', name: 'Elevation' })

    const entries: Entry[] = []
    for (let i = 0; i < 14; i++) {
      const date = addDays('2026-06-01', i)
      entries.push(makeEntry('h-steps', date, 5000 + i * 500))
      entries.push(makeEntry('h-dist', date, 3.5 + i * 0.35))
      entries.push(makeEntry('h-floors', date, i % 5))
      entries.push(makeEntry('h-alt', date, (i % 5) * 3))
      entries.push(makeEntry('m-floors', date, i * 2))
      entries.push(makeEntry('m-elev', date, i * 6))
    }

    const results = computeCorrelations(
      [steps, distance, floors, elevation, manualFloors, manualElev],
      entries,
      DEFAULT_SETTINGS,
    )
    const hasPair = (id1: string, id2: string) =>
      results.some(
        (c) =>
          (c.cause.itemId === id1 && c.effect.itemId === id2) ||
          (c.cause.itemId === id2 && c.effect.itemId === id1),
      )

    expect(hasPair('h-steps', 'h-dist')).toBe(false)
    expect(hasPair('h-floors', 'h-alt')).toBe(false)
    expect(hasPair('m-floors', 'm-elev')).toBe(false)
  })

  it('excludes user-disallowed correlation pairs regardless of order', () => {
    const a = makeItem({ id: 'a', name: 'Coffee' })
    const b = makeItem({ id: 'b', name: 'Focus' })
    const entries: Entry[] = []
    for (let i = 0; i < 12; i++) {
      const date = addDays('2026-07-01', i)
      entries.push(makeEntry('a', date, i))
      entries.push(makeEntry('b', date, i * 2))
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

    // Irregular pattern where e1 precedes c1 by 1 day, yet c1 is marked cause-only and e1 is effect-only.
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
    const hasPair = (id1: string, id2: string) =>
      results.some(
        (c) =>
          (c.cause.itemId === id1 && c.effect.itemId === id2) ||
          (c.cause.itemId === id2 && c.effect.itemId === id1),
      )

    // 2 causes can't correlate; 2 effects can't correlate
    expect(hasPair('c1', 'c2')).toBe(false)
    expect(hasPair('e1', 'e2')).toBe(false)
    // cause + effect, cause + either, effect + either CAN correlate
    expect(hasPair('c1', 'e1')).toBe(true)
    expect(hasPair('c1', 'x1')).toBe(true)
    expect(hasPair('e1', 'x1')).toBe(true)

    // Orientation respects role: c1 is never effect, e1 is never cause
    const c1e1 = results.find(
      (c) =>
        (c.cause.itemId === 'c1' && c.effect.itemId === 'e1') ||
        (c.cause.itemId === 'e1' && c.effect.itemId === 'c1'),
    )
    expect(c1e1?.cause.itemId).toBe('c1')
    expect(c1e1?.effect.itemId).toBe('e1')
  })
})
