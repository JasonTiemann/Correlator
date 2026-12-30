import { describe, expect, it } from 'vitest'
import type { PairFinding, Series, SeriesKind } from './correlation'
import { describeCondition, describeFinding, formatSeriesValue } from './correlationText'

function makeSeries(key: string, label: string, kind: SeriesKind, unit = ''): Series {
  return {
    key,
    itemId: key,
    label,
    itemName: label,
    kind,
    unit,
    source: 'manual',
    healthKey: '',
    role: 'either',
    breakdown: null,
    timeFeature: kind === 'timeOfDay' ? 'time' : null,
    scheduled: false,
    firstDate: '2026-01-01',
    lastDate: '2026-01-31',
    values: new Map(),
    times: null,
  }
}

function makePair(cause: Series, effect: Series, overrides: Partial<PairFinding>): PairFinding {
  return {
    kind: 'pair',
    id: 'p',
    cause,
    effect,
    r: 0.6,
    method: 'rankit',
    pValue: 0.001,
    qValue: 0.01,
    confidence: 'likely',
    sampleSize: 30,
    strength: 'strong',
    score: 0.6,
    sign: 1,
    lagDays: 0,
    isCausal: false,
    direction: 'same-day',
    weekdayPattern: false,
    contrast: null,
    ...overrides,
  }
}

describe('formatSeriesValue', () => {
  it('formats each kind in its own terms', () => {
    expect(formatSeriesValue(makeSeries('a', 'A', 'binary'), 0.25, 'metric')).toBe('25% of days')
    expect(formatSeriesValue(makeSeries('a', 'A', 'count'), 1, 'metric')).toBe('1 time')
    expect(formatSeriesValue(makeSeries('a', 'A', 'timeOfDay'), 14 * 60 + 30, 'metric')).toMatch(
      /30/,
    )
  })
})

describe('describeCondition', () => {
  it('phrases yes/no, count and value conditions', () => {
    expect(describeCondition({ series: makeSeries('a', 'Alcohol', 'binary'), high: true, threshold: 0 }, 'metric')).toBe(
      'Alcohol',
    )
    expect(describeCondition({ series: makeSeries('c', 'Coffee', 'count'), high: true, threshold: 2 }, 'metric')).toBe(
      'Coffee 3+ times',
    )
    expect(describeCondition({ series: makeSeries('c', 'Coffee', 'count'), high: false, threshold: 0 }, 'metric')).toBe(
      'no Coffee',
    )
    expect(
      describeCondition({ series: makeSeries('s', 'Sleep', 'continuous', 'h'), high: false, threshold: 6.5 }, 'metric'),
    ).toMatch(/^Sleep at or below 6\.5/)
  })
})

describe('describeFinding', () => {
  it('explains a yes/no vs number link as a with/without comparison', () => {
    const text = describeFinding(
      makePair(makeSeries('ex', 'Exercise', 'binary'), makeSeries('mood', 'Mood', 'bounded'), {
        contrast: { on: 'cause', withMean: 8, withoutMean: 5, withDays: 10, withoutDays: 12 },
      }),
      'metric',
    )
    expect(text).toBe('On days with Exercise, Mood averages 8 vs 5 otherwise.')
  })

  it('uses "later" wording for time-of-day causes', () => {
    const text = describeFinding(
      makePair(makeSeries('coffee@time', 'Coffee (time)', 'timeOfDay'), makeSeries('sleep', 'Sleep', 'continuous'), {
        sign: -1,
        r: -0.6,
        lagDays: 1,
        isCausal: true,
        direction: 'a-to-b',
      }),
      'metric',
    )
    expect(text).toBe('Later Coffee (time) tends to be followed 1 day later by lower Sleep.')
  })

  it('formats sub-hour trigger windows in minutes', () => {
    const text = describeFinding(
      {
        kind: 'trigger',
        id: 'coffee=>headache@30m',
        cause: makeSeries('coffee', 'Coffee', 'count'),
        effect: makeSeries('headache', 'Headache', 'count'),
        windowMinutes: 30,
        triggerRate: 0.75,
        precursorRate: 0.8,
        causeEvents: 12,
        effectEvents: 10,
        lift: 3.2,
        pValue: 0.001,
        qValue: 0.004,
        confidence: 'very likely',
        sampleSize: 30,
        strength: 'strong',
        score: 0.8,
        sign: 1,
      },
      'metric',
    )
    expect(text).toContain('within 30 min')
  })
})
