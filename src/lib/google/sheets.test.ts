import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Item } from '../../types'
import {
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
  role: 'either',
  aggregation: 'timeWeighted',
  schedule: {},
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

  it('round-trips correlation roles and defaults legacy rows to either', () => {
    const causeItem: Item = { ...item, role: 'cause' }
    const effectItem: Item = { ...item, role: 'effect' }
    expect(rowToItem(itemToRow(causeItem))?.role).toBe('cause')
    expect(rowToItem(itemToRow(effectItem))?.role).toBe('effect')

    const legacy = itemToRow(causeItem).slice(0, 11)
    expect(rowToItem(legacy)?.role).toBe('either')
  })

  it('round-trips value aggregation and defaults legacy rows to timeWeighted', () => {
    const latestItem: Item = { ...item, aggregation: 'latest' }
    expect(rowToItem(itemToRow(latestItem))?.aggregation).toBe('latest')
    expect(rowToItem(itemToRow(item))?.aggregation).toBe('timeWeighted')

    const legacy = itemToRow(latestItem).slice(0, 12)
    expect(rowToItem(legacy)?.aggregation).toBe('timeWeighted')
  })

  it('round-trips schedule and defaults legacy or damaged cells to empty', () => {
    const work: Item = { ...item, schedule: { 1: 1, 2: 1, 6: 0 } }
    expect(rowToItem(itemToRow(work))?.schedule).toEqual({ 1: 1, 2: 1, 6: 0 })

    const legacy = itemToRow(work).slice(0, 13)
    expect(rowToItem(legacy)?.schedule).toEqual({})

    const bad = itemToRow(work)
    bad[13] = '{not json'
    expect(rowToItem(bad)?.schedule).toEqual({})
  })
})

describe('legacy entry rows', () => {
  it('reads numeric values, including zero', () => {
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', 72.5])?.value).toBe(72.5)
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', 0])?.value).toBe(0)
  })

  it('keeps empty values (timestamp items) as null', () => {
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', ''])?.value).toBeNull()
  })

  it('reads numeric strings', () => {
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', '12.5'])?.value).toBe(12.5)
  })

  it('reads choices, and rows written before choices existed', () => {
    const choices = JSON.stringify({ Amount: 'A lot' })
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', 1, choices])?.choices).toEqual({
      Amount: 'A lot',
    })
    expect(rowToEntry(['e', 'i', 't', '2026-01-01', 1])?.choices).toEqual({})
  })

  it('skips incomplete rows', () => {
    expect(rowToEntry(['e1', '', 't', '2026-01-01', 1])).toBeNull()
  })
})

describe('settings rows', () => {
  it('round-trips', () => {
    const s = {
      dayStartHour: 6,
      healthSyncDays: 90,
      disallowedCorrelations: [{ pairKey: '["a","b"]', labelA: 'A', labelB: 'B' }],
      unitSystem: 'imperial' as const,
      reminderEnabled: false,
      reminderTime: '20:30',
    }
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
    expect(rowsToSettings([['disallowedCorrelations', '{bad json']])).toMatchObject({
      disallowedCorrelations: [],
    })
    expect(rowsToSettings([['unitSystem', 'bogus']])).toMatchObject({
      unitSystem: 'metric',
    })
    expect(rowsToSettings([['reminderEnabled', 'FALSE']])).toMatchObject({
      reminderEnabled: false,
    })
    expect(rowsToSettings([['reminderTime', '99:99']])).toMatchObject({
      reminderTime: '21:00',
    })
  })
})
