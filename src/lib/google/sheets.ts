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

// ---- Store ----------------------------------------------------------------

export interface LoadedData {
  items: Item[]
  entries: Entry[]
  settings: Settings
}

interface ValueRange {
  values?: Row[]
}

export class SheetsStore {
  readonly spreadsheetId: string
  private sheetIds: Record<TabName, number>
  /** All writes are serialised so rapid taps can't interleave row lookups and edits. */
  private queue: Promise<unknown> = Promise.resolve()

  private constructor(spreadsheetId: string, sheetIds: Record<TabName, number>) {
    this.spreadsheetId = spreadsheetId
    this.sheetIds = sheetIds
  }

  get url(): string {
    return `https://docs.google.com/spreadsheets/d/${this.spreadsheetId}`
  }

  /** Finds the app's spreadsheet in Drive (or creates it) and makes sure all tabs exist. */
  static async open(): Promise<SheetsStore> {
    const q = `name='${SPREADSHEET_TITLE}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`
    const found = await apiFetch<{ files?: { id: string }[] }>(
      'core',
      `${DRIVE}?${new URLSearchParams({
        q,
        fields: 'files(id)',
        orderBy: 'createdTime',
        pageSize: '1',
      })}`,
    )
    const existingId = found.files?.[0]?.id
    if (existingId) {
      const store = await SheetsStore.attach(existingId)
      return store
    }
    return SheetsStore.create()
  }

  private static async create(): Promise<SheetsStore> {
    const created = await apiFetch<{
      spreadsheetId: string
      sheets: { properties: { sheetId: number; title: TabName } }[]
    }>('core', SHEETS, {
      body: {
        properties: { title: SPREADSHEET_TITLE },
        sheets: (Object.keys(TABS) as TabName[]).map((title) => ({
          properties: { title, gridProperties: { frozenRowCount: 1 } },
        })),
      },
    })
    const store = new SheetsStore(created.spreadsheetId, SheetsStore.idMap(created.sheets))
    await store.writeHeaders(Object.keys(TABS) as TabName[])
    return store
  }

  private static idMap(
    sheets: { properties: { sheetId: number; title: string } }[],
  ): Record<TabName, number> {
    const map = {} as Record<TabName, number>
    for (const s of sheets) {
      if (s.properties.title in TABS) map[s.properties.title as TabName] = s.properties.sheetId
    }
    return map
  }

  private static async attach(spreadsheetId: string): Promise<SheetsStore> {
    const meta = await apiFetch<{ sheets: { properties: { sheetId: number; title: string } }[] }>(
      'core',
      `${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    )
    let map = SheetsStore.idMap(meta.sheets)
    const missing = (Object.keys(TABS) as TabName[]).filter((t) => !(t in map))
    if (missing.length > 0) {
      const res = await apiFetch<{
        replies: { addSheet: { properties: { sheetId: number; title: string } } }[]
      }>('core', `${SHEETS}/${spreadsheetId}:batchUpdate`, {
        body: {
          requests: missing.map((title) => ({
            addSheet: { properties: { title, gridProperties: { frozenRowCount: 1 } } },
          })),
        },
      })
      map = { ...map, ...SheetsStore.idMap(res.replies.map((r) => r.addSheet)) }
    }
    const store = new SheetsStore(spreadsheetId, map)
    // Also refresh Items/Entries headers: columns appended in later versions
    // (categories, choices) have no header in spreadsheets created earlier.
    const headerTabs = new Set<TabName>([...missing, 'Items', 'Entries'])
    await store.writeHeaders([...headerTabs])
    return store
  }

  private async writeHeaders(tabs: TabName[]): Promise<void> {
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
      body: {
        valueInputOption: 'RAW',
        data: tabs.map((t) => ({ range: `${t}!A1:${lastColumn(t)}1`, values: [[...TABS[t]]] })),
      },
    })
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.queue.then(job, job)
    this.queue = run.catch(() => undefined)
    return run
  }

  // ---- Reads ---------------------------------------------------------------

  async load(): Promise<LoadedData> {
    const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' })
    for (const t of Object.keys(TABS) as TabName[]) params.append('ranges', `${t}!A2:${lastColumn(t)}`)
    const res = await apiFetch<{ valueRanges?: ValueRange[] }>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
    )
    const [itemRows, entryRows, settingRows] = (res.valueRanges ?? []).map((v) => v.values ?? [])
    return {
      items: (itemRows ?? []).map(rowToItem).filter((x): x is Item => x !== null),
      entries: (entryRows ?? []).map(rowToEntry).filter((x): x is Entry => x !== null),
      settings: rowsToSettings(settingRows ?? []),
    }
  }

  /** 1-based sheet row for each id in column A (row 1 is the header). */
  private async rowIndex(tab: TabName): Promise<Map<string, number>> {
    const res = await apiFetch<ValueRange>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values/${tab}!A:A?valueRenderOption=UNFORMATTED_VALUE`,
    )
    const map = new Map<string, number>()
    ;(res.values ?? []).forEach((r, i) => {
      const id = str(r[0])
      if (i > 0 && id) map.set(id, i + 1)
    })
    return map
  }

  // ---- Writes --------------------------------------------------------------

  private appendRows(tab: TabName, rows: Row[]): Promise<void> {
    if (rows.length === 0) return Promise.resolve()
    return apiFetch<void>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values/${tab}!A:${lastColumn(tab)}:append?${new URLSearchParams(
        { valueInputOption: 'RAW', insertDataOption: 'INSERT_ROWS' },
      )}`,
      { body: { values: rows } },
    )
  }

  private async deleteRowsById(tab: TabName, ids: Set<string>): Promise<void> {
    if (ids.size === 0) return
    const index = await this.rowIndex(tab)
    const rows = [...ids].map((id) => index.get(id)).filter((r): r is number => r !== undefined)
    await this.deleteRowNumbers(tab, rows)
  }

  private async deleteRowNumbers(tab: TabName, rows: number[]): Promise<void> {
    if (rows.length === 0) return
    // Delete bottom-up so earlier deletions don't shift later row numbers.
    const requests = [...new Set(rows)]
      .sort((a, b) => b - a)
      .map((row) => ({
        deleteDimension: {
          range: {
            sheetId: this.sheetIds[tab],
            dimension: 'ROWS',
            startIndex: row - 1,
            endIndex: row,
          },
        },
      }))
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, { body: { requests } })
  }

  addItem(item: Item): Promise<void> {
    return this.enqueue(() => this.appendRows('Items', [itemToRow(item)]))
  }

  updateItem(item: Item): Promise<void> {
    return this.enqueue(async () => {
      const row = (await this.rowIndex('Items')).get(item.id)
      if (!row) return this.appendRows('Items', [itemToRow(item)])
      await apiFetch(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/Items!A${row}:${lastColumn('Items')}${row}?valueInputOption=RAW`,
        { method: 'PUT', body: { values: [itemToRow(item)] } },
      )
    })
  }

  addItems(items: Item[]): Promise<void> {
    return this.enqueue(() => this.appendRows('Items', items.map(itemToRow)))
  }

  /** Overwrites many items with a single row lookup and a single write. */
  updateItems(items: Item[]): Promise<void> {
    if (items.length === 0) return Promise.resolve()
    return this.enqueue(async () => {
      const index = await this.rowIndex('Items')
      const toAppend: Row[] = []
      const updates: { range: string; values: Row[] }[] = []
      for (const item of items) {
        const row = index.get(item.id)
        if (row) {
          updates.push({
            range: `Items!A${row}:${lastColumn('Items')}${row}`,
            values: [itemToRow(item)],
          })
        } else {
          toAppend.push(itemToRow(item))
        }
      }
      if (updates.length > 0) {
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
          body: { valueInputOption: 'RAW', data: updates },
        })
      }
      await this.appendRows('Items', toAppend)
    })
  }

  /** Removes the item and every entry that belongs to it. */
  deleteItem(itemId: string): Promise<void> {
    return this.enqueue(async () => {
      const entryRes = await apiFetch<ValueRange>(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/Entries!A:B?valueRenderOption=UNFORMATTED_VALUE`,
      )
      const entryRows: number[] = []
      ;(entryRes.values ?? []).forEach((r, i) => {
        if (i > 0 && str(r[1]) === itemId) entryRows.push(i + 1)
      })
      await this.deleteRowNumbers('Entries', entryRows)
      await this.deleteRowsById('Items', new Set([itemId]))
    })
  }

  addEntries(entries: Entry[]): Promise<void> {
    return this.enqueue(() => this.appendRows('Entries', entries.map(entryToRow)))
  }

  updateEntry(entry: Entry): Promise<void> {
    return this.enqueue(async () => {
      const row = (await this.rowIndex('Entries')).get(entry.id)
      if (!row) return this.appendRows('Entries', [entryToRow(entry)])
      await apiFetch(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/Entries!A${row}:${lastColumn('Entries')}${row}?valueInputOption=RAW`,
        { method: 'PUT', body: { values: [entryToRow(entry)] } },
      )
    })
  }

  deleteEntries(ids: string[]): Promise<void> {
    return this.enqueue(() => this.deleteRowsById('Entries', new Set(ids)))
  }

  /** Inserts or overwrites entries by id (used by Google Health sync). */
  upsertEntries(entries: Entry[]): Promise<void> {
    if (entries.length === 0) return Promise.resolve()
    return this.enqueue(async () => {
      const index = await this.rowIndex('Entries')
      const toAppend: Row[] = []
      const updates: { range: string; values: Row[] }[] = []
      for (const e of entries) {
        const row = index.get(e.id)
        if (row) {
          updates.push({
            range: `Entries!A${row}:${lastColumn('Entries')}${row}`,
            values: [entryToRow(e)],
          })
        } else {
          toAppend.push(entryToRow(e))
        }
      }
      if (updates.length > 0) {
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
          body: { valueInputOption: 'RAW', data: updates },
        })
      }
      await this.appendRows('Entries', toAppend)
    })
  }

  saveSettings(settings: Settings): Promise<void> {
    return this.enqueue(async () => {
      await apiFetch(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/Settings!A2:B3?valueInputOption=RAW`,
        { method: 'PUT', body: { values: settingsToRows(settings) } },
      )
    })
  }
}
