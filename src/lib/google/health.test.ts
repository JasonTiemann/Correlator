import { describe, expect, it } from 'vitest'
import type { Entry } from '../../types'
import { HEALTH_METRICS, HEALTH_METRICS_BY_KEY } from '../healthCatalog'
import {
  changedEntries,
  chunkRange,
  civilDateTime,
  civilToKey,
  sleepEndDate,
  sleepMinutes,
} from './health'

const civil = (y: number, m: number, d: number) => ({
  date: { year: y, month: m, day: d },
  time: {},
})

describe('chunkRange', () => {
  it('returns a single chunk when the range fits', () => {
    expect(chunkRange('2026-03-01', '2026-03-10', 90)).toEqual([
      { start: '2026-03-01', end: '2026-03-11' },
    ])
  })

  it('splits into consecutive, non-overlapping chunks of at most maxDays', () => {
    const chunks = chunkRange('2026-03-01', '2026-03-30', 14)
    expect(chunks).toEqual([
      { start: '2026-03-01', end: '2026-03-15' },
      { start: '2026-03-15', end: '2026-03-29' },
      { start: '2026-03-29', end: '2026-03-31' },
    ])
  })

  it('handles a one-day range across a month boundary', () => {
    expect(chunkRange('2026-02-28', '2026-02-28', 14)).toEqual([
      { start: '2026-02-28', end: '2026-03-01' },
    ])
  })
})

describe('civil time', () => {
  it('builds a midnight civil datetime', () => {
    expect(civilDateTime('2026-03-05')).toEqual({
      date: { year: 2026, month: 3, day: 5 },
      time: { hours: 0, minutes: 0, seconds: 0, nanos: 0 },
    })
  })

  it('turns API civil times back into day keys', () => {
    expect(civilToKey(civil(2026, 2, 26))).toBe('2026-02-26')
    expect(civilToKey({ year: 2026, month: 12, day: 1 })).toBe('2026-12-01')
    expect(civilToKey(undefined)).toBeUndefined()
  })
})

describe('metric extractors', () => {
  const run = (key: string, point: Record<string, unknown>) =>
    HEALTH_METRICS_BY_KEY[key].extract(point)

  it('reads int64 strings (steps)', () => {
    expect(run('steps', { steps: { countSum: '3822' } })).toBe(3822)
  })

  it('returns undefined when the day has no value (device not worn)', () => {
    expect(run('steps', {})).toBeUndefined()
  })

  it('keeps a real zero', () => {
    expect(run('steps', { steps: { countSum: '0' } })).toBe(0)
  })

  it('converts units', () => {
    expect(run('distance', { distance: { millimetersSum: '5000000' } })).toBeCloseTo(5)
    expect(run('weight', { weight: { weightGramsAvg: 72500 } })).toBeCloseTo(72.5)
  })

  it('reads nested nutrition energy and macro/micronutrients', () => {
    const point = {
      nutritionLog: {
        energy: { kcalSum: 1380 },
        totalFat: { gramsSum: 45.2 },
        totalCarbohydrate: { gramsSum: 150 },
        nutrients: [
          { nutrient: 'PROTEIN', quantity: { gramsSum: 92.5 } },
          { nutrient: 'DIETARY_FIBER', quantity: { gramsSum: 24 } },
          { nutrient: 'SUGAR', quantity: { gramsSum: 30.1 } },
          { nutrient: 'SATURATED_FAT', quantity: { gramsSum: 12.3 } },
          { nutrient: 'SODIUM', quantity: { gramsSum: 1.85 } },
          { nutrient: 'CHOLESTEROL', quantity: { gramsSum: 0.21 } },
        ],
      },
    }
    expect(run('nutrition-log', point)).toBe(1380)
    expect(run('nutrition-fat', point)).toBe(45.2)
    expect(run('nutrition-carbs', point)).toBe(150)
    expect(run('nutrition-protein', point)).toBe(92.5)
    expect(run('nutrition-fiber', point)).toBe(24)
    expect(run('nutrition-sugar', point)).toBe(30.1)
    expect(run('nutrition-saturated-fat', point)).toBe(12.3)
    expect(run('nutrition-sodium', point)).toBe(1850)
    expect(run('nutrition-cholesterol', point)).toBe(210)
    expect(run('nutrition-protein', {})).toBeUndefined()
  })

  it('sums active zone minutes across zones', () => {
    expect(
      run('active-zone-minutes', {
        activeZoneMinutes: { sumInCardioHeartZone: '4', sumInPeakHeartZone: '1' },
      }),
    ).toBe(5)
    expect(run('active-zone-minutes', {})).toBeUndefined()
  })

  it('converts sedentary durations to minutes', () => {
    expect(run('sedentary-period', { sedentaryPeriod: { durationSum: '7200s' } })).toBe(120)
  })

  it('uses 14-day ranges for the high-volume types', () => {
    for (const key of ['heart-rate', 'active-minutes', 'total-calories']) {
      expect(HEALTH_METRICS_BY_KEY[key].maxRangeDays).toBe(14)
    }
  })

  it('has unique keys', () => {
    const keys = HEALTH_METRICS.map((m) => m.key)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('sleep parsing', () => {
  it('uses the civil end date (wake-up day)', () => {
    const dp = {
      sleep: { interval: { civilEndTime: civil(2026, 3, 11) }, summary: { minutesAsleep: '432' } },
    }
    expect(sleepEndDate(dp)).toBe('2026-03-11')
    expect(sleepMinutes(dp)).toBe(432)
  })

  it('falls back to endTime plus the UTC offset', () => {
    const dp = { sleep: { interval: { endTime: '2026-03-11T02:30:00Z', endUtcOffset: '-21600s' } } }
    expect(sleepEndDate(dp)).toBe('2026-03-10')
  })

  it('returns undefined for malformed points', () => {
    expect(sleepEndDate({})).toBeUndefined()
    expect(sleepMinutes({})).toBeUndefined()
  })
})

describe('changedEntries', () => {
  const e = (id: string, value: number): Entry => ({
    id,
    itemId: 'i',
    timestamp: 't',
    date: '2026-03-10',
    value,
    choices: {},
  })

  it('returns only new or changed entries', () => {
    const existing = [e('a', 1), e('b', 2)]
    const fetched = [e('a', 1), e('b', 3), e('c', 4)]
    expect(changedEntries(existing, fetched).map((x) => x.id)).toEqual(['b', 'c'])
  })
})
