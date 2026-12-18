import { describe, expect, it } from 'vitest'
import {
  MIGRATIONS,
  keylessDuplicateColumns,
  SCHEMA_VERSION,
  parseVersion,
  pendingMigrations,
  runMigrations,
  type Migration,
  type MigrationApi,
} from './migrations'

const fakeApi = (
  cells: Record<string, string>,
  tabs: string[] = [],
): MigrationApi & { cells: Record<string, string>; tabs: string[] } => ({
  cells,
  tabs,
  deleteColumns: async () => {},
  deleteTab: async (title) => {
    const i = tabs.indexOf(title)
    if (i !== -1) tabs.splice(i, 1)
  },
  readRange: async (range) => (range in cells ? [[cells[range]]] : []),
  writeRange: async (range, values) => {
    cells[range] = String(values[0][0])
  },
})

describe('schema versions', () => {
  it('parses missing or bad versions as 0', () => {
    expect(parseVersion(undefined)).toBe(0)
    expect(parseVersion('')).toBe(0)
    expect(parseVersion('abc')).toBe(0)
    expect(parseVersion(2)).toBe(2)
    expect(parseVersion('3')).toBe(3)
  })

  it('has unique, ascending migration numbers', () => {
    const versions = MIGRATIONS.map((m) => m.version)
    expect(versions).toEqual([...new Set(versions)].sort((a, b) => a - b))
    expect(SCHEMA_VERSION).toBe(versions[versions.length - 1])
  })

  it('applies only the patches between the sheet and the app, in order', async () => {
    const log: number[] = []
    const make = (version: number): Migration => ({
      version,
      description: '',
      apply: async () => void log.push(version),
    })
    const saved: number[] = []
    const list = [make(3), make(1), make(2)]
    expect(pendingMigrations(1, list).map((m) => m.version)).toEqual([2, 3])
    const result = await runMigrations(1, fakeApi({}), async (v) => void saved.push(v), list)
    expect(log).toEqual([2, 3])
    expect(saved).toEqual([2, 3])
    expect(result).toBe(3)
  })

  it('does nothing when the sheet is current or newer', async () => {
    const saved: number[] = []
    expect(await runMigrations(SCHEMA_VERSION, fakeApi({}), async (v) => void saved.push(v))).toBe(
      SCHEMA_VERSION,
    )
    expect(saved).toEqual([])
  })

  it('migration 1 relabels the key row', async () => {
    const api = fakeApi({ 'Daily!A2': 'date' })
    await runMigrations(0, api, async () => {})
    expect(api.cells['Daily!A2']).toBe('Key')
  })

  it('finds key-less columns that repeat a keyed one', () => {
    const rows = [
      ['Date', 'Steps', 'Sleep', 'Steps', 'Notes', 'Sleep'],
      ['Key', '', '', 'abc', '', 'def'],
      ['2026-01-01', 100, 7, 100, 'hi', 7],
      ['2026-01-02', 200, 8, 200, '', ''],
      ['2026-01-03', 300, 9, 999, '', 9],
    ]
    // Column 1 disagrees on 01-03 so it is kept; column 2 matches "Sleep" at 5; 4 has no twin.
    expect(keylessDuplicateColumns(rows)).toEqual([2])
  })

  it('can prefer the keyed column even when values differ', () => {
    const rows = [
      ['Date', 'Steps', 'Steps'],
      ['Key', '', 'abc'],
      ['2026-01-01', 100, 999],
    ]
    expect(keylessDuplicateColumns(rows)).toEqual([])
    expect(keylessDuplicateColumns(rows, false)).toEqual([1])
  })

  it('migration 2 deletes the old tab only when Daily has days', async () => {
    const withDays = fakeApi({ 'Daily!A3:A': '2026-01-01' }, ['Entries (old)', 'Daily'])
    await runMigrations(1, withDays, async () => {})
    expect(withDays.tabs).toEqual(['Daily'])

    const empty = fakeApi({}, ['Entries (old)', 'Daily'])
    await runMigrations(1, empty, async () => {})
    expect(empty.tabs).toEqual(['Entries (old)', 'Daily'])
  })
})
