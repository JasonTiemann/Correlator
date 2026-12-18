import type { HealthScopeGroup } from './google/auth'

/**
 * Metrics we can pull from the Google Health API, one number per day.
 *
 * Field names come from the v4 reference (DailyRollupDataPoint and the
 * `*RollupValue` messages). Most data types expose `dailyRollUp`; sleep only
 * supports `list`, so it is aggregated client-side.
 */

export type HealthMetricMode = 'rollup' | 'sleep'

export interface HealthMetric {
  /** Unique metric key stored on Item.healthKey (and default Google Health dataType id). */
  key: string
  /** Google Health data type id when multiple metrics share one endpoint (e.g. "nutrition-log"). */
  dataType?: string
  label: string
  description: string
  unit: string
  scope: HealthScopeGroup
  mode: HealthMetricMode
  /** Max days per dailyRollUp request (14 for the high-volume types, else 90). */
  maxRangeDays: number
  /** Digits kept when storing/displaying. */
  decimals: number
  /** Pulls the day's number out of a DailyRollupDataPoint, or undefined if absent. */
  extract: (point: Record<string, unknown>) => number | undefined
}

type Json = Record<string, unknown>

/** int64 fields arrive as JSON strings ("3822"); doubles as numbers. */
export function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v)
    return Number.isFinite(n) ? n : undefined
  }
  return undefined
}

function at(obj: unknown, path: string[]): unknown {
  let cur: unknown = obj
  for (const p of path) {
    if (cur === null || typeof cur !== 'object') return undefined
    cur = (cur as Json)[p]
  }
  return cur
}

/** Reads `path` as a number and multiplies by `scale`. */
const field =
  (path: string[], scale = 1) =>
  (point: Json): number | undefined => {
    const n = toNumber(at(point, path))
    return n === undefined ? undefined : n * scale
  }

/** Parses a protobuf Duration JSON string like "3600s" or "90.5s" into seconds. */
export function durationSeconds(v: unknown): number | undefined {
  if (typeof v !== 'string') return toNumber(v)
  const m = /^(-?\d+(?:\.\d+)?)s$/.exec(v.trim())
  return m ? Number(m[1]) : undefined
}

const activeZoneMinutes = (point: Json): number | undefined => {
  const parts = ['sumInCardioHeartZone', 'sumInPeakHeartZone', 'sumInFatBurnHeartZone'].map((k) =>
    toNumber(at(point, ['activeZoneMinutes', k])),
  )
  if (parts.every((p) => p === undefined)) return undefined
  return parts.reduce<number>((sum, p) => sum + (p ?? 0), 0)
}

const sedentaryMinutes = (point: Json): number | undefined => {
  const s = durationSeconds(at(point, ['sedentaryPeriod', 'durationSum']))
  return s === undefined ? undefined : s / 60
}

/** Reads a specific nutrient from `nutritionLog.nutrients[]` (gramsSum, scaled). */
const nutrient =
  (name: string, scale = 1) =>
  (point: Json): number | undefined => {
    const list = at(point, ['nutritionLog', 'nutrients'])
    if (!Array.isArray(list)) return undefined
    for (const item of list) {
      if (item && typeof item === 'object' && (item as Json).nutrient === name) {
        const g = toNumber(at(item, ['quantity', 'gramsSum']))
        return g === undefined ? undefined : g * scale
      }
    }
    return undefined
  }

const rollup = (
  m: Omit<HealthMetric, 'mode' | 'maxRangeDays'> & { maxRangeDays?: number },
): HealthMetric => ({ mode: 'rollup', maxRangeDays: 90, ...m })

export const HEALTH_METRICS: HealthMetric[] = [
  rollup({
    key: 'steps',
    label: 'Steps',
    description: 'Total steps per day',
    unit: 'steps',
    scope: 'activity',
    decimals: 0,
    extract: field(['steps', 'countSum']),
  }),
  rollup({
    key: 'distance',
    label: 'Distance',
    description: 'Total distance moved per day',
    unit: 'km',
    scope: 'activity',
    decimals: 2,
    extract: field(['distance', 'millimetersSum'], 1e-6),
  }),
  rollup({
    key: 'floors',
    label: 'Floors climbed',
    description: 'Floors climbed per day',
    unit: 'floors',
    scope: 'activity',
    decimals: 0,
    extract: field(['floors', 'countSum']),
  }),
  rollup({
    key: 'altitude',
    label: 'Elevation gain',
    description: 'Total altitude gained per day',
    unit: 'm',
    scope: 'activity',
    decimals: 0,
    extract: field(['altitude', 'gainMillimetersSum'], 1e-3),
  }),
  rollup({
    key: 'active-minutes',
    label: 'Active minutes',
    description: 'Minutes spent in activity',
    unit: 'min',
    scope: 'activity',
    maxRangeDays: 14,
    decimals: 0,
    extract: field(['activeMinutes', 'activeMinutesSum']),
  }),
  rollup({
    key: 'active-zone-minutes',
    label: 'Active Zone Minutes',
    description: 'Fat burn, cardio and peak zone minutes combined',
    unit: 'min',
    scope: 'activity',
    decimals: 0,
    extract: activeZoneMinutes,
  }),
  rollup({
    key: 'sedentary-period',
    label: 'Sedentary time',
    description: 'Total time spent sedentary',
    unit: 'min',
    scope: 'activity',
    decimals: 0,
    extract: sedentaryMinutes,
  }),
  rollup({
    key: 'total-calories',
    label: 'Total calories burned',
    description: 'Resting + active energy per day',
    unit: 'kcal',
    scope: 'activity',
    maxRangeDays: 14,
    decimals: 0,
    extract: field(['totalCalories', 'kcalSum']),
  }),
  rollup({
    key: 'active-energy-burned',
    label: 'Active calories burned',
    description: 'Energy burned through activity',
    unit: 'kcal',
    scope: 'activity',
    decimals: 0,
    extract: field(['activeEnergyBurned', 'kcalSum']),
  }),
  rollup({
    key: 'run-vo2-max',
    label: 'Run VO2 max',
    description: 'Average run VO2 max',
    unit: 'ml/kg/min',
    scope: 'activity',
    decimals: 1,
    extract: field(['runVo2Max', 'rateAvg']),
  }),
  rollup({
    key: 'heart-rate',
    label: 'Average heart rate',
    description: 'Mean heart rate across the day',
    unit: 'bpm',
    scope: 'metrics',
    maxRangeDays: 14,
    decimals: 0,
    extract: field(['heartRate', 'beatsPerMinuteAvg']),
  }),
  rollup({
    key: 'weight',
    label: 'Weight',
    description: 'Average weight logged that day',
    unit: 'kg',
    scope: 'metrics',
    decimals: 1,
    extract: field(['weight', 'weightGramsAvg'], 1e-3),
  }),
  rollup({
    key: 'body-fat',
    label: 'Body fat',
    description: 'Average body fat percentage',
    unit: '%',
    scope: 'metrics',
    decimals: 1,
    extract: field(['bodyFat', 'bodyFatPercentageAvg']),
  }),
  rollup({
    key: 'blood-glucose',
    label: 'Blood glucose',
    description: 'Average blood glucose',
    unit: 'mg/dL',
    scope: 'metrics',
    decimals: 0,
    extract: field(['bloodGlucose', 'bloodGlucoseMilligramsPerDeciliterAvg']),
  }),
  rollup({
    key: 'core-body-temperature',
    label: 'Body temperature',
    description: 'Average core body temperature',
    unit: '°C',
    scope: 'metrics',
    decimals: 1,
    extract: field(['coreBodyTemperature', 'temperatureCelsiusAvg']),
  }),
  rollup({
    key: 'hydration-log',
    label: 'Water intake',
    description: 'Volume of fluids logged',
    unit: 'mL',
    scope: 'nutrition',
    decimals: 0,
    extract: field(['hydrationLog', 'millilitersSum']),
  }),
  rollup({
    key: 'nutrition-log',
    label: 'Calories eaten',
    description: 'Energy from logged food',
    unit: 'kcal',
    scope: 'nutrition',
    decimals: 0,
    extract: field(['nutritionLog', 'energy', 'kcalSum']),
  }),
  rollup({
    key: 'nutrition-protein',
    dataType: 'nutrition-log',
    label: 'Protein',
    description: 'Protein from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: nutrient('PROTEIN'),
  }),
  rollup({
    key: 'nutrition-fat',
    dataType: 'nutrition-log',
    label: 'Total fat',
    description: 'Total fat from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: field(['nutritionLog', 'totalFat', 'gramsSum']),
  }),
  rollup({
    key: 'nutrition-carbs',
    dataType: 'nutrition-log',
    label: 'Carbohydrates',
    description: 'Total carbohydrates from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: field(['nutritionLog', 'totalCarbohydrate', 'gramsSum']),
  }),
  rollup({
    key: 'nutrition-fiber',
    dataType: 'nutrition-log',
    label: 'Dietary fiber',
    description: 'Fiber from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: nutrient('DIETARY_FIBER'),
  }),
  rollup({
    key: 'nutrition-sugar',
    dataType: 'nutrition-log',
    label: 'Sugar',
    description: 'Sugar from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: nutrient('SUGAR'),
  }),
  rollup({
    key: 'nutrition-saturated-fat',
    dataType: 'nutrition-log',
    label: 'Saturated fat',
    description: 'Saturated fat from logged food',
    unit: 'g',
    scope: 'nutrition',
    decimals: 1,
    extract: nutrient('SATURATED_FAT'),
  }),
  rollup({
    key: 'nutrition-sodium',
    dataType: 'nutrition-log',
    label: 'Sodium',
    description: 'Sodium from logged food',
    unit: 'mg',
    scope: 'nutrition',
    decimals: 0,
    extract: nutrient('SODIUM', 1000),
  }),
  rollup({
    key: 'nutrition-cholesterol',
    dataType: 'nutrition-log',
    label: 'Cholesterol',
    description: 'Cholesterol from logged food',
    unit: 'mg',
    scope: 'nutrition',
    decimals: 0,
    extract: nutrient('CHOLESTEROL', 1000),
  }),
  {
    key: 'sleep',
    label: 'Sleep',
    description: 'Time asleep, summed per day (by wake-up date)',
    unit: 'hours',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 2,
    extract: () => undefined,
  },
  {
    key: 'sleep-bedtime',
    label: 'Bedtime',
    description: 'Main sleep start (−1.5 = 10:30 PM, 1.0 = 1:00 AM)',
    unit: 'hr from midnight',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 2,
    extract: () => undefined,
  },
  {
    key: 'sleep-wake-time',
    label: 'Wake-up time',
    description: 'Main sleep end (hours after midnight, e.g. 7.5 = 7:30 AM)',
    unit: 'hr',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 2,
    extract: () => undefined,
  },
  {
    key: 'sleep-deep',
    label: 'Deep sleep',
    description: 'Deep (slow-wave) sleep per day',
    unit: 'min',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 0,
    extract: () => undefined,
  },
  {
    key: 'sleep-light',
    label: 'Light sleep',
    description: 'Light sleep per day',
    unit: 'min',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 0,
    extract: () => undefined,
  },
  {
    key: 'sleep-rem',
    label: 'REM sleep',
    description: 'REM sleep per day',
    unit: 'min',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 0,
    extract: () => undefined,
  },
  {
    key: 'sleep-awake',
    label: 'Awake time',
    description: 'Time awake during sleep periods',
    unit: 'min',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 0,
    extract: () => undefined,
  },
  {
    key: 'sleep-in-bed',
    label: 'Time in bed',
    description: 'Total sleep period duration per day',
    unit: 'hours',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 2,
    extract: () => undefined,
  },
  {
    key: 'sleep-latency',
    label: 'Time to fall asleep',
    description: 'Minutes taken to fall asleep (main session)',
    unit: 'min',
    scope: 'sleep',
    mode: 'sleep',
    maxRangeDays: 90,
    decimals: 0,
    extract: () => undefined,
  },
]

export const HEALTH_METRICS_BY_KEY: Record<string, HealthMetric> = Object.fromEntries(
  HEALTH_METRICS.map((m) => [m.key, m]),
)

export function roundTo(n: number, decimals: number): number {
  const f = 10 ** decimals
  return Math.round(n * f) / f
}
