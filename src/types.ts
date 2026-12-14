export type ItemType = 'boolean' | 'percent' | 'timestamp' | 'value'

export type ItemSource = 'manual' | 'health'

export interface Item {
  id: string
  name: string
  type: ItemType
  /** Display unit, e.g. "kg" or "glasses". Optional. */
  unit: string
  /** Value items only: allowed range. null means unbounded. */
  min: number | null
  max: number | null
  source: ItemSource
  /** Google Health data type id (e.g. "steps") when source === "health". */
  healthKey: string
  /** Disabled items are hidden from tracking and skipped by Health sync. */
  enabled: boolean
  createdAt: string
}

export interface Entry {
  id: string
  itemId: string
  /** ISO-8601 instant. */
  timestamp: string
  /** Local calendar day (YYYY-MM-DD) the entry belongs to. */
  date: string
  /** Boolean: 1. Percent: 0-100. Timestamp: null. Value: any number. */
  value: number | null
}

export interface Settings {
  /** Hour (0-23) at which a day "starts" for time-weighting percent items. */
  dayStartHour: number
  /** How many days back a Google Health sync fetches. */
  healthSyncDays: number
}

export const DEFAULT_SETTINGS: Settings = {
  dayStartHour: 8,
  healthSyncDays: 30,
}

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  boolean: 'Yes / No',
  percent: 'Percent',
  timestamp: 'Timestamp',
  value: 'Value',
}

export const ITEM_TYPE_HELP: Record<ItemType, string> = {
  boolean: 'Did it happen today, or not?',
  percent: 'A 0–100 level you can update through the day. Days are time-weighted.',
  timestamp: 'An action you log as it happens, any number of times a day.',
  value: 'Any number, optionally limited to a range.',
}
