import { DAILY_TAB, KEY_LABEL } from './dailySheet'

/**
 * Spreadsheet structure versions. The sheet stores the version it was last
 * brought to (`Settings!D2`); on open, every migration newer than that runs in
 * order and the stored version follows each one. To change the sheet layout:
 * append a migration with the next number (never edit or reorder old ones) and
 * make sure a brand-new spreadsheet already has the final layout.
 */

/** What a migration may do to the spreadsheet. Kept tiny so migrations are unit-testable. */
export interface MigrationApi {
  readRange(range: string): Promise<(string | number | boolean | null | undefined)[][]>
  writeRange(range: string, values: (string | number | boolean)[][]): Promise<void>
  /** Deletes the tab with this title; does nothing if there is none. */
  deleteTab(title: string): Promise<void>
  /** Deletes these 0-based columns of a tab (any order). */
  deleteColumns(tab: string, indexes: number[]): Promise<void>
}

type Cell = string | number | boolean | null | undefined
const text = (c: Cell) => (c === undefined || c === null ? '' : String(c).trim())
const blank = (c: Cell) => text(c) === ''

/**
 * Columns with no key in row 2 that repeat a keyed column: same header, and
 * wherever both have a value the values agree. The app only reads keyed
 * columns, so these are stale copies (e.g. from an earlier layout) and just
 * confuse anyone reading the sheet. Columns that differ are left alone.
 * `rows` is the whole tab: row 1 labels, row 2 keys, days from row 3.
 */
export function keylessDuplicateColumns(rows: Cell[][], requireAgreement = true): number[] {
  const labels = rows[0] ?? []
  const keys = rows[1] ?? []
  const width = Math.max(labels.length, keys.length, ...rows.map((r) => r.length))
  const keyed = new Map<string, number[]>()
  for (let c = 1; c < width; c++) {
    const label = text(labels[c]).toLowerCase()
    if (blank(keys[c]) || label === '') continue
    keyed.set(label, [...(keyed.get(label) ?? []), c])
  }
  const out: number[] = []
  for (let c = 1; c < width; c++) {
    const label = text(labels[c]).toLowerCase()
    if (!blank(keys[c]) || label === '') continue
    const twins = keyed.get(label) ?? []
    const isCopy =
      twins.length > 0 &&
      (!requireAgreement ||
        twins.some((t) =>
          rows.slice(2).every((r) => blank(r[c]) || blank(r[t]) || text(r[c]) === text(r[t])),
        ))
    if (isCopy) out.push(c)
  }
  return out
}

export interface Migration {
  version: number
  description: string
  apply(api: MigrationApi): Promise<void>
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    description: 'Label the hidden key row "Key" instead of "date"',
    async apply(api) {
      // Row 2's first cell used to say "date", which looks like a duplicate day.
      const [row] = await api.readRange(`${DAILY_TAB}!A2`)
      if (String(row?.[0] ?? '') !== KEY_LABEL) {
        await api.writeRange(`${DAILY_TAB}!A2`, [[KEY_LABEL]])
      }
    },
  },
  {
    version: 2,
    description: 'Delete the retired "Entries (old)" tab once its data is in Daily',
    async apply(api) {
      // Only when Daily visibly holds days, so the old data is never the last copy.
      const days = await api.readRange(`${DAILY_TAB}!A3:A`)
      if (days.some((r) => r[0] !== undefined && r[0] !== null && String(r[0]) !== '')) {
        await api.deleteTab('Entries (old)')
      }
    },
  },
  {
    version: 3,
    description: 'Delete key-less Daily columns that duplicate a keyed column',
    async apply(api) {
      const rows = await api.readRange(`${DAILY_TAB}!A1:ZZZ`)
      const dupes = keylessDuplicateColumns(rows)
      if (dupes.length > 0) await api.deleteColumns(DAILY_TAB, dupes)
    },
  },
  {
    version: 4,
    description: 'Delete key-less Daily columns that share a header with a keyed column, even if values differ',
    async apply(api) {
      // The keyed column is the one the app reads, so it wins any disagreement.
      const rows = await api.readRange(`${DAILY_TAB}!A1:ZZZ`)
      const dupes = keylessDuplicateColumns(rows, false)
      if (dupes.length > 0) await api.deleteColumns(DAILY_TAB, dupes)
    },
  },
]

export const SCHEMA_VERSION = Math.max(0, ...MIGRATIONS.map((m) => m.version))

/** Where the sheet's structure version lives, outside the Settings key/value range. */
export const VERSION_LABEL_RANGE = 'Settings!D1'
export const VERSION_RANGE = 'Settings!D2'

export function parseVersion(cell: unknown): number {
  const n = typeof cell === 'number' ? cell : Number(String(cell ?? '').trim())
  return Number.isInteger(n) && n > 0 ? n : 0
}

export function pendingMigrations(from: number, migrations: Migration[] = MIGRATIONS): Migration[] {
  return migrations.filter((m) => m.version > from).sort((a, b) => a.version - b.version)
}

/**
 * Applies every migration newer than `from`, saving the version after each so a
 * failure part-way resumes where it stopped. A sheet newer than this app is left alone.
 */
export async function runMigrations(
  from: number,
  api: MigrationApi,
  saveVersion: (version: number) => Promise<void>,
  migrations: Migration[] = MIGRATIONS,
): Promise<number> {
  let version = from
  for (const m of pendingMigrations(from, migrations)) {
    await m.apply(api)
    await saveVersion(m.version)
    version = m.version
  }
  return version
}
