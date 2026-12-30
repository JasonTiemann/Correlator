import { formatNumber, formatWithUnit } from './aggregate'
import type {
  CorrelationResult,
  GroupCondition,
  GroupFinding,
  PairFinding,
  Series,
  TriggerFinding,
} from './correlation'
import { convertMetricValue } from './units'
import type { UnitSystem } from '../types'

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const percent = (share: number) => `${Math.round(share * 100)}%`
const quoted = (s: string) => `“${s}”`

export function formatClock(minutes: number): string {
  const d = new Date(2000, 0, 1, Math.floor(minutes / 60), Math.round(minutes % 60))
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** A series' daily number in its own terms: share of days, times, clock time, or value + unit. */
export function formatSeriesValue(series: Series, value: number, unitSystem: UnitSystem): string {
  switch (series.kind) {
    case 'binary':
      return `${percent(value)} of days`
    case 'count':
      return `${formatNumber(value, 1)} ${value === 1 ? 'time' : 'times'}`
    case 'timeOfDay':
      return formatClock(value)
    case 'continuous':
    case 'bounded': {
      const shown =
        series.source === 'health'
          ? convertMetricValue(series.unit, value, unitSystem)
          : { value, unit: series.unit }
      return formatWithUnit(shown.value, shown.unit)
    }
  }
}

const more = (s: Series) => (s.kind === 'timeOfDay' ? 'later' : s.kind === 'count' ? 'more' : 'higher')
const less = (s: Series) => (s.kind === 'timeOfDay' ? 'earlier' : s.kind === 'count' ? 'fewer' : 'lower')
const dayWord = (days: number) => (days === 1 ? 'the day' : `${days} days`)

function describePair(f: PairFinding, unitSystem: UnitSystem): string {
  const c = f.contrast
  if (c) {
    const flag = c.on === 'cause' ? f.cause : f.effect
    const other = c.on === 'cause' ? f.effect : f.cause
    const when =
      f.lagDays === 0
        ? `On days with ${flag.label}`
        : `${capitalize(dayWord(f.lagDays))} ${c.on === 'cause' ? 'after' : 'before'} ${flag.label}`
    if (other.kind === 'binary') {
      return `${when}, ${other.label} happened ${percent(c.withMean)} of the time vs ${percent(c.withoutMean)} otherwise.`
    }
    return `${when}, ${other.label} averages ${formatSeriesValue(other, c.withMean, unitSystem)} vs ${formatSeriesValue(other, c.withoutMean, unitSystem)} otherwise.`
  }
  const effectWord = f.sign > 0 ? more(f.effect) : less(f.effect)
  if (f.isCausal) {
    const when = f.lagDays === 1 ? '1 day later' : `${f.lagDays} days later`
    return `${capitalize(more(f.cause))} ${f.cause.label} tends to be followed ${when} by ${effectWord} ${f.effect.label}.`
  }
  return `${capitalize(more(f.cause))} ${f.cause.label} goes with ${effectWord} ${f.effect.label} on the same day.`
}

function formatWindow(minutes: number): string {
  if (minutes < 60) return `${minutes} min`
  return `${formatNumber(minutes / 60, 1)} h`
}

function describeTrigger(f: TriggerFinding): string {
  const window = formatWindow(f.windowMinutes)
  return (
    `${percent(f.triggerRate)} of ${f.cause.label} events were followed by ${f.effect.label} within ${window}, ` +
    `and ${percent(f.precursorRate)} of ${f.effect.label} events came within ${window} after ${f.cause.label}. ` +
    `That is ${formatNumber(f.lift, 1)}× what unrelated days would give.`
  )
}

export function describeCondition(c: GroupCondition, unitSystem: UnitSystem): string {
  const { label } = c.series
  switch (c.series.kind) {
    case 'binary':
      return c.high ? label : `no ${label}`
    case 'count': {
      const t = Math.floor(c.threshold)
      if (c.high) return `${label} ${t + 1}+ times`
      return t === 0 ? `no ${label}` : `${label} at most ${t} ${t === 1 ? 'time' : 'times'}`
    }
    case 'timeOfDay':
      return `${label} ${c.high ? 'after' : 'by'} ${formatClock(c.threshold)}`
    case 'continuous':
    case 'bounded': {
      const value = formatSeriesValue(c.series, c.threshold, unitSystem)
      return c.high ? `${label} above ${value}` : `${label} at or below ${value}`
    }
  }
}

function describeGroup(f: GroupFinding, unitSystem: UnitSystem): string {
  const [a, b] = f.conditions.map((c) => quoted(describeCondition(c, unitSystem)))
  const fmt = (mean: number) =>
    f.effect.kind === 'binary' ? percent(mean) : formatSeriesValue(f.effect, mean, unitSystem)
  const rest = `vs ${fmt(f.firstOnly.mean)} with only ${a}, ${fmt(f.secondOnly.mean)} with only ${b} and ${fmt(f.neither.mean)} with neither.`
  if (f.effect.kind === 'binary') {
    const hits = Math.round(f.both.mean * f.both.days)
    return `${f.effect.label} happened on ${fmt(f.both.mean)} of days with both ${a} and ${b} (${hits} of ${f.both.days}), ${rest}`
  }
  return `${f.effect.label} averages ${fmt(f.both.mean)} on days with both ${a} and ${b} (${f.both.days} days), ${rest}`
}

/** One plain-language sentence for a finding ("On days when you X, you Y"). */
export function describeFinding(f: CorrelationResult, unitSystem: UnitSystem): string {
  switch (f.kind) {
    case 'pair':
      return describePair(f, unitSystem)
    case 'trigger':
      return describeTrigger(f)
    case 'group':
      return describeGroup(f, unitSystem)
  }
}

export function formatPValue(p: number): string {
  if (p < 0.001) return '< 0.001'
  return p.toFixed(3)
}

/** Compact statistics line, e.g. "r = +0.62 (rankit) · q 0.012 · 24 days". */
export function findingStats(f: CorrelationResult): string {
  const q = `q ${formatPValue(f.qValue)}`
  switch (f.kind) {
    case 'pair': {
      const sign = f.r > 0 ? '+' : '−'
      const method = f.method === 'phi' ? 'phi' : 'rankit'
      return `r = ${sign}${formatNumber(Math.abs(f.r), 2)} (${method}) · ${q} · ${f.sampleSize} days`
    }
    case 'trigger':
      return `${f.causeEvents} → ${f.effectEvents} events · ${formatNumber(f.lift, 1)}× · ${q} · ${f.sampleSize} days`
    case 'group':
      return `r = ${formatNumber(Math.abs(f.groupR), 2)} together vs ${formatNumber(f.bestSingleR, 2)} alone · ${q} · ${f.sampleSize} days`
  }
}

export const WEEKDAY_PATTERN_NOTE =
  'Mostly a weekday pattern: it fades once each weekday’s usual level is taken out.'
