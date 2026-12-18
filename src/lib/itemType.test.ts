import { describe, expect, it } from 'vitest'
import type { Entry } from '../types'
import { convertEntriesForType } from './itemType'

const entry = (over: Partial<Entry>): Entry => ({
  id: 'e1',
  itemId: 'i1',
  date: '2026-03-10',
  timestamp: '2026-03-10T14:00:00.000Z',
  value: 1,
  choices: {},
  ...over,
})

describe('convertEntriesForType', () => {
  it('converts timestamp days to boolean Yes', () => {
    const out = convertEntriesForType('i1', 'timestamp', 'boolean', [
      entry({ id: 'a', value: null, timestamp: '2026-03-10T09:00:00.000Z' }),
      entry({ id: 'b', value: null, timestamp: '2026-03-10T15:00:00.000Z' }),
      entry({ id: 'other', itemId: 'i2', value: 5 }),
    ])
    expect(out.touched).toEqual([['i1', '2026-03-10']])
    expect(out.entries.filter((e) => e.itemId === 'i1').map((e) => e.value)).toEqual([1])
    expect(out.entries.find((e) => e.itemId === 'i2')?.value).toBe(5)
  })

  it('converts value days to boolean (positive -> 1, zero -> 0)', () => {
    const out = convertEntriesForType('i1', 'value', 'boolean', [
      entry({ id: 'a', date: '2026-03-10', value: 7.5 }),
      entry({ id: 'b', date: '2026-03-11', value: 0 }),
    ])
    const byDate = Object.fromEntries(out.entries.map((e) => [e.date, e.value]))
    expect(byDate).toEqual({ '2026-03-10': 1, '2026-03-11': 0 })
  })

  it('converts timestamp days to value using the daily count', () => {
    const out = convertEntriesForType('i1', 'timestamp', 'value', [
      entry({ id: 'a', value: null, timestamp: '2026-03-10T09:00:00.000Z' }),
      entry({ id: 'b', value: null, timestamp: '2026-03-10T15:00:00.000Z' }),
      entry({ id: 'c', value: null, timestamp: '2026-03-10T18:00:00.000Z' }),
    ])
    const items = out.entries.filter((e) => e.itemId === 'i1')
    expect(items).toHaveLength(1)
    expect(items[0].value).toBe(3)
    expect(items[0].timestamp).toBe('2026-03-10T18:00:00.000Z')
  })

  it('converts boolean/value entries to timestamp by clearing value', () => {
    const out = convertEntriesForType('i1', 'value', 'timestamp', [
      entry({ id: 'a', value: 42 }),
    ])
    expect(out.entries[0].value).toBeNull()
    expect(out.touched).toEqual([['i1', '2026-03-10']])
  })
})
