import { describe, expect, it } from 'vitest'
import type { Item } from '../types'
import { convertMetricUnit, convertMetricValue, displayItemUnit, displayItemValue } from './units'

const healthWeight: Pick<Item, 'source' | 'unit'> = { source: 'health', unit: 'kg' }
const manualWeight: Pick<Item, 'source' | 'unit'> = { source: 'manual', unit: 'kg' }

describe('unit conversions', () => {
  it('keeps metric values and units unchanged in metric mode', () => {
    expect(convertMetricValue('kg', 70, 'metric')).toEqual({ value: 70, unit: 'kg' })
    expect(convertMetricUnit('km', 'metric')).toBe('km')
  })

  it('converts Google Health metric units to imperial', () => {
    const weight = convertMetricValue('kg', 70, 'imperial')
    expect(weight.unit).toBe('lbs')
    expect(weight.value).toBeCloseTo(154.3236, 3)

    const dist = convertMetricValue('km', 5, 'imperial')
    expect(dist.unit).toBe('mi')
    expect(dist.value).toBeCloseTo(3.106855, 4)

    const alt = convertMetricValue('m', 100, 'imperial')
    expect(alt.unit).toBe('ft')
    expect(alt.value).toBeCloseTo(328.084, 3)

    const temp = convertMetricValue('°C', 37, 'imperial')
    expect(temp.unit).toBe('°F')
    expect(temp.value).toBeCloseTo(98.6, 4)

    const water = convertMetricValue('mL', 1000, 'imperial')
    expect(water.unit).toBe('fl oz')
    expect(water.value).toBeCloseTo(33.814, 3)
  })

  it('leaves unitless or universal units unchanged in imperial mode', () => {
    expect(convertMetricValue('steps', 8000, 'imperial')).toEqual({ value: 8000, unit: 'steps' })
    expect(convertMetricValue('%', 18.5, 'imperial')).toEqual({ value: 18.5, unit: '%' })
  })

  it('converts health items but leaves manual item units as entered', () => {
    expect(displayItemUnit(healthWeight, 'imperial')).toBe('lbs')
    expect(displayItemUnit(manualWeight, 'imperial')).toBe('kg')
    expect(displayItemValue(healthWeight, 70, 'imperial').unit).toBe('lbs')
    expect(displayItemValue(manualWeight, 70, 'imperial')).toEqual({ value: 70, unit: 'kg' })
  })
})
