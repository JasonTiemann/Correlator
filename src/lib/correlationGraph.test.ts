import { describe, expect, it } from 'vitest'
import type { CorrelationResult, Series } from './correlation'
import { buildGraphLayout, NODE_RADIUS, shortNodeLabel } from './correlationGraph'

function makeSeries(key: string, label: string): Series {
  return {
    key,
    itemId: key,
    label,
    itemName: label,
    source: 'manual',
    healthKey: '',
    role: 'either',
    breakdown: null,
    firstDate: '2026-03-01',
    lastDate: '2026-03-14',
    values: new Map(),
  }
}

function makeResult(
  id: string,
  cause: Series,
  effect: Series,
  overrides: Partial<CorrelationResult> = {},
): CorrelationResult {
  return {
    id,
    cause,
    effect,
    r: 0.72,
    pValue: 0.004,
    sampleSize: 14,
    lagDays: 0,
    isCausal: false,
    direction: 'same-day',
    strength: 'strong',
    ...overrides,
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
      makeResult('a-b', a, b, { isCausal: true, lagDays: 1, direction: 'a-to-b', r: -0.65 }),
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
    const layout = buildGraphLayout([makeResult('a-b', a, b), makeResult('a-c', a, c)])

    expect(layout.nodes).toHaveLength(3)
    expect(layout.nodes.find((n) => n.key === 'a')?.degree).toBe(2)
    expect(layout.nodes.find((n) => n.key === 'b')?.degree).toBe(1)

    const edge = layout.edges[0]
    expect(edge.cx).toBeCloseTo((edge.x1 + edge.x2) / 2, 6)
    expect(edge.cy).toBeCloseTo((edge.y1 + edge.y2) / 2, 6)
  })
})

describe('shortNodeLabel', () => {
  it('truncates long labels with an ellipsis', () => {
    expect(shortNodeLabel('Short')).toBe('Short')
    expect(shortNodeLabel('A very long item name with categories')).toHaveLength(18)
    expect(shortNodeLabel('A very long item name with categories').endsWith('…')).toBe(true)
  })
})
