import { describe, expect, it } from 'vitest'
import type { PairFinding, Series, TriggerFinding } from './correlation'
import { buildGraphLayout, edgeBadge, NODE_RADIUS, shortNodeLabel } from './correlationGraph'

function makeSeries(key: string, label: string): Series {
  return {
    key,
    itemId: key,
    label,
    itemName: label,
    kind: 'continuous',
    unit: '',
    source: 'manual',
    healthKey: '',
    role: 'either',
    breakdown: null,
    timeFeature: null,
    scheduled: false,
    firstDate: '2026-03-01',
    lastDate: '2026-03-14',
    values: new Map(),
    times: null,
  }
}

function makePair(
  id: string,
  cause: Series,
  effect: Series,
  overrides: Partial<PairFinding> = {},
): PairFinding {
  return {
    kind: 'pair',
    id,
    cause,
    effect,
    r: 0.72,
    method: 'rankit',
    pValue: 0.004,
    qValue: 0.01,
    confidence: 'likely',
    sampleSize: 14,
    strength: 'strong',
    score: 0.72,
    sign: 1,
    lagDays: 0,
    isCausal: false,
    direction: 'same-day',
    weekdayPattern: false,
    contrast: null,
    ...overrides,
  }
}

function makeTrigger(id: string, cause: Series, effect: Series): TriggerFinding {
  return {
    kind: 'trigger',
    id,
    cause,
    effect,
    pValue: 0.001,
    qValue: 0.002,
    confidence: 'very likely',
    sampleSize: 30,
    strength: 'strong',
    score: 0.6,
    sign: 1,
    windowMinutes: 180,
    triggerRate: 0.6,
    precursorRate: 0.8,
    causeEvents: 40,
    effectEvents: 30,
    lift: 2.4,
  }
}

describe('buildGraphLayout', () => {
  it('returns empty nodes and edges when given no correlations', () => {
    const layout = buildGraphLayout([])
    expect(layout.nodes).toEqual([])
    expect(layout.edges).toEqual([])
  })

  it('places 2 nodes horizontally and connects them', () => {
    const a = makeSeries('a', 'Coffee')
    const b = makeSeries('b', 'Sleep')
    const layout = buildGraphLayout([
      makePair('a-b', a, b, { isCausal: true, lagDays: 1, direction: 'a-to-b', r: -0.65, sign: -1 }),
    ])

    expect(layout.nodes).toHaveLength(2)
    expect(layout.edges).toHaveLength(1)
    expect(layout.nodes[0].y).toBe(layout.nodes[1].y)
    expect(layout.nodes[0].degree).toBe(1)

    const edge = layout.edges[0]
    // Edge endpoints stop outside the node circles.
    const distFromSrc = Math.hypot(edge.x1 - layout.nodes[0].x, edge.y1 - layout.nodes[0].y)
    expect(distFromSrc).toBeGreaterThan(NODE_RADIUS)
    // Causal edges curve away from the straight line.
    expect(edge.cy).not.toBe(edge.y1)
  })

  it('computes node degrees and keeps same-day edges straight', () => {
    const a = makeSeries('a', 'Exercise')
    const b = makeSeries('b', 'Energy')
    const c = makeSeries('c', 'Mood')
    const layout = buildGraphLayout([makePair('a-b', a, b), makePair('a-c', a, c)])

    expect(layout.nodes).toHaveLength(3)
    expect(layout.nodes.find((n) => n.key === 'a')?.degree).toBe(2)
    expect(layout.nodes.find((n) => n.key === 'b')?.degree).toBe(1)

    const edge = layout.edges[0]
    expect(edge.cx).toBeCloseTo((edge.x1 + edge.x2) / 2, 6)
    expect(edge.cy).toBeCloseTo((edge.y1 + edge.y2) / 2, 6)
  })

  it('bends a trigger and a lagged link between the same items in opposite directions', () => {
    const a = makeSeries('a', 'Coffee')
    const b = makeSeries('b', 'Headache')
    const layout = buildGraphLayout([
      makePair('lag', a, b, { isCausal: true, lagDays: 1, direction: 'a-to-b' }),
      makeTrigger('trigger', a, b),
    ])
    const [lag, trigger] = layout.edges
    const midY = (lag.y1 + lag.y2) / 2
    expect(Math.sign(lag.cy - midY)).toBe(-Math.sign(trigger.cy - midY))
  })
})

describe('edgeBadge', () => {
  it('labels lags, same-day links and triggers', () => {
    const a = makeSeries('a', 'A')
    const b = makeSeries('b', 'B')
    expect(edgeBadge(makePair('p', a, b))).toBe('+')
    expect(edgeBadge(makePair('p', a, b, { isCausal: true, lagDays: 2, sign: -1 }))).toBe('−2d')
    expect(edgeBadge(makeTrigger('t', a, b))).toBe('≤3h')
  })
})

describe('shortNodeLabel', () => {
  it('truncates long labels with an ellipsis', () => {
    expect(shortNodeLabel('Short')).toBe('Short')
    expect(shortNodeLabel('A very long item name with categories')).toHaveLength(18)
    expect(shortNodeLabel('A very long item name with categories').endsWith('…')).toBe(true)
  })
})
