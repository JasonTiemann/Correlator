import type {
  CorrelationRole,
  DisallowedCorrelation,
  Entry,
  Item,
  ItemSchedule,
  ItemSource,
  ItemType,
  Settings,
  ValueAggregation,
} from '../../types'
import { DEFAULT_SETTINGS } from '../../types'
import { parseCategories, parseChoices, serializeCategories } from '../categories'
import { todayKey } from '../dates'
import {
  DAILY_TAB,
  DATE_LABEL,
  KEY_LABEL,
  colLetter,
  dailyColumns,
  dayWritesToCells,
  daysFromEntries,
  entriesFromSheet,
  historyCells,
  itemColumns,
  parseColumnKey,
  parseDateCell,
  planDailyWrite,
  type Cell,
  type CellWrite,
  type DailyColumn,
  type DayWrite,
  type HistoryFill,
} from './dailySheet'
import { apiFetch } from './http'
import {
  SCHEMA_VERSION,
  VERSION_LABEL_RANGE,
  VERSION_RANGE,
  parseVersion,
  runMigrations,
  type MigrationApi,
} from './migrations'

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
  'role',
  'aggregation',
  'schedule',
] as const
export const SETTINGS_HEADERS = ['key', 'value'] as const

/** The pre-`Daily` layout: one row per entry. Only read, once, to migrate it. */
const LEGACY_ENTRIES_TAB = 'Entries'
const LEGACY_ENTRY_COLUMNS = 6

type Row = Cell[]

const TAB_NAMES = ['Items', 'Daily', 'Settings'] as const
type TabName = (typeof TAB_NAMES)[number]

const FIXED_HEADERS = { Items: ITEM_HEADERS, Settings: SETTINGS_HEADERS } as const

const lastColumn = (tab: keyof typeof FIXED_HEADERS) => colLetter(FIXED_HEADERS[tab].length - 1)

const ITEMS_RANGE = `Items!A:${lastColumn('Items')}`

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

function serializeSchedule(s: ItemSchedule): string {
  const clean: Record<string, number> = {}
  for (let d = 0; d <= 6; d++) {
    const v = s[d]
    if (typeof v === 'number' && Number.isFinite(v)) clean[String(d)] = v
  }
  return Object.keys(clean).length === 0 ? '' : JSON.stringify(clean)
}

function parseSchedule(cell: Cell): ItemSchedule {
  const raw = str(cell).trim()
  if (!raw) return {}
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: ItemSchedule = {}
    for (let d = 0; d <= 6; d++) {
      const v = (parsed as Record<string, unknown>)[String(d)]
      if (typeof v === 'number' && Number.isFinite(v)) out[d] = v
    }
    return out
  } catch {
    return {}
  }
}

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
    i.role,
    i.aggregation,
    serializeSchedule(i.schedule),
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
  const rawRole = str(r[11])
  const role: CorrelationRole = rawRole === 'cause' || rawRole === 'effect' ? rawRole : 'either'
  const rawAgg = str(r[12])
  const aggregation: ValueAggregation = rawAgg === 'latest' ? 'latest' : 'timeWeighted'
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
    role,
    aggregation,
    schedule: parseSchedule(r[13]),
  }
}

/** Reads a row of the legacy `Entries` tab (id, itemId, timestamp, date, value, choices). */
export function rowToEntry(r: Row): Entry | null {
  const id = str(r[0])
  const itemId = str(r[1])
  const timestamp = str(r[2])
  const date = str(r[3])
  if (!id || !itemId || !date) return null
  return { id, itemId, timestamp, date, value: num(r[4]), choices: parseChoices(r[5]) }
}

function parseDisallowedCorrelations(cell: Cell): DisallowedCorrelation[] {
  const rawText = str(cell).trim()
  if (!rawText) return []
  try {
    const parsed: unknown = JSON.parse(rawText)
    if (!Array.isArray(parsed)) return []
    const out: DisallowedCorrelation[] = []
    for (const entry of parsed) {
      if (
        typeof entry === 'object' &&
        entry !== null &&
        !Array.isArray(entry) &&
        typeof (entry as Record<string, unknown>).pairKey === 'string' &&
        typeof (entry as Record<string, unknown>).labelA === 'string' &&
        typeof (entry as Record<string, unknown>).labelB === 'string'
      ) {
        const rec = entry as Record<string, string>
        if (rec.pairKey) out.push({ pairKey: rec.pairKey, labelA: rec.labelA, labelB: rec.labelB })
      }
    }
    return out
  } catch {
    return []
  }
}

export function settingsToRows(s: Settings): Row[] {
  return [
    ['dayStartHour', s.dayStartHour],
    ['healthSyncDays', s.healthSyncDays],
    ['disallowedCorrelations', JSON.stringify(s.disallowedCorrelations)],
    ['unitSystem', s.unitSystem],
    ['reminderEnabled', s.reminderEnabled],
    ['reminderTime', s.reminderTime],
  ]
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

export function rowsToSettings(rows: Row[]): Settings {
  const map = new Map(rows.map((r) => [str(r[0]), r[1]]))
  const hour = num(map.get('dayStartHour'))
  const days = num(map.get('healthSyncDays'))
  const rawUnit = str(map.get('unitSystem'))
  const rawReminderEnabled = map.get('reminderEnabled')
  const rawReminderTime = str(map.get('reminderTime')).trim()
  return {
    dayStartHour:
      hour !== null && hour >= 0 && hour <= 23 ? Math.floor(hour) : DEFAULT_SETTINGS.dayStartHour,
    healthSyncDays:
      days !== null && days >= 1 && days <= 365
        ? Math.floor(days)
        : DEFAULT_SETTINGS.healthSyncDays,
    disallowedCorrelations: parseDisallowedCorrelations(map.get('disallowedCorrelations')),
    unitSystem: rawUnit === 'imperial' ? 'imperial' : DEFAULT_SETTINGS.unitSystem,
    reminderEnabled:
      rawReminderEnabled === undefined || rawReminderEnabled === ''
        ? DEFAULT_SETTINGS.reminderEnabled
        : bool(rawReminderEnabled),
    reminderTime: TIME_RE.test(rawReminderTime) ? rawReminderTime : DEFAULT_SETTINGS.reminderTime,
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

interface SheetProps {
  sheetId: number
  title: string
  gridProperties?: { columnCount?: number }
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
      sheets: { properties: SheetProps }[]
    }>('core', SHEETS, {
      body: {
        properties: { title: SPREADSHEET_TITLE },
        sheets: TAB_NAMES.map((title) => ({
          properties: {
            title,
            gridProperties:
              title === 'Daily'
                ? { frozenRowCount: 1, frozenColumnCount: 1 }
                : { frozenRowCount: 1 },
          },
        })),
      },
    })
    const store = new SheetsStore(created.spreadsheetId, SheetsStore.idMap(created.sheets))
    await store.writeHeaders(['Items', 'Settings'])
    await store.setUpDaily()
    await store.saveSchemaVersion(SCHEMA_VERSION)
    return store
  }

  private async saveSchemaVersion(version: number): Promise<void> {
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
      body: {
        valueInputOption: 'RAW',
        data: [
          { range: VERSION_LABEL_RANGE, values: [['schemaVersion']] },
          { range: VERSION_RANGE, values: [[version]] },
        ],
      },
    })
  }

  /** Brings an older spreadsheet's structure up to this app's version, one patch at a time. */
  private async migrateSchema(): Promise<void> {
    const api: MigrationApi = {
      deleteColumns: async (tab, indexes) => {
        const requests = [...new Set(indexes)]
          // Highest first, so earlier deletions don't shift the later ones.
          .sort((a, b) => b - a)
          .map((i) => ({
            deleteDimension: {
              range: {
                sheetId: this.sheetIds[tab as TabName],
                dimension: 'COLUMNS',
                startIndex: i,
                endIndex: i + 1,
              },
            },
          }))
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, { body: { requests } })
      },
      deleteTab: async (title) => {
        const meta = await apiFetch<{ sheets: { properties: SheetProps }[] }>(
          'core',
          `${SHEETS}/${this.spreadsheetId}?fields=sheets.properties(sheetId,title)`,
        )
        const tab = meta.sheets.find((s) => s.properties.title === title)
        if (!tab) return
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
          body: { requests: [{ deleteSheet: { sheetId: tab.properties.sheetId } }] },
        })
      },
      readRange: async (range) => {
        const res = await apiFetch<ValueRange>(
          'core',
          `${SHEETS}/${this.spreadsheetId}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`,
        )
        return res.values ?? []
      },
      writeRange: async (range, values) => {
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values/${encodeURIComponent(range)}?valueInputOption=RAW`, {
          method: 'PUT',
          body: { values },
        })
      },
    }
    const [[stored] = []] = await api.readRange(VERSION_RANGE)
    const from = parseVersion(stored)
    if (from >= SCHEMA_VERSION) return
    await runMigrations(from, api, (v) => this.saveSchemaVersion(v))
  }

  private static idMap(sheets: { properties: { sheetId: number; title: string } }[]): Record<TabName, number> {
    const map = {} as Record<TabName, number>
    for (const s of sheets) {
      if ((TAB_NAMES as readonly string[]).includes(s.properties.title)) {
        map[s.properties.title as TabName] = s.properties.sheetId
      }
    }
    return map
  }

  private static async attach(spreadsheetId: string): Promise<SheetsStore> {
    const meta = await apiFetch<{ sheets: { properties: SheetProps }[] }>(
      'core',
      `${SHEETS}/${spreadsheetId}?fields=sheets.properties(sheetId,title)`,
    )
    let map = SheetsStore.idMap(meta.sheets)
    const missing = TAB_NAMES.filter((t) => !(t in map))
    if (missing.length > 0) {
      const res = await apiFetch<{
        replies: { addSheet: { properties: { sheetId: number; title: string } } }[]
      }>('core', `${SHEETS}/${spreadsheetId}:batchUpdate`, {
        body: {
          requests: missing.map((title) => ({
            addSheet: {
              properties: {
                title,
                gridProperties:
                  title === 'Daily'
                    ? { frozenRowCount: 1, frozenColumnCount: 1 }
                    : { frozenRowCount: 1 },
              },
            },
          })),
        },
      })
      map = { ...map, ...SheetsStore.idMap(res.replies.map((r) => r.addSheet)) }
    }
    const store = new SheetsStore(spreadsheetId, map)
    // Also refresh the Items header: columns appended in later versions
    // (categories) have no header in spreadsheets created earlier.
    const headerTabs = new Set<keyof typeof FIXED_HEADERS>(['Items'])
    if (missing.includes('Settings')) headerTabs.add('Settings')
    await store.writeHeaders([...headerTabs])
    if (missing.includes('Daily')) await store.setUpDaily()

    const legacy = meta.sheets.find((s) => s.properties.title === LEGACY_ENTRIES_TAB)
    if (legacy) await store.migrateLegacyEntries(legacy.properties.sheetId)
    await store.migrateSchema()
    return store
  }

  private async writeHeaders(tabs: (keyof typeof FIXED_HEADERS)[]): Promise<void> {
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
      body: {
        valueInputOption: 'RAW',
        data: tabs.map((t) => ({ range: `${t}!A1:${lastColumn(t)}1`, values: [[...FIXED_HEADERS[t]]] })),
      },
    })
  }

  /** Writes the Date column's header and hides the key row, so the tab reads like a plain log. */
  private async setUpDaily(): Promise<void> {
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
      body: {
        valueInputOption: 'RAW',
        data: [{ range: `${DAILY_TAB}!A1:A2`, values: [[DATE_LABEL], [KEY_LABEL]] }],
      },
    })
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
      body: {
        requests: [
          {
            updateDimensionProperties: {
              range: {
                sheetId: this.sheetIds.Daily,
                dimension: 'ROWS',
                startIndex: 1,
                endIndex: 2,
              },
              properties: { hiddenByUser: true },
              fields: 'hiddenByUser',
            },
          },
        ],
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
    params.append('ranges', `Items!A2:${lastColumn('Items')}`)
    // Row 2 holds the column keys, the rows below it are the days.
    params.append('ranges', `${DAILY_TAB}!A2:ZZZ`)
    params.append('ranges', `Settings!A2:${lastColumn('Settings')}`)
    const res = await apiFetch<{ valueRanges?: ValueRange[] }>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
    )
    const [itemRows, dailyRows, settingRows] = (res.valueRanges ?? []).map((v) => v.values ?? [])
    const items = (itemRows ?? []).map(rowToItem).filter((x): x is Item => x !== null)
    const [keyRow, ...dataRows] = dailyRows ?? []
    return {
      items,
      entries: entriesFromSheet(items, keyRow ?? [], dataRows),
      settings: rowsToSettings(settingRows ?? []),
    }
  }

  /** 1-based sheet row for each id in column A of the Items tab (row 1 is the header). */
  private async itemRowIndex(): Promise<Map<string, number>> {
    const res = await apiFetch<ValueRange>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values/Items!A:A?valueRenderOption=UNFORMATTED_VALUE`,
    )
    const map = new Map<string, number>()
    ;(res.values ?? []).forEach((r, i) => {
      const id = str(r[0])
      if (i > 0 && id) map.set(id, i + 1)
    })
    return map
  }

  private async readDailyHeader(): Promise<{ labels: Cell[]; keys: Cell[]; dates: string[] }> {
    const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' })
    params.append('ranges', `${DAILY_TAB}!1:2`)
    params.append('ranges', `${DAILY_TAB}!A3:A`)
    const res = await apiFetch<{ valueRanges?: ValueRange[] }>(
      'core',
      `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
    )
    const [head, dateColumn] = (res.valueRanges ?? []).map((v) => v.values ?? [])
    return {
      labels: head?.[0] ?? [],
      keys: head?.[1] ?? [],
      dates: (dateColumn ?? []).map((r) => parseDateCell(r[0]) ?? ''),
    }
  }

  // ---- Writes --------------------------------------------------------------

  private async appendRows(range: string, rows: Row[]): Promise<void> {
    // Chunked so a large migration stays well under the request size limit.
    for (let i = 0; i < rows.length; i += 400) {
      await apiFetch<void>(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/${range}:append?${new URLSearchParams({
          valueInputOption: 'RAW',
          insertDataOption: 'INSERT_ROWS',
        })}`,
        { body: { values: rows.slice(i, i + 400) } },
      )
    }
  }

  private async deleteRowsById(ids: Set<string>): Promise<void> {
    if (ids.size === 0) return
    const index = await this.itemRowIndex()
    const rows = [...ids].map((id) => index.get(id)).filter((r): r is number => r !== undefined)
    if (rows.length === 0) return
    // Delete bottom-up so earlier deletions don't shift later row numbers.
    const requests = [...new Set(rows)]
      .sort((a, b) => b - a)
      .map((row) => ({
        deleteDimension: {
          range: { sheetId: this.sheetIds.Items, dimension: 'ROWS', startIndex: row - 1, endIndex: row },
        },
      }))
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, { body: { requests } })
  }

  /**
   * Reads the tab's header, lets `build` say which columns and cells to write,
   * then writes them: new columns go on the right, new days at the bottom.
   * Runs inside the write queue (callers are already queued).
   */
  private async writeDaily(
    build: (existingKeys: string[]) => { columns: DailyColumn[]; cells: CellWrite[] },
  ): Promise<void> {
    const head = await this.readDailyHeader()
    const { columns, cells } = build(head.keys.map(str).filter((k) => k !== ''))
    const plan = planDailyWrite({
      headerLabels: head.labels,
      headerKeys: head.keys,
      dates: head.dates,
      columns,
      cells,
    })

    if (plan.newColumns > 0) await this.growColumns(plan.width)
    if (plan.updates.length > 0) {
      await apiFetch('core', `${SHEETS}/${this.spreadsheetId}/values:batchUpdate`, {
        body: { valueInputOption: 'RAW', data: plan.updates },
      })
    }
    await this.appendRows(`${DAILY_TAB}!A:A`, plan.appendRows)
    if (plan.sortNeeded) {
      await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
        body: {
          requests: [
            {
              sortRange: {
                range: { sheetId: this.sheetIds.Daily, startRowIndex: 2, startColumnIndex: 0 },
                sortSpecs: [{ dimensionIndex: 0, sortOrder: 'ASCENDING' }],
              },
            },
          ],
        },
      })
    }
  }

  /** A new sheet has 26 columns; add more when the tab needs them. */
  private async growColumns(width: number): Promise<void> {
    const meta = await apiFetch<{ sheets: { properties: SheetProps }[] }>(
      'core',
      `${SHEETS}/${this.spreadsheetId}?fields=sheets.properties(sheetId,gridProperties)`,
    )
    const grid = meta.sheets.find((s) => s.properties.sheetId === this.sheetIds.Daily)
    const have = grid?.properties.gridProperties?.columnCount ?? 0
    if (width <= have) return
    await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
      body: {
        requests: [
          { appendDimension: { sheetId: this.sheetIds.Daily, dimension: 'COLUMNS', length: width - have } },
        ],
      },
    })
  }

  /** Makes sure the items have their columns (and current names as headers). */
  private ensureColumns(items: Item[]): Promise<void> {
    if (items.length === 0) return Promise.resolve()
    return this.writeDaily((existingKeys) => ({
      columns: items.flatMap((i) => dailyColumns(i, itemColumns(i, [], existingKeys))),
      cells: [],
    }))
  }

  /** `history` fills the new item's earlier days; without it they stay blank. */
  addItem(item: Item, history?: HistoryFill | null): Promise<void> {
    return this.enqueue(async () => {
      await this.appendRows(ITEMS_RANGE, [itemToRow(item)])
      await this.writeDaily((existingKeys) => ({
        columns: dailyColumns(item, itemColumns(item, [], existingKeys)),
        cells: history ? historyCells(item, history, todayKey()) : [],
      }))
    })
  }

  updateItem(item: Item): Promise<void> {
    return this.updateItems([item])
  }

  addItems(items: Item[]): Promise<void> {
    if (items.length === 0) return Promise.resolve()
    return this.enqueue(async () => {
      await this.appendRows(ITEMS_RANGE, items.map(itemToRow))
      await this.ensureColumns(items)
    })
  }

  /** Overwrites many items with a single row lookup and a single write. */
  updateItems(items: Item[]): Promise<void> {
    if (items.length === 0) return Promise.resolve()
    return this.enqueue(async () => {
      const index = await this.itemRowIndex()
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
      await this.appendRows(ITEMS_RANGE, toAppend)
      // A new sub-category option is a new column; a rename is a new header.
      await this.ensureColumns(items)
    })
  }

  /** Removes the item and its columns (so every day it was logged on). */
  deleteItem(itemId: string): Promise<void> {
    return this.enqueue(async () => {
      const head = await this.readDailyHeader()
      const columns = head.keys
        .map((k, i) => ({ i, def: parseColumnKey(str(k)) }))
        .filter((c) => c.def?.itemId === itemId)
        .map((c) => c.i)
        .sort((a, b) => b - a)
      if (columns.length > 0) {
        // Highest first, so earlier deletions don't shift the later ones.
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
          body: {
            requests: columns.map((i) => ({
              deleteDimension: {
                range: { sheetId: this.sheetIds.Daily, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
              },
            })),
          },
        })
      }
      await this.deleteRowsById(new Set([itemId]))
    })
  }

  /** Removes obsolete `@last` companion columns when a value item switches to boolean/timestamp. */
  removeLastColumns(itemId: string): Promise<void> {
    return this.enqueue(async () => {
      const head = await this.readDailyHeader()
      const columns = head.keys
        .map((k, i) => ({ i, def: parseColumnKey(str(k)) }))
        .filter((c) => c.def?.itemId === itemId && c.def.kind === 'last')
        .map((c) => c.i)
        .sort((a, b) => b - a)
      if (columns.length === 0) return
      await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
        body: {
          requests: columns.map((i) => ({
            deleteDimension: {
              range: { sheetId: this.sheetIds.Daily, dimension: 'COLUMNS', startIndex: i, endIndex: i + 1 },
            },
          })),
        },
      })
    })
  }

  /**
   * Saves the given days (all of an item's entries on each) into their cells,
   * adding columns and rows as needed. Used for every entry change and for Health sync.
   */
  saveDays(days: DayWrite[], settings: Settings): Promise<void> {
    if (days.length === 0) return Promise.resolve()
    return this.enqueue(() => this.writeDaily((existingKeys) => dayWritesToCells(days, settings, existingKeys)))
  }

  saveSettings(settings: Settings): Promise<void> {
    return this.enqueue(async () => {
      const rows = settingsToRows(settings)
      await apiFetch(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values/Settings!A2:B${1 + rows.length}?valueInputOption=RAW`,
        { method: 'PUT', body: { values: rows } },
      )
    })
  }

  // ---- Migration -----------------------------------------------------------

  /**
   * Spreadsheets from before the `Daily` tab hold one row per entry on `Entries`.
   * Folds them into `Daily` once, then deletes that tab. The fold is only done
   * when `Daily` has no days yet.
   */
  private migrateLegacyEntries(legacySheetId: number): Promise<void> {
    return this.enqueue(async () => {
      const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' })
      params.append('ranges', `Items!A2:${lastColumn('Items')}`)
      params.append('ranges', `${LEGACY_ENTRIES_TAB}!A2:${colLetter(LEGACY_ENTRY_COLUMNS - 1)}`)
      params.append('ranges', `Settings!A2:${lastColumn('Settings')}`)
      params.append('ranges', `${DAILY_TAB}!A3:A`)
      const res = await apiFetch<{ valueRanges?: ValueRange[] }>(
        'core',
        `${SHEETS}/${this.spreadsheetId}/values:batchGet?${params}`,
      )
      const [itemRows, entryRows, settingRows, dayRows] = (res.valueRanges ?? []).map(
        (v) => v.values ?? [],
      )
      const alreadyMigrated = (dayRows ?? []).some((r) => parseDateCell(r[0]) !== null)
      if (!alreadyMigrated) {
        const items = (itemRows ?? []).map(rowToItem).filter((x): x is Item => x !== null)
        const entries = (entryRows ?? []).map(rowToEntry).filter((x): x is Entry => x !== null)
        const settings = rowsToSettings(settingRows ?? [])
        // Items first, in order, so their columns line up the way they were created.
        await this.ensureColumns(items)
        await this.writeDaily((existingKeys) =>
          dayWritesToCells(daysFromEntries(items, entries), settings, existingKeys),
        )
      }
      try {
        await apiFetch('core', `${SHEETS}/${this.spreadsheetId}:batchUpdate`, {
          body: { requests: [{ deleteSheet: { sheetId: legacySheetId } }] },
        })
      } catch {
        /* The data is already in Daily; a leftover tab is only clutter, so carry on */
      }
    })
  }
}