import { describe, expect, it } from 'vitest'
import type { Entry, Item } from '../types'
import { DEFAULT_SETTINGS } from '../types'
import { dailyValue } from './aggregate'
import {
  breakdownLabel,
  breakdownsOf,
  cleanCategories,
  defaultChoices,
  filterByBreakdown,
  formatChoices,
  parseCategories,
  parseChoices,
  permutationCount,
  permutationsOf,
  resolveChoices,
  serializeCategories,
  serializeChoices,
} from './categories'

const categories = [
  { name: 'Amount', options: ['A little', 'A lot'] },
  { name: 'Healthy', options: ['Healthy', 'Unhealthy'] },
]

const eating: Item = {
  id: 'eat',
  name: 'Eating',
  type: 'timestamp',
  unit: '',
  min: null,
  max: null,
  source: 'manual',
  healthKey: '',
  enabled: true,
  createdAt: '2026-03-10T00:00:00.000Z',
  categories,
  role: 'either',
  aggregation: 'timeWeighted',
  schedule: {},
}

const day = '2026-03-10'
const meal = (id: string, choices: Record<string, string>): Entry => ({
  id,
  itemId: 'eat',
  timestamp: new Date(2026, 2, 10, 12).toISOString(),
  date: day,
  value: null,
  choices,
})

describe('cell encoding', () => {
  it('uses an empty cell for "none"', () => {
    expect(serializeCategories([])).toBe('')
    expect(serializeChoices({})).toBe('')
  })

  it('round-trips', () => {
    expect(parseCategories(serializeCategories(categories))).toEqual(categories)
    expect(parseChoices(serializeChoices({ Amount: 'A lot' }))).toEqual({ Amount: 'A lot' })
  })

  it('drops malformed parts and survives garbage', () => {
    expect(parseCategories('nope')).toEqual([])
    expect(parseCategories(42)).toEqual([])
    const messy = [
      { name: 'ok', options: ['a', 3, ''] },
      { name: '', options: ['x'] },
      { name: 'empty', options: [] },
      'x',
    ]
    expect(parseCategories(JSON.stringify(messy))).toEqual([{ name: 'ok', options: ['a'] }])
    expect(parseChoices('[1]')).toEqual({})
    expect(parseChoices(JSON.stringify({ a: 'b', c: 1 }))).toEqual({ a: 'b' })
  })
})

describe('cleanCategories', () => {
  it('trims and drops blank options and untouched categories', () => {
    expect(
      cleanCategories([
        { name: ' Amount ', options: [' A little', '', 'A lot '] },
        { name: '', options: ['', ''] },
      ]),
    ).toEqual({ categories: [{ name: 'Amount', options: ['A little', 'A lot'] }] })
  })

  it('reports half-filled categories', () => {
    expect(cleanCategories([{ name: '', options: ['x'] }])).toHaveProperty('error')
    expect(cleanCategories([{ name: 'Amount', options: ['', ' '] }])).toHaveProperty('error')
  })

  it('rejects duplicate names and duplicate options, ignoring case', () => {
    expect(
      cleanCategories([
        { name: 'Amount', options: ['a'] },
        { name: 'amount', options: ['b'] },
      ]),
    ).toHaveProperty('error')
    expect(cleanCategories([{ name: 'Amount', options: ['A', 'a'] }])).toHaveProperty('error')
  })
})

describe('choices', () => {
  it('defaults to the first option of every category', () => {
    expect(defaultChoices(categories)).toEqual({ Amount: 'A little', Healthy: 'Healthy' })
  })

  it('keeps valid picks and falls back for unknown or missing ones', () => {
    expect(resolveChoices(categories, { Amount: 'A lot', Healthy: 'Gone', Other: 'x' })).toEqual({
      Amount: 'A lot',
      Healthy: 'Healthy',
    })
    expect(resolveChoices(categories, {})).toEqual(defaultChoices(categories))
  })

  it('formats in the order the item defines', () => {
    expect(formatChoices(eating, { Healthy: 'Unhealthy', Amount: 'A lot' })).toBe(
      'A lot · Unhealthy',
    )
    expect(formatChoices({ ...eating, categories: [] }, { Amount: 'A lot' })).toBe('')
  })
})

describe('breakdowns', () => {
  const entries = [
    meal('1', { Amount: 'A little', Healthy: 'Healthy' }),
    meal('2', { Amount: 'A lot', Healthy: 'Unhealthy' }),
    meal('3', { Amount: 'A lot', Healthy: 'Healthy' }),
  ]

  it('lists every option of every category', () => {
    expect(breakdownsOf(eating).map(breakdownLabel)).toEqual([
      'Amount: A little',
      'Amount: A lot',
      'Healthy: Healthy',
      'Healthy: Unhealthy',
    ])
  })

  it('null keeps everything: the item as a whole', () => {
    expect(filterByBreakdown(entries, null)).toBe(entries)
    expect(dailyValue(eating, filterByBreakdown(entries, null), day, DEFAULT_SETTINGS)).toBe(3)
  })

  it('gives each option its own daily number', () => {
    const count = (category: string, option: string) =>
      dailyValue(eating, filterByBreakdown(entries, { category, option }), day, DEFAULT_SETTINGS)
    expect(count('Amount', 'A lot')).toBe(2)
    expect(count('Amount', 'A little')).toBe(1)
    expect(count('Healthy', 'Unhealthy')).toBe(1)
  })

  it('yes/no items read 0 on days without a matching entry', () => {
    const yesNo = { ...eating, type: 'boolean' as const }
    const value = (es: Entry[], category: string, option: string) =>
      dailyValue(yesNo, filterByBreakdown(es, { category, option }), day, DEFAULT_SETTINGS)
    expect(value(entries, 'Healthy', 'Unhealthy')).toBe(1)
    expect(value([entries[0]], 'Amount', 'A lot')).toBe(0)
  })
})

describe('permutations', () => {
  it('lists every full combination in category order', () => {
    expect(permutationsOf(categories)).toEqual([
      { Amount: 'A little', Healthy: 'Healthy' },
      { Amount: 'A little', Healthy: 'Unhealthy' },
      { Amount: 'A lot', Healthy: 'Healthy' },
      { Amount: 'A lot', Healthy: 'Unhealthy' },
    ])
    expect(permutationCount(categories)).toBe(4)
  })

  it('has none without categories', () => {
    expect(permutationsOf([])).toEqual([])
    expect(permutationCount([])).toBe(0)
  })

  it('rejects categories that would make too many sheet columns', () => {
    const wide = Array.from({ length: 4 }, (_, i) => ({
      name: `Cat ${i}`,
      options: ['a', 'b', 'c'],
    })) // 81 combinations
    const result = cleanCategories(wide)
    expect('error' in result && result.error).toMatch(/81 combinations/)
    expect('categories' in cleanCategories(wide.slice(0, 3))).toBe(true) // 27
  })
})
