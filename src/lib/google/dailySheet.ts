import type { Entry, Item, Settings } from '../../types'
import { latestDayValue, timeWeightedDayValue } from '../aggregate'
import { permutationsOf } from '../categories'
import { addDays, combineDateAndTime, dayRange, timeInputValue, todayKey } from '../dates'
import { healthEntryId, healthEntryTimestamp } from './health'

/**
 * The `Daily` tab: one row per calendar day, one column per item.
 *
 *   row 1  readable headers (rewritten when an item is renamed)
 *   row 2  machine keys (hidden): `date`, `<itemId>`, `<itemId>@last`,
 *          `<itemId>#[["Amount","A lot"],...]` for one combination of sub-categories
 *   row 3+ one day each, `YYYY-MM-DD` in column A
 *
 * Keys, not column positions, identify columns, so the sheet survives being
 * reordered. Items with sub-categories get a general column (the item as a whole)
 * plus one column per full combination of options. Cell contents:
 *   yes/no     1
 *   timestamp  comma-separated local times, "08:15, 13:40"
 *   value      the time-weighted value of the day (health: the daily value)
 * and every time-weighted (manual value) column has a `@last` companion holding
 * the ISO instant of its latest reading. Together they are all that is needed to
 * fold in the next reading: the old average is weighted by the time up to that
 * instant, the new reading by the time since.
 *
 * Only a day's aggregate is stored, so value items keep one synthetic entry per
 * column and day (see `normalizeDay`) instead of every individual reading.
 */

export type Cell = string | number | boolean | null | undefined
export type Choices = Record<string, string>
export type ColumnKind = 'main' | 'last'

export const DAILY_TAB = 'Daily'
/** What row 2's first cell says. Older sheets said "date" (see DATE_KEY); migration 1 renames it. */
export const KEY_LABEL = 'Key'
export const DATE_KEY = 'date'
export const DATE_LABEL = 'Date'
const LAST_SUFFIX = '@last'

export interface ColumnDef {
  itemId: string
  /** null is the item as a whole. */
  choices: Choices | null
  kind: ColumnKind
}

export interface DailyColumn {
  key: string
  label: string
}

/** Everything one item has on one day, after a change. */
export interface DayWrite {
  item: Item
  date: string
  entries: Entry[]
}

export interface CellWrite {
  date: string
  key: string
  value: Cell
}

/** Optional starting data for a new item: this value on every day from `from` until yesterday. */
export interface HistoryFill {
  from: string
  value: number
}

/** Longest history a new item can be filled with, to keep one write reasonable. */
export const MAX_HISTORY_DAYS = 366

const str = (c: Cell): string => (c === undefined || c === null ? '' : String(c))
const isBlank = (c: Cell): boolean => c === undefined || c === null || c === ''

export function toNumber(c: Cell): number | null {
  if (typeof c === 'boolean' || isBlank(c)) return null
  const n = typeof c === 'number' ? c : Number(c)
  return Number.isFinite(n) ? n : null
}

function isYes(c: Cell): boolean {
  if (typeof c === 'boolean') return c
  if (typeof c === 'number') return c !== 0
  return ['1', 'true', 'yes', 'y'].includes(str(c).trim().toLowerCase())
}

// ---- Column keys and labels ------------------------------------------------

const sortedPairs = (c: Choices): [string, string][] =>
  Object.entries(c).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

/** Same combination, whatever order the keys were written in. */
const choicesId = (c: Choices): string => JSON.stringify(sortedPairs(c))

export function columnKey(itemId: string, choices: Choices | null, kind: ColumnKind = 'main'): string {
  const combo = choices === null ? '' : `#${choicesId(choices)}`
  return `${itemId}${combo}${kind === 'last' ? LAST_SUFFIX : ''}`
}

export function parseColumnKey(key: string): ColumnDef | null {
  let rest = key.trim()
  if (rest === '' || rest === DATE_KEY || rest === KEY_LABEL) return null
  let kind: ColumnKind = 'main'
  if (rest.endsWith(LAST_SUFFIX)) {
    kind = 'last'
    rest = rest.slice(0, -LAST_SUFFIX.length)
  }
  const hash = rest.indexOf('#')
  const itemId = hash === -1 ? rest : rest.slice(0, hash)
  if (itemId === '') return null
  if (hash === -1) return { itemId, choices: null, kind }
  try {
    const raw: unknown = JSON.parse(rest.slice(hash + 1))
    if (!Array.isArray(raw)) return null
    const choices: Choices = {}
    for (const pair of raw) {
      if (!Array.isArray(pair) || typeof pair[0] !== 'string' || typeof pair[1] !== 'string') {
        return null
      }
      choices[pair[0]] = pair[1]
    }
    return { itemId, choices, kind }
  } catch {
    return null
  }
}

export function columnLabel(itemName: string, def: ColumnDef): string {
  const parts = [itemName]
  if (def.choices) for (const [category, option] of sortedPairs(def.choices)) parts.push(`${category}: ${option}`)
  if (def.kind === 'last') parts.push('last scored')
  return parts.join(' · ')
}

/** Manual value items are time-weighted through the day, so they track when they were last scored. */
export const isTimeWeighted = (item: Item): boolean => item.type === 'value' && item.source === 'manual'

const defKey = (d: ColumnDef): string => columnKey(d.itemId, d.choices, d.kind)

function defsFor(item: Item, combos: (Choices | null)[]): ColumnDef[] {
  return combos.flatMap((choices) => [
    { itemId: item.id, choices, kind: 'main' as const },
    ...(isTimeWeighted(item) ? [{ itemId: item.id, choices, kind: 'last' as const }] : []),
  ])
}

/** The columns an item should have: the whole, then every combination of its sub-categories. */
export function plannedColumns(item: Item): ColumnDef[] {
  return defsFor(item, [null, ...permutationsOf(item.categories)])
}

const entryChoices = (e: Entry): Choices | null =>
  Object.keys(e.choices).length > 0 ? e.choices : null

/**
 * Every column to maintain for an item: the planned ones, any the sheet already
 * has (e.g. for an option that was renamed, so old days stay put) and any that
 * the given entries need.
 */
export function itemColumns(item: Item, entries: Entry[], existingKeys: string[]): ColumnDef[] {
  const out = new Map<string, ColumnDef>()
  const add = (d: ColumnDef) => {
    if (!out.has(defKey(d))) out.set(defKey(d), d)
  }
  plannedColumns(item).forEach(add)
  for (const key of existingKeys) {
    const d = parseColumnKey(key)
    if (d && d.itemId === item.id) add(d)
  }
  for (const e of entries) {
    const choices = entryChoices(e)
    if (choices) defsFor(item, [choices]).forEach(add)
  }
  return [...out.values()]
}

export function dailyColumns(item: Item, defs: ColumnDef[]): DailyColumn[] {
  return defs.map((d) => ({ key: defKey(d), label: columnLabel(item.name, d) }))
}

// ---- Times -----------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0')

/** "08:15" (24 h, local) from "8:15", "8:15 PM", "08:15:30". */
export function parseClock(text: string): string | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?\s*$/i.exec(text)
  if (!m) return null
  let h = Number(m[1])
  const min = Number(m[2])
  const meridiem = m[3]?.toLowerCase()
  if (meridiem) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (meridiem === 'pm' ? 12 : 0)
  }
  if (h > 23 || min > 59) return null
  return `${pad(h)}:${pad(min)}`
}

/** Times typed into the sheet by hand may have been turned into a fraction of a day. */
function clockFromFraction(n: number): string | null {
  if (n < 0 || n >= 1) return null
  const total = Math.round(n * 1440) % 1440
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`
}

export function parseTimes(cell: Cell): string[] {
  if (typeof cell === 'number') {
    const t = clockFromFraction(cell)
    return t ? [t] : []
  }
  if (typeof cell !== 'string') return []
  return cell
    .split(/[,;]/)
    .map(parseClock)
    .filter((t): t is string => t !== null)
}

const byTime = (a: Entry, b: Entry) => Date.parse(a.timestamp) - Date.parse(b.timestamp)

function timesCell(entries: Entry[]): string {
  return [...entries]
    .sort(byTime)
    .map((e) => timeInputValue(new Date(e.timestamp)))
    .join(', ')
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6

// ---- Entries -> cells ------------------------------------------------------

function mainCell(item: Item, entries: Entry[], date: string, settings: Settings): Cell {
  if (entries.length === 0) return ''
  switch (item.type) {
    case 'boolean':
      return entries.some((e) => (e.value ?? 1) > 0) ? 1 : 0
    case 'timestamp':
      return timesCell(entries)
    case 'value': {
      const v =
        item.aggregation === 'latest'
          ? latestDayValue(entries)
          : timeWeightedDayValue(entries, date, settings.dayStartHour)
      return v === null ? '' : round6(v)
    }
  }
}

function lastCell(entries: Entry[]): Cell {
  let latest = -Infinity
  for (const e of entries) {
    const t = Date.parse(e.timestamp)
    if (e.value !== null && Number.isFinite(t) && t > latest) latest = t
  }
  return Number.isFinite(latest) ? new Date(latest).toISOString() : ''
}

/**
 * The cell for each column, from one item's entries on one day. Columns that end
 * up with no entries are written blank, which clears a cell whose entry was deleted.
 */
export function dayCells(
  item: Item,
  entries: Entry[],
  date: string,
  settings: Settings,
  defs: ColumnDef[],
): CellWrite[] {
  const own = entries.filter((e) => e.itemId === item.id && e.date === date)
  return defs.map((def) => {
    const subset =
      def.choices === null
        ? own
        : own.filter((e) => {
            const c = entryChoices(e)
            return c !== null && choicesId(c) === choicesId(def.choices as Choices)
          })
    const value = def.kind === 'last' ? lastCell(subset) : mainCell(item, subset, date, settings)
    return { date, key: defKey(def), value }
  })
}

// ---- Cells -> entries ------------------------------------------------------

function parseInstant(cell: Cell): string | null {
  if (typeof cell !== 'string') return null
  const t = Date.parse(cell)
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

function buildEntries(
  item: Item,
  date: string,
  choices: Choices,
  main: Cell,
  last: Cell,
  idBase: string,
): Entry[] {
  const base = { itemId: item.id, date, choices }
  switch (item.type) {
    case 'boolean':
      if (isYes(main)) {
        return [{ ...base, id: `${idBase}:0`, timestamp: healthEntryTimestamp(date), value: 1 }]
      }
      if (toNumber(main) === 0) {
        return [{ ...base, id: `${idBase}:0`, timestamp: healthEntryTimestamp(date), value: 0 }]
      }
      return []
    case 'timestamp':
      return parseTimes(main).map((t, i) => ({
        ...base,
        id: `${idBase}:${i}`,
        timestamp: combineDateAndTime(date, t).toISOString(),
        value: null,
      }))
    case 'value': {
      const value = toNumber(main)
      if (value === null) return []
      // Health values are daily, and keep the id the sync uses so re-syncing upserts.
      if (item.source === 'health') {
        return [
          { ...base, id: healthEntryId(item.id, date), timestamp: healthEntryTimestamp(date), value },
        ]
      }
      // Without a "last scored" instant (typed by hand, or filled-in history) noon is neutral.
      const timestamp = parseInstant(last) ?? healthEntryTimestamp(date)
      return [{ ...base, id: `${idBase}:0`, timestamp, value }]
    }
  }
}

/**
 * Rebuilds an item's entries for one day from its cells (keyed by column key).
 *
 * Sub-category columns are the source of truth for entries that have choices.
 * The general column only supplies what they cannot: entries with no choices,
 * such as ones logged before the item had sub-categories. Those are whatever
 * the general column holds beyond the combination columns (timestamps), or the
 * whole value when no combination column has one. A day that mixes both for a
 * value item keeps only the combination columns' readings.
 */
export function entriesFromDay(item: Item, date: string, cells: ReadonlyMap<string, Cell>): Entry[] {
  const out: Entry[] = []
  const leafTimes = new Map<string, number>()

  for (const key of cells.keys()) {
    const def = parseColumnKey(key)
    if (!def || def.itemId !== item.id || def.kind !== 'main' || def.choices === null) continue
    const idBase = `${item.id}:${date}:${choicesId(def.choices)}`
    const last = cells.get(columnKey(item.id, def.choices, 'last'))
    const main = cells.get(key)
    out.push(...buildEntries(item, date, def.choices, main, last, idBase))
    if (item.type === 'timestamp') {
      for (const t of parseTimes(main)) leafTimes.set(t, (leafTimes.get(t) ?? 0) + 1)
    }
  }

  const general = cells.get(columnKey(item.id, null, 'main'))
  const generalLast = cells.get(columnKey(item.id, null, 'last'))
  const idBase = `${item.id}:${date}:-`
  if (item.type === 'timestamp') {
    const leftover: string[] = []
    for (const t of parseTimes(general)) {
      const used = leafTimes.get(t) ?? 0
      if (used > 0) leafTimes.set(t, used - 1)
      else leftover.push(t)
    }
    out.push(...buildEntries(item, date, {}, leftover.join(', '), undefined, idBase))
  } else if (out.length === 0) {
    out.push(...buildEntries(item, date, {}, general, generalLast, idBase))
  }
  return out
}

/**
 * What an item's entries on one day look like once saved to the sheet and read
 * back. The app keeps this form in memory so it never disagrees with the sheet:
 * a value item's readings collapse into one per column, and times lose seconds.
 */
export function normalizeDay(item: Item, entries: Entry[], date: string, settings: Settings): Entry[] {
  const defs = itemColumns(item, entries, [])
  const cells = new Map(dayCells(item, entries, date, settings, defs).map((c) => [c.key, c.value]))
  return entriesFromDay(item, date, cells)
}

const dayId = (itemId: string, date: string) => `${itemId}|${date}`

/**
 * Applies `touched` (item id, date) pairs to a new entry list: those days are
 * replaced by their normalised form. Returns the final list and the days to save.
 */
export function normalizeDays(
  items: Item[],
  entries: Entry[],
  touched: Iterable<[itemId: string, date: string]>,
  settings: Settings,
): { entries: Entry[]; days: DayWrite[] } {
  const wanted = new Map<string, [string, string]>()
  for (const [itemId, date] of touched) wanted.set(dayId(itemId, date), [itemId, date])

  const rest: Entry[] = []
  const buckets = new Map<string, Entry[]>()
  for (const e of entries) {
    const id = dayId(e.itemId, e.date)
    if (!wanted.has(id)) {
      rest.push(e)
      continue
    }
    const list = buckets.get(id)
    if (list) list.push(e)
    else buckets.set(id, [e])
  }

  const byId = new Map(items.map((i) => [i.id, i]))
  const days: DayWrite[] = []
  for (const [id, [itemId, date]] of wanted) {
    const item = byId.get(itemId)
    if (!item) continue
    const normalized = normalizeDay(item, buckets.get(id) ?? [], date, settings)
    rest.push(...normalized)
    days.push({ item, date, entries: normalized })
  }
  return { entries: rest, days }
}

/** Groups loose entries into per-item, per-day writes (used to migrate the old Entries tab). */
export function daysFromEntries(items: Item[], entries: Entry[]): DayWrite[] {
  const byId = new Map(items.map((i) => [i.id, i]))
  const groups = new Map<string, DayWrite>()
  for (const e of entries) {
    const item = byId.get(e.itemId)
    if (!item) continue
    const id = dayId(e.itemId, e.date)
    const g = groups.get(id)
    if (g) g.entries.push(e)
    else groups.set(id, { item, date: e.date, entries: [e] })
  }
  return [...groups.values()]
}

/** The columns and cells to write for a set of days, given the keys the sheet already has. */
export function dayWritesToCells(
  days: DayWrite[],
  settings: Settings,
  existingKeys: string[],
): { columns: DailyColumn[]; cells: CellWrite[] } {
  const columns = new Map<string, DailyColumn>()
  const cells: CellWrite[] = []
  for (const day of days) {
    const defs = itemColumns(day.item, day.entries, existingKeys)
    for (const c of dailyColumns(day.item, defs)) columns.set(c.key, c)
    cells.push(...dayCells(day.item, day.entries, day.date, settings, defs))
  }
  return { columns: [...columns.values()], cells }
}

// ---- History for a new item ------------------------------------------------

/** The days a history fill covers: `from` through yesterday, capped at a year. */
export function historyDates(fill: HistoryFill, today: string): string[] {
  return dayRange(fill.from, addDays(today, -1)).slice(-MAX_HISTORY_DAYS)
}

/** Writes the fill into the item's general column only (sub-category columns stay blank). */
export function historyCells(item: Item, fill: HistoryFill, today: string): CellWrite[] {
  const key = columnKey(item.id, null, 'main')
  return historyDates(fill, today).map((date) => ({ date, key, value: fill.value }))
}

/** In-memory entries for a fill. A "no" on a yes/no item is just an absent entry. */
export function historyEntries(item: Item, fill: HistoryFill, today: string): Entry[] {
  if (item.type !== 'value') return []
  const key = columnKey(item.id, null, 'main')
  return historyDates(fill, today).flatMap((date) =>
    entriesFromDay(item, date, new Map([[key, fill.value]])),
  )
}

// ---- Reading the whole tab -------------------------------------------------

/** A date cell is text, unless Sheets turned something typed by hand into a serial number. */
export function parseDateCell(cell: Cell): string | null {
  if (typeof cell === 'string') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(cell.trim())
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null
  }
  if (typeof cell === 'number' && Number.isFinite(cell)) {
    // Serial 25569 is 1970-01-01.
    return new Date(Math.round((cell - 25569) * 86_400_000)).toISOString().slice(0, 10)
  }
  return null
}

/** All entries on the tab. `keyRow` is row 2, `dataRows` the rows below it. */
export function entriesFromSheet(
  items: Item[],
  keyRow: Cell[],
  dataRows: Cell[][],
  today = todayKey(),
): Entry[] {
  const columnsByItem = new Map<string, { key: string; col: number }[]>()
  keyRow.forEach((cell, col) => {
    const key = str(cell)
    const def = parseColumnKey(key)
    if (!def) return
    const list = columnsByItem.get(def.itemId)
    if (list) list.push({ key, col })
    else columnsByItem.set(def.itemId, [{ key, col }])
  })

  const out: Entry[] = []
  const seen = new Set<string>()
  for (const row of dataRows) {
    const date = parseDateCell(row[0])
    // Future days do not exist yet: a row typed or pasted ahead of time is ignored.
    if (!date || date > today) continue
    // A duplicated day (copy/paste in the sheet) must not double its entries.
    if (seen.has(date)) continue
    seen.add(date)
    for (const item of items) {
      const cols = columnsByItem.get(item.id)
      if (!cols) continue
      const cells = new Map<string, Cell>()
      for (const { key, col } of cols) if (!isBlank(row[col])) cells.set(key, row[col])
      if (cells.size > 0) out.push(...entriesFromDay(item, date, cells))
    }
  }
  return out
}

// ---- Planning a write ------------------------------------------------------

export function colLetter(index: number): string {
  let n = index + 1
  let s = ''
  while (n > 0) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

export interface RangeWrite {
  range: string
  values: Cell[][]
}

export interface PlanInput {
  /** Row 1 and row 2 as read from the sheet (possibly empty). */
  headerLabels: Cell[]
  headerKeys: Cell[]
  /** Column A from row 3: entry i is on sheet row i + 3. '' where not a date. */
  dates: string[]
  /** Columns that must exist. */
  columns: DailyColumn[]
  cells: CellWrite[]
  /** Latest day a row may be created for; defaults to today. */
  today?: string
}

export interface DailyPlan {
  /** Columns the sheet needs after this write (grow the grid to at least this). */
  width: number
  newColumns: number
  /** Header labels/keys; in-place cell updates for days that already have a row. */
  updates: RangeWrite[]
  /** Rows for days that don't have one yet, in date order. */
  appendRows: Cell[][]
  /** New rows landed before the last day, so the tab needs re-sorting. */
  sortNeeded: boolean
}

/**
 * Works out what to write without touching the network: new columns go at the
 * end (prior days stay blank), existing days are updated cell by cell, and
 * days without a row get one. Writes that would only create an empty row are dropped.
 */
export function planDailyWrite(input: PlanInput): DailyPlan {
  const { headerLabels, headerKeys, dates, columns, cells } = input
  const today = input.today ?? todayKey()
  const colOf = new Map<string, number>()
  headerKeys.forEach((cell, i) => {
    const key = str(cell)
    if (key && !colOf.has(key)) colOf.set(key, i)
  })

  const updates: RangeWrite[] = []
  const width = Math.max(headerLabels.length, headerKeys.length, 1)
  if (str(headerKeys[0]) === '') {
    updates.push({ range: `${DAILY_TAB}!A1:A2`, values: [[DATE_LABEL], [KEY_LABEL]] })
    colOf.set(KEY_LABEL, 0)
  }

  const fresh: DailyColumn[] = []
  const wanted = new Set<string>()
  for (const column of columns) {
    if (wanted.has(column.key)) continue
    wanted.add(column.key)
    const existing = colOf.get(column.key)
    if (existing === undefined) {
      colOf.set(column.key, width + fresh.length)
      fresh.push(column)
    } else if (str(headerLabels[existing]) !== column.label) {
      updates.push({ range: `${DAILY_TAB}!${colLetter(existing)}1`, values: [[column.label]] })
    }
  }
  if (fresh.length > 0) {
    const first = colLetter(width)
    const last = colLetter(width + fresh.length - 1)
    updates.push({
      range: `${DAILY_TAB}!${first}1:${last}2`,
      values: [fresh.map((c) => c.label), fresh.map((c) => c.key)],
    })
  }

  // Later writes to the same cell win.
  const byDate = new Map<string, Map<number, Cell>>()
  for (const c of cells) {
    const col = colOf.get(c.key)
    if (col === undefined) continue
    let row = byDate.get(c.date)
    if (!row) byDate.set(c.date, (row = new Map()))
    row.set(col, c.value ?? '')
  }

  const rowOf = new Map<string, number>()
  dates.forEach((d, i) => {
    if (d && !rowOf.has(d)) rowOf.set(d, i + 3)
  })

  const cellUpdates: { row: number; col: number; value: Cell }[] = []
  const newDays: string[] = []
  for (const [date, row] of byDate) {
    const sheetRow = rowOf.get(date)
    if (sheetRow !== undefined) {
      for (const [col, value] of row) cellUpdates.push({ row: sheetRow, col, value })
    } else if (date <= today && [...row.values()].some((v) => !isBlank(v))) {
      // Never create a row for a future day.
      newDays.push(date)
    }
  }

  cellUpdates.sort((a, b) => a.row - b.row || a.col - b.col)
  for (let i = 0; i < cellUpdates.length; ) {
    let j = i
    while (
      j + 1 < cellUpdates.length &&
      cellUpdates[j + 1].row === cellUpdates[i].row &&
      cellUpdates[j + 1].col === cellUpdates[j].col + 1
    ) {
      j++
    }
    const { row } = cellUpdates[i]
    updates.push({
      range: `${DAILY_TAB}!${colLetter(cellUpdates[i].col)}${row}:${colLetter(cellUpdates[j].col)}${row}`,
      values: [cellUpdates.slice(i, j + 1).map((c) => c.value)],
    })
    i = j + 1
  }

  newDays.sort()
  const appendRows = newDays.map((date) => {
    const row = byDate.get(date) as Map<number, Cell>
    const out: Cell[] = new Array<Cell>(Math.max(...row.keys()) + 1).fill('')
    out[0] = date
    for (const [col, value] of row) out[col] = value
    return out
  })

  const lastExisting = [...rowOf.keys()].sort().pop()
  return {
    width: width + fresh.length,
    newColumns: fresh.length,
    updates,
    appendRows,
    sortNeeded: lastExisting !== undefined && newDays.length > 0 && newDays[0] < lastExisting,
  }
}
