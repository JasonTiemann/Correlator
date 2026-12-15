import type { Item, UnitSystem } from '../types'

interface ImperialConversion {
  unit: string
  convert: (v: number) => number
}

const IMPERIAL_UNITS: Record<string, ImperialConversion> = {
  km: { unit: 'mi', convert: (v) => v * 0.621371 },
  m: { unit: 'ft', convert: (v) => v * 3.28084 },
  kg: { unit: 'lbs', convert: (v) => v * 2.20462262185 },
  '°C': { unit: '°F', convert: (v) => (v * 9) / 5 + 32 },
  mL: { unit: 'fl oz', convert: (v) => v * 0.0338140227 },
}

export function convertMetricUnit(unit: string, unitSystem: UnitSystem): string {
  if (unitSystem !== 'imperial') return unit
  return IMPERIAL_UNITS[unit]?.unit ?? unit
}

export function convertMetricValue(
  unit: string,
  value: number,
  unitSystem: UnitSystem,
): { value: number; unit: string } {
  if (unitSystem !== 'imperial') return { value, unit }
  const conv = IMPERIAL_UNITS[unit]
  return conv ? { value: conv.convert(value), unit: conv.unit } : { value, unit }
}

/** Unit shown to the user; Google Health items convert from canonical metric when Imperial is selected. */
export function displayItemUnit(
  item: Pick<Item, 'source' | 'unit'>,
  unitSystem: UnitSystem,
): string {
  return item.source === 'health' ? convertMetricUnit(item.unit, unitSystem) : item.unit
}

/** Value & unit shown to the user; Google Health items convert from canonical metric when Imperial is selected. */
export function displayItemValue(
  item: Pick<Item, 'source' | 'unit'>,
  value: number,
  unitSystem: UnitSystem,
): { value: number; unit: string } {
  return item.source === 'health'
    ? convertMetricValue(item.unit, value, unitSystem)
    : { value, unit: item.unit }
}
