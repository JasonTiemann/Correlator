import type { Entry, Item, ItemSource, ItemType, Settings } from '../../types'
import { DEFAULT_SETTINGS } from '../../types'
import {
  parseCategories,
  parseChoices,
  serializeCategories,
  serializeChoices,
} from '../categories'
import { apiFetch } from './http'

export const SPREADSHEET_TITLE = 'Correlator Data'

const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets'
const DRIVE = 'https://www.googleapis.com/drive/v3/files'

export const ITEM_HEADERS = [
  'id',
  'name',
  'type',
  'unit',
  'min',
  'max',
  'source',
  'healthKey',
  'enabled',
  'createdAt',
  'categories',
] as const
export const ENTRY_HEADERS = ['id', 'itemId', 'timestamp', 'date', 'value', 'choices'] as const
export const SETTINGS_HEADERS = ['key', 'value'] as const

type Cell = string | number | boolean | null | undefined
type Row = Cell[]

const TABS = {
  Items: ITEM_HEADERS,
  Entries: ENTRY_HEADERS,
  Settings: SETTINGS_HEADERS,
} as const
type TabName = keyof typeof TABS

const lastColumn = (tab: TabName) => String.fromCharCode(64 + TABS[tab].length)

// ---- Row <-> object mapping (pure, unit tested) ---------------------------

const str = (c: Cell): string => (c === undefined || c === null ? '' : String(c))

const num = (c: Cell): number | null => {
  if (c === undefined || c === null || c === '') return null
  const n = typeof c === 'number' ? c : Number(c)
  return Number.isFinite(n) ? n : null
}

const bool = (c: Cell): boolean => {
  if (typeof c === 'boolean') return c
  return str(c).trim().toUpperCase() === 'TRUE'
}

const ITEM_TYPES: ItemType[] = ['boolean', 'timestamp', 'value']

export function itemToRow(i: Item): Row {
  return [
    i.id,
    i.name,
    i.type,
    i.unit,
    i.min ?? '',
    i.max ?? '',
    i.source,
    i.healthKey,
    i.enabled,
    i.createdAt,
    serializeCategories(i.categories),
  ]
}

export function rowToItem(r: Row): Item | null {
  const id = str(r[0])
  const rawType = str(r[2])
  // Spreadsheets created before percent was merged into value still say "percent".
  // Their entries are already 0-100, so they become a 0-100 "%" value item.
  const legacyPercent = rawType === 'percent'
  const type = (legacyPercent ? 'value' : rawType) as ItemType
  if (!id || !ITEM_TYPES.includes(type)) return null
  return {
    id,
    name: str(r[1]),
    type,
    unit: str(r[3]) || (legacyPercent ? '%' : ''),
    min: num(r[4]) ?? (legacyPercent ? 0 : null),
    max: num(r[5]) ?? (legacyPercent ? 100 : null),
    source: (str(r[6]) === 'health' ? 'health' : 'manual') as ItemSource,
    healthKey: str(r[7]),
    enabled: r[8] === undefined || r[8] === '' ? true : bool(r[8]),
    createdAt: str(r[9]),
    categories: parseCategories(r[10]),
  }
}

export function entryToRow(e: Entry): Row {
  return [e.id, e.itemId, e.timestamp, e.date, e.value ?? '', serializeChoices(e.choices)]
}

export function rowToEntry(r: Row): Entry | null {
  const id = str(r[0])
  const itemId = str(r[1])
  const timestamp = str(r[2])
  const date = str(r[3])
  if (!id || !itemId || !date) return null
  return { id, itemId, timestamp, date, value: num(r[4]), choices: parseChoices(r[5]) }
}

export function settingsToRows(s: Settings): Row[] {
  return [
    ['dayStartHour', s.dayStartHour],
    ['healthSyncDays', s.healthSyncDays],
  ]
}

export function rowsToSettings(rows: Row[]): Settings {
  const map = new Map(rows.map((r) => [str(r[0]), r[1]]))
  const hour = num(map.get('dayStartHour'))
  const days = num(map.get('healthSyncDays'))
  return {
    dayStartHour:
      hour !== null && hour >= 0 && hour <= 23 ? Math.floor(hour) : DEFAULT_SETTINGS.dayStartHour,
    healthSyncDays:
      days !== null && days >= 1 && days <= 365
        ? Math.floor(days)
        : DEFAULT_SETTINGS.healthSyncDays,
  }
}

