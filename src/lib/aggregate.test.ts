import { describe, expect, it } from 'vitest'
import type { Entry, Item } from '../types'
import { DEFAULT_SETTINGS } from '../types'
import { dailyValue, percentDayValue } from './aggregate'

const day = '2026-03-10'
const at = (h: number, m = 0) => new Date(2026, 2, 10, h, m, 0, 0).toISOString()

describe('percentDayValue', () => {
  it('returns null with no entries', () => {
    expect(percentDayValue([], day, 8)).toBeNull()
  })

  it('weights the first entry from the day start (8am by default)', () => {
    // Single entry: whatever it is, it is the day's value.
    expect(percentDayValue([{ timestamp: at(12), value: 40 }], day, 8)).toBe(40)
  })

  it('weights later entries by time since the previous entry', () => {
    // 9:00 -> 50 (1h since 8am), 11:00 -> 100 (2h since 9am)
    const v = percentDayValue(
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
    const v = percentDayValue(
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
    const v = percentDayValue(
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
    const v = percentDayValue(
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
    const v = percentDayValue(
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
    const v = percentDayValue(
      [
        { timestamp: at(6), value: 20 },
        { timestamp: at(6), value: 60 },
      ],
      day,
      8,
    )
    expect(v).toBeCloseTo(40, 6)
    // A lone entry exactly at the day start also has zero weight.
    expect(percentDayValue([{ timestamp: at(8), value: 30 }], day, 8)).toBe(30)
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
}

const entry = (over: Partial<Entry>): Entry => ({
  id: Math.random().toString(),
  itemId: 'i1',
  timestamp: at(12),
  date: day,
  value: 1,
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

  it('value: uses the latest entry of the day', () => {
    const es = [
      entry({ value: 5, timestamp: at(9) }),
      entry({ value: 9, timestamp: at(18) }),
      entry({ value: 7, timestamp: at(12) }),
    ]
    expect(dailyValue(baseItem, es, day, DEFAULT_SETTINGS)).toBe(9)
    expect(dailyValue(baseItem, [], day, DEFAULT_SETTINGS)).toBeNull()
  })

  it('percent: time-weighted using the configured start hour', () => {
    const item = { ...baseItem, type: 'percent' as const }
    const es = [entry({ value: 50, timestamp: at(9) }), entry({ value: 100, timestamp: at(11) })]
    expect(dailyValue(item, es, day, { ...DEFAULT_SETTINGS, dayStartHour: 8 })).toBeCloseTo(
      250 / 3,
      6,
    )
  })
})
