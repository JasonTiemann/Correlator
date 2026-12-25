import { describe, expect, it } from 'vitest'
import type { Entry, Item } from '../types'
import {
  formatReminderMessage,
  isValidReminderTime,
  missingItemsForDate,
  reminderMinutes,
  shouldShowReminder,
} from './reminder'

const makeItem = (overrides: Partial<Item> & { id: string; name: string }): Item => ({
  type: 'value',
  unit: '',
  min: null,
  max: null,
  source: 'manual',
  healthKey: '',
  enabled: true,
  createdAt: '2026-03-01T00:00:00.000Z',
  categories: [],
  role: 'either',
  aggregation: 'timeWeighted',
  schedule: {},
  ...overrides,
})

const makeEntry = (itemId: string, date: string): Entry => ({
  id: `${itemId}-${date}`,
  itemId,
  date,
  timestamp: '2026-03-10T12:00:00.000Z',
  value: 1,
  choices: {},
})

describe('reminder time helpers', () => {
  it('validates HH:mm times and converts to minutes', () => {
    expect(isValidReminderTime('21:00')).toBe(true)
    expect(isValidReminderTime('00:05')).toBe(true)
    expect(isValidReminderTime('24:00')).toBe(false)
    expect(isValidReminderTime('9:00')).toBe(false)
    expect(reminderMinutes('21:00')).toBe(1260)
    expect(reminderMinutes('08:30')).toBe(510)
    expect(reminderMinutes('invalid')).toBe(1260)
  })
})

describe('missingItemsForDate', () => {
  it('returns only enabled manual value items without entries or schedules for the date', () => {
    // 2026-03-10 is Tuesday (day 2).
    const date = '2026-03-10'
    const items = [
      makeItem({ id: 'a', name: 'Energy' }),
      makeItem({ id: 'b', name: 'Mood' }),
      makeItem({ id: 'c', name: 'Work', type: 'boolean', schedule: { 2: 1 } }),
      makeItem({ id: 'f', name: 'Meditated', type: 'boolean' }),
      makeItem({ id: 'g', name: 'Coffee', type: 'timestamp' }),
      makeItem({ id: 'd', name: 'Steps', source: 'health' }),
      makeItem({ id: 'e', name: 'Paused', enabled: false }),
    ]
    const grouped = new Map<string, Map<string, Entry[]>>([
      ['b', new Map([[date, [makeEntry('b', date)]]])],
    ])
    expect(missingItemsForDate(items, grouped, date).map((i) => i.id)).toEqual(['a'])
  })
})

describe('shouldShowReminder', () => {
  it('triggers at or after the configured time when missing items exist and not dismissed', () => {
    const before = new Date(2026, 2, 10, 20, 59)
    const atTime = new Date(2026, 2, 10, 21, 0)
    expect(
      shouldShowReminder({
        enabled: true,
        reminderTime: '21:00',
        now: before,
        today: '2026-03-10',
        lastDismissedDate: null,
        missingCount: 2,
      }),
    ).toBe(false)
    expect(
      shouldShowReminder({
        enabled: true,
        reminderTime: '21:00',
        now: atTime,
        today: '2026-03-10',
        lastDismissedDate: null,
        missingCount: 2,
      }),
    ).toBe(true)
    expect(
      shouldShowReminder({
        enabled: true,
        reminderTime: '21:00',
        now: atTime,
        today: '2026-03-10',
        lastDismissedDate: '2026-03-10',
        missingCount: 2,
      }),
    ).toBe(false)
    expect(
      shouldShowReminder({
        enabled: false,
        reminderTime: '21:00',
        now: atTime,
        today: '2026-03-10',
        lastDismissedDate: null,
        missingCount: 2,
      }),
    ).toBe(false)
    expect(
      shouldShowReminder({
        enabled: true,
        reminderTime: '21:00',
        now: atTime,
        today: '2026-03-10',
        lastDismissedDate: null,
        missingCount: 0,
      }),
    ).toBe(false)
  })
})

describe('formatReminderMessage', () => {
  it('formats singular, plural, and capped lists cleanly', () => {
    expect(formatReminderMessage([])).toBe('')
    expect(formatReminderMessage([{ name: 'Energy' }])).toBe("Missing today's data for Energy.")
    expect(formatReminderMessage([{ name: 'Energy' }, { name: 'Mood' }])).toBe(
      "Missing today's data for 2 items: Energy, Mood.",
    )
    expect(
      formatReminderMessage([
        { name: 'Energy' },
        { name: 'Mood' },
        { name: 'Sleep' },
        { name: 'Focus' },
      ]),
    ).toBe("Missing today's data for 4 items: Energy, Mood, Sleep, and 1 more.")
  })
})
