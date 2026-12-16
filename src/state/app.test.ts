import { describe, expect, it } from 'vitest'
import type { Item } from '../types'
import { orderItems } from './app'

function makeItem(id: string, source: Item['source']): Item {
  return {
    id,
    name: id,
    type: 'value',
    unit: '',
    min: null,
    max: null,
    source,
    healthKey: source === 'health' ? id : '',
    enabled: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    categories: [],
    role: 'either',
    aggregation: 'timeWeighted',
    schedule: {},
  }
}

describe('orderItems', () => {
  it('places custom (manual) items before pulled health items while preserving relative order', () => {
    const input = [
      makeItem('h1', 'health'),
      makeItem('m1', 'manual'),
      makeItem('h2', 'health'),
      makeItem('m2', 'manual'),
    ]
    expect(orderItems(input).map((i) => i.id)).toEqual(['m1', 'm2', 'h1', 'h2'])
  })

  it('handles empty and single-source lists', () => {
    expect(orderItems([])).toEqual([])
    const healthOnly = [makeItem('h1', 'health'), makeItem('h2', 'health')]
    expect(orderItems(healthOnly).map((i) => i.id)).toEqual(['h1', 'h2'])
  })
})
