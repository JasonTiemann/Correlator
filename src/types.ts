export type ItemType = 'boolean' | 'timestamp' | 'value'

export type ItemSource = 'manual' | 'health'

export type CorrelationRole = 'either' | 'cause' | 'effect'

export type ValueAggregation = 'timeWeighted' | 'latest'

export type UnitSystem = 'metric' | 'imperial'

/** Weekday index (0 = Sun .. 6 = Sat) -> scheduled daily value (boolean: 1/0, value: number). */
export type ItemSchedule = Partial<Record<number, number>>

/**
 * A named group of options on an item (e.g. "Amount": A lot / A little). Each
 * entry records one option per category; the first option is the default when logging.
 */
export interface ItemCategory {
  name: string
  options: string[]
}

export interface Item {
  id: string
  name: string
  type: ItemType
  /** Display unit, e.g. "kg" or "glasses". Optional. */
  unit: string
  /** Value items only: allowed range (a percent is just 0-100). null means unbounded. */
  min: number | null
  max: number | null
  source: ItemSource
  /** Google Health data type id (e.g. "steps") when source === "health". */
  healthKey: string
  /** Disabled items are hidden from tracking and skipped by Health sync. */
  enabled: boolean
  createdAt: string
  /** Optional sub-categories, each tracked as its own input but grouped under this item. */
  categories: ItemCategory[]
  /** Whether this item can act as a cause, an effect, or either in correlations. */
  role: CorrelationRole
  /** Value items only: how multiple readings in a day combine into one daily value. */
  aggregation: ValueAggregation
  /** Optional per-weekday scheduled values (boolean: 1/0, value: number), overridable per day. */
  schedule: ItemSchedule
}

export interface Entry {
  id: string
  itemId: string
  /** ISO-8601 instant. */
  timestamp: string
  /** Local calendar day (YYYY-MM-DD) the entry belongs to. */
  date: string
  /** Boolean: 1. Timestamp: null. Value: any number. */
  value: number | null
  /** Category name -> chosen option, for items that have categories. Otherwise empty. */
  choices: Record<string, string>
}

export interface DisallowedCorrelation {
  pairKey: string
  labelA: string
  labelB: string
}

export interface Settings {
  /** Hour (0-23) at which a day "starts" for time-weighting value items. */
  dayStartHour: number
  /** How many days back a Google Health sync fetches. */
  healthSyncDays: number
  /** Correlation pairs the user explicitly disallowed from appearing. */
  disallowedCorrelations: DisallowedCorrelation[]
  /** Preferred display unit system for Google Health metrics. */
  unitSystem: UnitSystem
  /** Whether to show a daily reminder when today has missing data. */
  reminderEnabled: boolean
  /** Local HH:mm time (24h) for the daily missing-data reminder. Defaults to 21:00 (9 PM). */
  reminderTime: string
}

export const DEFAULT_SETTINGS: Settings = {
  dayStartHour: 8,
  healthSyncDays: 30,
  disallowedCorrelations: [],
  unitSystem: 'metric',
  reminderEnabled: true,
  reminderTime: '21:00',
}

export const CORRELATION_ROLE_LABELS: Record<CorrelationRole, string> = {
  either: 'Either',
  cause: 'Cause only',
  effect: 'Effect only',
}

export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  boolean: 'Yes / No',
  timestamp: 'Timestamp',
  value: 'Value',
}

export const ITEM_TYPE_HELP: Record<ItemType, string> = {
  boolean: 'Did it happen today, or not?',
  timestamp: 'An action you log as it happens, any number of times a day.',
  value: 'Any number you can update through the day, e.g. weight, energy 0–100 or a percent.',
}

export const VALUE_AGGREGATION_LABELS: Record<ValueAggregation, string> = {
  timeWeighted: 'Time-averaged',
  latest: 'Most recent',
}

export const VALUE_AGGREGATION_HELP: Record<ValueAggregation, string> = {
  timeWeighted: 'Weights each reading by how long it held through the day.',
  latest: 'Uses only the most recent reading logged that day.',
}

export const UNIT_SYSTEM_LABELS: Record<UnitSystem, string> = {
  metric: 'Metric (kg, km, °C)',
  imperial: 'Imperial (lbs, mi, °F)',
}
