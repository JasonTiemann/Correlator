import { describe, expect, it } from 'vitest'
import type { Entry, Item } from '../types'
import { DEFAULT_SETTINGS } from '../types'
import {
  dailyValue,
  formatItemValue,
  hasSchedule,
  latestDayValue,
  scheduledValueForDate,
  timeWeightedDayValue,
} from './aggregate'

const day = '2026-03-10'
const at = (h: number, m = 0) => new Date(2026, 2, 10, h, m, 0, 0).toISOString()

describe('timeWeightedDayValue', () => {
  it('returns null with no entries', () => {
    expect(timeWeightedDayValue([], day, 8)).toBeNull()
  })

  it('weights the first entry from the day start (8am by default)', () => {
    // Single entry: whatever it is, it is the day's value.
    expect(timeWeightedDayValue([{ timestamp: at(12), value: 40 }], day, 8)).toBe(40)
  })

  it('weights later entries by time since the previous entry', () => {
    // 9:00 -> 50 (1h since 8am), 11:00 -> 100 (2h since 9am)
    const v = timeWeightedDayValue(
      [
        { timestamp: at(9), value: 50 },
        { timestamp: at(11), value: 100 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo((50 * 1 + 100 * 2) / 3, 6)
  })

  it('sorts entries by time regardless of input order', () => {
    const v = timeWeightedDayValue(
      [
        { timestamp: at(11), value: 100 },
        { timestamp: at(9), value: 50 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo(250 / 3, 6)
  })

  it('respects a custom day start hour', () => {
    // Start at 6am: 9:00 -> 50 (3h), 10:00 -> 100 (1h)
    const v = timeWeightedDayValue(
      [
        { timestamp: at(9), value: 50 },
        { timestamp: at(10), value: 100 },
      ],
      day,
      6,
    )
    expect(v).toBeCloseTo((50 * 3 + 100 * 1) / 4, 6)
  })

  it('gives zero weight to an entry before the day start and does not go negative', () => {
    // 7:00 is before 8am: weight 0. 10:00 -> 80 weighted 3h since 7:00.
    const v = timeWeightedDayValue(
      [
        { timestamp: at(7), value: 10 },
        { timestamp: at(10), value: 80 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo(80, 6)
  })

  it('counts later entries from the previous entry even when the first was before day start', () => {
    // 6:00 -> 20 has no weight (before 8am); 7:00 -> 60 is worth 1h since 6:00.
    const v = timeWeightedDayValue(
      [
        { timestamp: at(6), value: 20 },
        { timestamp: at(7), value: 60 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo(60, 6)
  })

  it('falls back to a plain average when every weight is zero', () => {
    // Two entries at the same pre-start instant: both weigh nothing.
    const v = timeWeightedDayValue(
      [
        { timestamp: at(6), value: 20 },
        { timestamp: at(6), value: 60 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo(40, 6)
    // A lone entry exactly at the day start also has zero weight.
    expect(timeWeightedDayValue([{ timestamp: at(8), value: 30 }], day, 8)).toBe(30)
  })
})

const baseItem: Item = {
  id: 'i1',
  name: 'x',
  type: 'value',
  unit: '',
  min: null,
  max: null,
  source: 'manual',
  healthKey: '',
  enabled: true,
  createdAt: at(0),
  categories: [],
  role: 'either',
  aggregation: 'timeWeighted',
  schedule: {},
}

const entry = (over: Partial<Entry>): Entry => ({
  id: Math.random().toString(),
  itemId: 'i1',
  timestamp: at(12),
  date: day,
  value: 1,
  choices: {},
  ...over,
})

describe('dailyValue', () => {
  it('boolean: 1 if any entry, else 0', () => {
    const item = { ...baseItem, type: 'boolean' as const }
    expect(dailyValue(item, [], day, DEFAULT_SETTINGS)).toBe(0)
    expect(dailyValue(item, [entry({})], day, DEFAULT_SETTINGS)).toBe(1)
  })

  it('timestamp: counts occurrences', () => {
    const item = { ...baseItem, type: 'timestamp' as const }
    const es = [entry({ value: null }), entry({ value: null, timestamp: at(15) })]
    expect(dailyValue(item, es, day, DEFAULT_SETTINGS)).toBe(2)
    expect(dailyValue(item, [], day, DEFAULT_SETTINGS)).toBe(0)
  })

  it('value: time-weighted using the configured start hour', () => {
    const es = [entry({ value: 50, timestamp: at(9) }), entry({ value: 100, timestamp: at(11) })]
    expect(dailyValue(baseItem, es, day, { ...DEFAULT_SETTINGS, dayStartHour: 8 })).toBeCloseTo(
      250 / 3,
      6,
    )
    expect(dailyValue(baseItem, [], day, DEFAULT_SETTINGS)).toBeNull()
  })

  it('value: a single entry is the day value', () => {
    expect(dailyValue(baseItem, [entry({ value: 72.5 })], day, DEFAULT_SETTINGS)).toBe(72.5)
  })

  it('value (latest): takes the chronologically latest entry', () => {
    const latestItem: Item = { ...baseItem, aggregation: 'latest' }
    const es = [
      entry({ value: 50, timestamp: at(15) }),
      entry({ value: 30, timestamp: at(9) }),
      entry({ value: 80, timestamp: at(12) }),
    ]
    expect(dailyValue(latestItem, es, day, DEFAULT_SETTINGS)).toBe(50)
    expect(dailyValue(latestItem, [], day, DEFAULT_SETTINGS)).toBeNull()
  })

  it('uses weekday schedule when no entries exist and lets entries override it', () => {
    // 2026-03-10 is a Tuesday (day 2), 2026-03-14 is a Saturday (day 6).
    const workBool: Item = { ...baseItem, type: 'boolean', schedule: { 2: 1, 6: 0 } }
    expect(hasSchedule(workBool)).toBe(true)
    expect(scheduledValueForDate(workBool, '2026-03-10')).toBe(1)
    expect(scheduledValueForDate(workBool, '2026-03-14')).toBe(0)
    expect(dailyValue(workBool, [], '2026-03-10', DEFAULT_SETTINGS)).toBe(1)
    expect(dailyValue(workBool, [entry({ value: 0 })], '2026-03-10', DEFAULT_SETTINGS)).toBe(0)
    expect(dailyValue(workBool, [], '2026-03-10', DEFAULT_SETTINGS, false)).toBe(0)

    const workHours: Item = { ...baseItem, type: 'value', schedule: { 2: 8 } }
    expect(dailyValue(workHours, [], '2026-03-10', DEFAULT_SETTINGS)).toBe(8)
    expect(dailyValue(workHours, [entry({ value: 4 })], '2026-03-10', DEFAULT_SETTINGS)).toBe(4)
    expect(dailyValue(workHours, [], '2026-03-14', DEFAULT_SETTINGS)).toBeNull()
  })
})

describe('latestDayValue', () => {
  it('returns null when empty or all values are null', () => {
    expect(latestDayValue([])).toBeNull()
    expect(latestDayValue([{ timestamp: at(10), value: null }])).toBeNull()
  })

  it('picks the latest entry regardless of array order and breaks ties by last seen', () => {
    expect(
      latestDayValue([
        { timestamp: at(10), value: 10 },
        { timestamp: at(14), value: 42 },
        { timestamp: at(12), value: 25 },
      ]),
    ).toBe(42)
    expect(
      latestDayValue([
        { timestamp: at(12), value: 1 },
        { timestamp: at(12), value: 2 },
      ]),
    ).toBe(2)
  })
})

describe('formatItemValue', () => {
  it('hugs % to the number and spaces other units', () => {
    expect(formatItemValue({ ...baseItem, unit: '%' }, 40)).toBe('40%')
    expect(formatItemValue({ ...baseItem, unit: 'kg' }, 70)).toBe('70 kg')
    expect(formatItemValue(baseItem, 3)).toBe('3')
  })
})
