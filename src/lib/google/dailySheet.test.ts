import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Entry, type Item } from '../../types'
import { combineDateAndTime } from '../dates'
import {
  columnKey,
  dayCells,
  dayWritesToCells,
  entriesFromDay,
  entriesFromSheet,
  historyCells,
  historyEntries,
  itemColumns,
  normalizeDay,
  normalizeDays,
  parseColumnKey,
  parseDateCell,
  parseTimes,
  planDailyWrite,
  plannedColumns,
  colLetter,
  type Cell,
  type CellWrite,
} from './dailySheet'

const DAY = '2026-03-10'
const settings = DEFAULT_SETTINGS // day starts at 8:00

const base: Item = {
  id: 'it1',
  name: 'Thing',
  type: 'boolean',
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
}
const boolItem = base
const timeItem: Item = { ...base, id: 'it2', name: 'Coffee', type: 'timestamp' }
const valueItem: Item = { ...base, id: 'it3', name: 'Energy', type: 'value' }
const healthItem: Item = { ...base, id: 'it4', name: 'Steps', type: 'value', source: 'health' }
const meal: Item = {
  ...timeItem,
  id: 'it5',
  name: 'Meal',
  categories: [
    { name: 'Amount', options: ['A little', 'A lot'] },
    { name: 'Healthy?', options: ['Yes', 'No'] },
  ],
}

const at = (time: string, date = DAY) => combineDateAndTime(date, time).toISOString()

let n = 0
const entry = (
  item: Item,
  time: string | null,
  value: number | null,
  choices: Record<string, string> = {},
  date = DAY,
): Entry => ({
  id: `raw${n++}`,
  itemId: item.id,
  timestamp: at(time ?? '12:00', date),
  date,
  value,
  choices,
})

const cellMap = (cells: CellWrite[]) => new Map(cells.map((c) => [c.key, c.value]))

describe('column keys', () => {
  it('round-trips, whatever order the choices were built in', () => {
    const a = columnKey('x', { Amount: 'A lot', 'Healthy?': 'Yes' })
    const b = columnKey('x', { 'Healthy?': 'Yes', Amount: 'A lot' })
    expect(a).toBe(b)
    expect(parseColumnKey(a)).toEqual({
      itemId: 'x',
      choices: { Amount: 'A lot', 'Healthy?': 'Yes' },
      kind: 'main',
    })
  })

  it('tells the whole item, a combination and the last-scored companions apart', () => {
    expect(parseColumnKey('x')).toEqual({ itemId: 'x', choices: null, kind: 'main' })
    expect(parseColumnKey('x@last')).toEqual({ itemId: 'x', choices: null, kind: 'last' })
    expect(parseColumnKey(columnKey('x', { A: 'b' }, 'last'))).toEqual({
      itemId: 'x',
      choices: { A: 'b' },
      kind: 'last',
    })
  })

  it('survives labels containing the separator characters', () => {
    const choices = { 'a#b': 'c@last', 'd"e': '[x]' }
    expect(parseColumnKey(columnKey('x', choices))?.choices).toEqual(choices)
  })

  it('rejects the date column, blanks and damaged keys', () => {
    expect(parseColumnKey('date')).toBeNull()
    expect(parseColumnKey('')).toBeNull()
    expect(parseColumnKey('x#{oops')).toBeNull()
    expect(parseColumnKey('x#[1]')).toBeNull()
  })
})

describe('planned columns', () => {
  it('gives plain items a single column', () => {
    expect(plannedColumns(boolItem)).toEqual([{ itemId: 'it1', choices: null, kind: 'main' }])
    expect(plannedColumns(timeItem)).toHaveLength(1)
  })

  it('adds a last-scored column for time-weighted values only', () => {
    expect(plannedColumns(valueItem).map((d) => d.kind)).toEqual(['main', 'last'])
    expect(plannedColumns(healthItem).map((d) => d.kind)).toEqual(['main'])
  })

  it('adds a general column plus one per permutation of sub-categories', () => {
    const defs = plannedColumns(meal)
    expect(defs).toHaveLength(1 + 4)
    expect(defs[0].choices).toBeNull()
    expect(defs.slice(1).map((d) => d.choices)).toEqual([
      { Amount: 'A little', 'Healthy?': 'Yes' },
      { Amount: 'A little', 'Healthy?': 'No' },
      { Amount: 'A lot', 'Healthy?': 'Yes' },
      { Amount: 'A lot', 'Healthy?': 'No' },
    ])
  })

  it('doubles that for time-weighted values', () => {
    const rated: Item = { ...valueItem, categories: [{ name: 'Where', options: ['Home', 'Work'] }] }
    expect(plannedColumns(rated)).toHaveLength(2 * (1 + 2))
  })

  it('keeps columns the sheet already has (e.g. renamed options) and ones entries need', () => {
    const old = columnKey(meal.id, { Amount: 'Some', 'Healthy?': 'Yes' })
    const extra = entry(meal, '08:00', null, { Amount: 'Tiny', 'Healthy?': 'Yes' })
    const keys = itemColumns(meal, [extra], [old, 'other-item']).map((d) =>
      columnKey(d.itemId, d.choices, d.kind),
    )
    expect(keys).toContain(old)
    expect(keys).toContain(columnKey(meal.id, { Amount: 'Tiny', 'Healthy?': 'Yes' }))
    expect(keys.filter((k) => k.startsWith('other'))).toHaveLength(0)
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('cells for a day', () => {
  const cells = (item: Item, entries: Entry[]) =>
    cellMap(dayCells(item, entries, DAY, settings, itemColumns(item, entries, [])))

  it('writes 1 for a yes/no item that happened', () => {
    expect(cells(boolItem, [entry(boolItem, null, 1)]).get('it1')).toBe(1)
  })

  it('clears the cell when nothing is left', () => {
    expect(cells(boolItem, []).get('it1')).toBe('')
  })

  it('lists every time a timestamp item was logged, comma separated and in order', () => {
    const c = cells(timeItem, [
      entry(timeItem, '13:40', null),
      entry(timeItem, '08:15', null),
      entry(timeItem, '08:15', null),
    ])
    expect(c.get('it2')).toBe('08:15, 08:15, 13:40')
  })

  it('stores a value item as its time-weighted day plus when it was last scored', () => {
    const e1 = entry(valueItem, '10:00', 4)
    const e2 = entry(valueItem, '14:00', 8)
    const c = cells(valueItem, [e1, e2])
    // 2 h at 4 and 4 h at 8 since the 8:00 day start.
    expect(c.get('it3')).toBeCloseTo(40 / 6, 5)
    expect(c.get('it3@last')).toBe(e2.timestamp)
  })

  it('splits sub-category columns by their exact combination, general column takes all', () => {
    const lotYes = { Amount: 'A lot', 'Healthy?': 'Yes' }
    const littleNo = { Amount: 'A little', 'Healthy?': 'No' }
    const c = cells(meal, [
      entry(meal, '08:00', null, lotYes),
      entry(meal, '12:30', null, littleNo),
      entry(meal, '18:00', null, lotYes),
    ])
    expect(c.get(meal.id)).toBe('08:00, 12:30, 18:00')
    expect(c.get(columnKey(meal.id, lotYes))).toBe('08:00, 18:00')
    expect(c.get(columnKey(meal.id, littleNo))).toBe('12:30')
    expect(c.get(columnKey(meal.id, { Amount: 'A lot', 'Healthy?': 'No' }))).toBe('')
  })

  it('ignores other items and other days', () => {
    const c = cells(timeItem, [
      entry(timeItem, '09:00', null),
      entry(timeItem, '10:00', null, {}, '2026-03-09'),
      entry(boolItem, '10:00', 1),
    ])
    expect(c.get('it2')).toBe('09:00')
  })
})

describe('entries from cells', () => {
  const roundTrip = (item: Item, entries: Entry[]) => normalizeDay(item, entries, DAY, settings)

  it('restores a yes/no day', () => {
    const [e] = roundTrip(boolItem, [entry(boolItem, '09:00', 1)])
    expect(e).toMatchObject({ itemId: 'it1', date: DAY, value: 1, choices: {} })
    expect(roundTrip(boolItem, [])).toEqual([])
  })

  it('restores each logged time', () => {
    const out = roundTrip(timeItem, [entry(timeItem, '13:40', null), entry(timeItem, '08:15', null)])
    expect(out.map((e) => e.timestamp)).toEqual([at('08:15'), at('13:40')])
    expect(out.every((e) => e.value === null)).toBe(true)
  })

  it('restores sub-category choices on timestamp entries', () => {
    const lotYes = { Amount: 'A lot', 'Healthy?': 'Yes' }
    const out = roundTrip(meal, [
      entry(meal, '08:00', null, lotYes),
      entry(meal, '12:30', null, { Amount: 'A little', 'Healthy?': 'No' }),
    ])
    expect(out).toHaveLength(2)
    expect(out.find((e) => e.timestamp === at('08:00'))?.choices).toEqual(lotYes)
  })

  it('collapses value readings to one entry at the last-scored time', () => {
    const out = roundTrip(valueItem, [entry(valueItem, '10:00', 4), entry(valueItem, '14:00', 8)])
    expect(out).toHaveLength(1)
    expect(out[0].timestamp).toBe(at('14:00'))
    expect(out[0].value).toBeCloseTo(40 / 6, 5)
  })

  it('is stable: normalising twice changes nothing', () => {
    const once = roundTrip(valueItem, [entry(valueItem, '10:00', 4), entry(valueItem, '14:00', 8)])
    const twice = roundTrip(valueItem, once)
    expect(twice).toEqual(once)
  })

  it('folds a new reading into the stored day exactly like the full history would', () => {
    const e1 = entry(valueItem, '10:00', 4)
    const e2 = entry(valueItem, '14:00', 8)
    const e3 = entry(valueItem, '18:00', 2)
    const stored = roundTrip(valueItem, [e1, e2])
    const incremental = roundTrip(valueItem, [...stored, e3])
    const full = roundTrip(valueItem, [e1, e2, e3])
    expect(incremental[0].value).toBeCloseTo(full[0].value as number, 5)
    expect(incremental[0].value).toBeCloseTo(4.8, 5)
    expect(incremental[0].timestamp).toBe(at('18:00'))
  })

  it('keeps zero as a real value', () => {
    expect(roundTrip(valueItem, [entry(valueItem, '12:00', 0)])[0].value).toBe(0)
  })

  it('takes the most recent reading when aggregation is latest', () => {
    const latestItem: Item = { ...valueItem, aggregation: 'latest' }
    const out = roundTrip(latestItem, [
      entry(latestItem, '15:00', 82),
      entry(latestItem, '09:00', 40),
    ])
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ value: 82, timestamp: at('15:00') })
  })

  it('keeps Google Health ids so syncing upserts, and has no last-scored cell', () => {
    const h: Entry = {
      id: `h-${healthItem.id}-${DAY}`,
      itemId: healthItem.id,
      timestamp: at('12:00'),
      date: DAY,
      value: 8421,
      choices: {},
    }
    const defs = itemColumns(healthItem, [h], [])
    const c = cellMap(dayCells(healthItem, [h], DAY, settings, defs))
    expect([...c.keys()]).toEqual([healthItem.id])
    expect(roundTrip(healthItem, [h])).toEqual([h])
  })

  it('keeps entries logged before the item had sub-categories (timestamps)', () => {
    const lotYes = { Amount: 'A lot', 'Healthy?': 'Yes' }
    const out = roundTrip(meal, [
      entry(meal, '07:00', null), // no choices
      entry(meal, '08:00', null, lotYes),
    ])
    expect(out).toHaveLength(2)
    expect(out.find((e) => e.timestamp === at('07:00'))?.choices).toEqual({})
    expect(out.find((e) => e.timestamp === at('08:00'))?.choices).toEqual(lotYes)
  })

  it('reads history that exists only in the general column (item gained categories later)', () => {
    const loose = entriesFromDay(meal, DAY, new Map<string, Cell>([[meal.id, '08:00, 09:30']]))
    expect(loose.map((e) => e.timestamp)).toEqual([at('08:00'), at('09:30')])
    const bool = entriesFromDay(boolItem, DAY, new Map<string, Cell>([['it1', 1]]))
    expect(bool).toHaveLength(1)
    const val = entriesFromDay(valueItem, DAY, new Map<string, Cell>([['it3', 7]]))
    expect(val[0]).toMatchObject({ value: 7, timestamp: at('12:00') })
  })

  it('tolerates times and booleans that Sheets reformatted by hand', () => {
    expect(parseTimes(0.34375)).toEqual(['08:15'])
    expect(parseTimes('8:15 PM, 7:05 AM;bad')).toEqual(['20:15', '07:05'])
    expect(parseTimes('')).toEqual([])
    expect(entriesFromDay(boolItem, DAY, new Map<string, Cell>([['it1', true]]))).toHaveLength(1)
    expect(entriesFromDay(boolItem, DAY, new Map<string, Cell>([['it1', '']]))).toHaveLength(0)
    expect(entriesFromDay(boolItem, DAY, new Map<string, Cell>([['it1', 0]]))).toMatchObject([
      { value: 0 },
    ])
  })
})

describe('normalizeDays', () => {
  it('replaces only the touched days and says what to save', () => {
    const a = entry(timeItem, '08:00', null)
    const b = entry(timeItem, '09:00', null, {}, '2026-03-09')
    const c = entry(timeItem, '10:00', null)
    const out = normalizeDays([timeItem], [a, b, c], [[timeItem.id, DAY]], settings)
    expect(out.days).toHaveLength(1)
    expect(out.days[0].entries.map((e) => e.timestamp)).toEqual([at('08:00'), at('10:00')])
    expect(out.entries).toContain(b)
    expect(out.entries).not.toContain(a)
    expect(out.entries).toHaveLength(3)
  })

  it('still reports a day that was emptied so its cell gets cleared', () => {
    const out = normalizeDays([timeItem], [], [[timeItem.id, DAY]], settings)
    expect(out.days).toEqual([{ item: timeItem, date: DAY, entries: [] }])
    const { cells } = dayWritesToCells(out.days, settings, [])
    expect(cells).toEqual([{ date: DAY, key: 'it2', value: '' }])
  })
})

describe('history for a new item', () => {
  const fill = { from: '2026-03-07', value: 0 }

  it('fills from the start day through yesterday, general column only', () => {
    const cells = historyCells(meal, fill, '2026-03-10')
    expect(cells.map((c) => c.date)).toEqual(['2026-03-07', '2026-03-08', '2026-03-09'])
    expect(cells.every((c) => c.key === meal.id && c.value === 0)).toBe(true)
  })

  it('writes nothing for a start day that is not before today', () => {
    expect(historyCells(meal, { from: '2026-03-10', value: 1 }, '2026-03-10')).toEqual([])
  })

  it('is capped at a year', () => {
    expect(historyCells(boolItem, { from: '2020-01-01', value: 0 }, '2026-03-10')).toHaveLength(366)
  })

  it('gives value items matching in-memory entries, and yes/no items none', () => {
    const rows = historyEntries(valueItem, { from: '2026-03-08', value: 5 }, '2026-03-10')
    expect(rows.map((e) => [e.date, e.value])).toEqual([
      ['2026-03-08', 5],
      ['2026-03-09', 5],
    ])
    expect(historyEntries(boolItem, fill, '2026-03-10')).toEqual([])
  })
})

describe('reading the whole tab', () => {
  const items = [boolItem, timeItem, valueItem]
  const keyRow: Cell[] = ['date', 'it1', 'it2', 'it3', 'it3@last', 'deleted-item']
  const iso = at('14:00', '2026-03-09')

  it('rebuilds entries per day and skips unknown items', () => {
    const rows: Cell[][] = [
      ['2026-03-09', 1, '08:00, 09:00', 6.5, iso, 1],
      ['2026-03-10', '', '', '', '', ''],
      ['2026-03-11', 1],
    ]
    const entries = entriesFromSheet(items, keyRow, rows)
    expect(entries.filter((e) => e.date === '2026-03-09')).toHaveLength(1 + 2 + 1)
    expect(entries.filter((e) => e.date === '2026-03-10')).toHaveLength(0)
    expect(entries.filter((e) => e.date === '2026-03-11').map((e) => e.itemId)).toEqual(['it1'])
    const value = entries.find((e) => e.itemId === 'it3')
    expect(value).toMatchObject({ value: 6.5, timestamp: iso })
  })

  it('does not double a day that was duplicated, and accepts serial-number dates', () => {
    const rows: Cell[][] = [
      ['2026-03-09', 1],
      ['2026-03-09', 1],
      [46091, 1], // 2026-03-10
    ]
    const entries = entriesFromSheet(items, keyRow, rows)
    expect(entries.map((e) => e.date)).toEqual(['2026-03-09', '2026-03-10'])
    expect(parseDateCell(46091)).toBe('2026-03-10')
    expect(parseDateCell('not a date')).toBeNull()
  })

  it('ignores rows for days that have not happened yet', () => {
    const rows: Cell[][] = [
      ['2026-03-09', 1],
      ['2026-03-10', 1],
      ['2026-03-11', 1],
    ]
    const entries = entriesFromSheet(items, keyRow, rows, '2026-03-10')
    expect(entries.map((e) => e.date)).toEqual(['2026-03-09', '2026-03-10'])
  })

  it('finds columns by key, so reordering or inserting columns is harmless', () => {
    const shuffled: Cell[] = ['date', 'it3@last', 'extra', 'it3', 'it1']
    const entries = entriesFromSheet(items, shuffled, [['2026-03-09', iso, 'x', 3, 1]])
    expect(entries.map((e) => [e.itemId, e.value])).toEqual([
      ['it1', 1],
      ['it3', 3],
    ])
  })
})

describe('planning a write', () => {
  const T = 'Daily'
  const cols = (item: Item) =>
    plannedColumns(item).map((d) => ({
      key: columnKey(d.itemId, d.choices, d.kind),
      label: `${item.name}:${d.kind}`,
    }))

  it('names columns like a spreadsheet', () => {
    expect([0, 25, 26, 27, 701, 702].map(colLetter)).toEqual(['A', 'Z', 'AA', 'AB', 'ZZ', 'AAA'])
  })

  it('never creates a row for a future day', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'Read'],
      headerKeys: ['date', 'it1'],
      dates: ['2026-03-09'],
      columns: cols(boolItem),
      cells: [
        { date: '2026-03-10', key: 'it1', value: 1 },
        { date: '2026-03-11', key: 'it1', value: 1 },
      ],
      today: '2026-03-10',
    })
    expect(plan.appendRows).toEqual([['2026-03-10', 1]])
  })

  it('adds new columns at the end and leaves earlier days blank', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'Read'],
      headerKeys: ['date', 'it1'],
      dates: ['2026-03-08', '2026-03-09'],
      columns: cols(timeItem),
      cells: [],
    })
    expect(plan.newColumns).toBe(1)
    expect(plan.width).toBe(3)
    expect(plan.updates).toEqual([
      { range: `${T}!C1:C2`, values: [['Coffee:main'], ['it2']] },
    ])
    expect(plan.appendRows).toEqual([])
  })

  it('writes several new columns as one header block', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date'],
      headerKeys: ['date'],
      dates: [],
      columns: cols(valueItem),
      cells: [],
    })
    expect(plan.updates).toEqual([
      { range: `${T}!B1:C2`, values: [['Energy:main', 'Energy:last'], ['it3', 'it3@last']] },
    ])
  })

  it('creates the Date column on an empty tab', () => {
    const plan = planDailyWrite({
      headerLabels: [],
      headerKeys: [],
      dates: [],
      columns: cols(boolItem),
      cells: [],
    })
    expect(plan.updates[0]).toEqual({ range: `${T}!A1:A2`, values: [['Date'], ['date']] })
    expect(plan.updates[1].range).toBe(`${T}!B1:B2`)
  })

  it('renames a header when the item is renamed', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'Old name'],
      headerKeys: ['date', 'it1'],
      dates: [],
      columns: [{ key: 'it1', label: 'New name' }],
      cells: [],
    })
    expect(plan.newColumns).toBe(0)
    expect(plan.updates).toEqual([{ range: `${T}!B1`, values: [['New name']] }])
  })

  it('updates existing days in place, merging neighbouring cells into one range', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'A', 'B', 'C'],
      headerKeys: ['date', 'a', 'b', 'c'],
      dates: ['2026-03-08', '2026-03-09'],
      columns: [],
      cells: [
        { date: '2026-03-09', key: 'a', value: 1 },
        { date: '2026-03-09', key: 'b', value: 2 },
        { date: '2026-03-09', key: 'c', value: '' },
        { date: '2026-03-08', key: 'c', value: 'x' },
      ],
    })
    expect(plan.updates).toEqual([
      { range: `${T}!D3:D3`, values: [['x']] },
      { range: `${T}!B4:D4`, values: [[1, 2, '']] },
    ])
    expect(plan.appendRows).toEqual([])
  })

  it('appends days that have no row yet, in date order', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'A', 'B'],
      headerKeys: ['date', 'a', 'b'],
      dates: ['2026-03-08'],
      columns: [],
      cells: [
        { date: '2026-03-10', key: 'b', value: 'late' },
        { date: '2026-03-09', key: 'a', value: 1 },
      ],
    })
    expect(plan.appendRows).toEqual([
      ['2026-03-09', 1],
      ['2026-03-10', '', 'late'],
    ])
    expect(plan.sortNeeded).toBe(false)
  })

  it('asks for a re-sort only when a new day lands before the last one', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'A'],
      headerKeys: ['date', 'a'],
      dates: ['2026-03-10'],
      columns: [],
      cells: [{ date: '2026-03-05', key: 'a', value: 1 }],
    })
    expect(plan.sortNeeded).toBe(true)
  })

  it('does not create a row just to write blanks', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'A'],
      headerKeys: ['date', 'a'],
      dates: [],
      columns: [],
      cells: [{ date: '2026-03-05', key: 'a', value: '' }],
    })
    expect(plan.appendRows).toEqual([])
    expect(plan.updates).toEqual([])
  })

  it('treats a 0 as data, and the last write to a cell wins', () => {
    const plan = planDailyWrite({
      headerLabels: ['Date', 'A'],
      headerKeys: ['date', 'a'],
      dates: [],
      columns: [],
      cells: [
        { date: '2026-03-05', key: 'a', value: 5 },
        { date: '2026-03-05', key: 'a', value: 0 },
      ],
    })
    expect(plan.appendRows).toEqual([['2026-03-05', 0]])
  })

  it('end to end: a new sub-category option adds columns but keeps old days', () => {
    // The sheet has the item's general column and one old combination.
    const old = columnKey(meal.id, { Amount: 'Some', 'Healthy?': 'Yes' })
    const entries = [entry(meal, '08:00', null, { Amount: 'A lot', 'Healthy?': 'Yes' })]
    const { columns, cells } = dayWritesToCells(
      [{ item: meal, date: DAY, entries }],
      settings,
      [meal.id, old],
    )
    const plan = planDailyWrite({
      headerLabels: ['Date', 'Meal', 'Meal old'],
      headerKeys: ['date', meal.id, old],
      dates: [DAY],
      columns,
      cells,
    })
    // 4 current combinations are new; the old one is kept and gets cleared for this day.
    expect(plan.newColumns).toBe(4)
    const updated = plan.updates.map((u) => u.range)
    expect(updated).toContain(`${T}!D1:G2`)
    expect(plan.updates.some((u) => u.range.startsWith(`${T}!B3`) || u.range.startsWith(`${T}!C3`))).toBe(true)
  })
})
