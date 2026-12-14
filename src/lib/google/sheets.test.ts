import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Entry, type Item } from '../../types'
import {
  entryToRow,
  itemToRow,
  rowToEntry,
  rowToItem,
  rowsToSettings,
  settingsToRows,
} from './sheets'

const item: Item = {
  id: 'abc',
  name: 'Weight',
  type: 'value',
  unit: 'kg',
  min: 0,
  max: 300,
  source: 'manual',
  healthKey: '',
  enabled: true,
  createdAt: '2026-03-10T10:00:00.000Z',
  categories: [],
}

describe('item rows', () => {
  it('round-trips', () => {
    expect(rowToItem(itemToRow(item))).toEqual(item)
  })

  it('keeps unbounded ranges as null', () => {
    const open = { ...item, min: null, max: null }
    expect(rowToItem(itemToRow(open))).toEqual(open)
  })

  it('parses sheet-formatted booleans and short rows', () => {
    const row = ['id1', 'Read', 'boolean', '', '', '', 'manual', '', 'FALSE']
    expect(rowToItem(row)?.enabled).toBe(false)
    expect(rowToItem(['id2', 'Run', 'timestamp'])?.enabled).toBe(true)
  })

  it('rejects rows with an unknown type or no id', () => {
    expect(rowToItem(['', 'x', 'boolean'])).toBeNull()
    expect(rowToItem(['id', 'x', 'bogus'])).toBeNull()
  })

  it('does not coerce text that looks like a formula or number', () => {
    const odd = { ...item, name: '=SUM(A1)', unit: '007' }
    expect(rowToItem(itemToRow(odd))).toMatchObject({ name: '=SUM(A1)', unit: '007' })
  })

  it('round-trips categories', () => {
    const eating: Item = {
      ...item,
      type: 'timestamp',
      categories: [
        { name: 'Amount', options: ['A little', 'A lot'] },
        { name: 'Healthy?', options: ['Yes', 'No'] },
      ],
    }
    expect(rowToItem(itemToRow(eating))).toEqual(eating)
  })

  it('reads rows written before categories existed', () => {
    const old = itemToRow(item).slice(0, 10)
    expect(rowToItem(old)?.categories).toEqual([])
  })

  it('reads legacy percent rows as a 0-100 "%" value item', () => {
    const row = ['p1', 'Energy', 'percent', '', '', '', 'manual', '', true, '2026-01-01T00:00:00Z']
    expect(rowToItem(row)).toMatchObject({ type: 'value', unit: '%', min: 0, max: 100 })
  })

  it('ignores a damaged categories cell instead of failing', () => {
    const row = itemToRow(item)
    row[10] = '{not json'
    expect(rowToItem(row)?.categories).toEqual([])
  })
})

describe('entry rows', () => {
  const entry: Entry = {
    id: 'e1',
    itemId: 'abc',
    timestamp: '2026-03-10T14:30:00.000Z',
    date: '2026-03-10',
    value: 72.5,
    choices: {},
  }

  it('round-trips numeric values', () => {
    expect(rowToEntry(entryToRow(entry))).toEqual(entry)
  })

  it('keeps null values (timestamp items) as null', () => {
    const e = { ...entry, value: null }
    expect(rowToEntry(entryToRow(e))).toEqual(e)
  })

  it('treats zero as a value, not as empty', () => {
    expect(rowToEntry(entryToRow({ ...entry, value: 0 }))?.value).toBe(0)
  })

  it('reads numeric strings', () => {
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', '12.5'])?.value).toBe(12.5)
  })

  it('round-trips choices', () => {
    const e = { ...entry, value: null, choices: { Amount: 'A lot', 'Healthy?': 'No' } }
    expect(rowToEntry(entryToRow(e))).toEqual(e)
  })

  it('reads rows written before choices existed', () => {
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', 1])?.choices).toEqual({})
  })

  it('skips incomplete rows', () => {
    expect(rowToEntry(['e1', '', 't', '2026-01-01', 1])).toBeNull()
  })
})

describe('settings rows', () => {
  it('round-trips', () => {
    const s = { dayStartHour: 6, healthSyncDays: 90 }
    expect(rowsToSettings(settingsToRows(s))).toEqual(s)
  })

  it('falls back to defaults for missing or invalid values', () => {
    expect(rowsToSettings([])).toEqual(DEFAULT_SETTINGS)
    expect(rowsToSettings([['dayStartHour', 99]])).toMatchObject({
      dayStartHour: DEFAULT_SETTINGS.dayStartHour,
    })
    expect(rowsToSettings([['healthSyncDays', 'abc']])).toMatchObject({
      healthSyncDays: DEFAULT_SETTINGS.healthSyncDays,
    })
  })
})
