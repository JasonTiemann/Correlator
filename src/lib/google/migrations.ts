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
