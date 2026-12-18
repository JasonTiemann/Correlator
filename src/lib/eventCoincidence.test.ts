import { describe, expect, it } from 'vitest'
import { eventCoincidence, type DayTimes } from './eventCoincidence'
import { seededRandom } from './stats'

const days = (n: number) => Array.from({ length: n }, (_, i) => i)

describe('eventCoincidence', () => {
  it('finds effects that follow causes within the window', () => {
    const rand = seededRandom(3)
    const cause: DayTimes = new Map()
    const effect: DayTimes = new Map()
    for (let d = 0; d < 30; d++) {
      const t = 8 * 60 + Math.floor(rand() * 8 * 60)
      cause.set(d, [t])
      if (d % 3 !== 0) effect.set(d, [t + 60])
      else effect.set(d, [(t + 12 * 60) % (24 * 60)])
    }

    const stats = eventCoincidence(cause, effect, days(30), 180, 1)
    expect(stats).not.toBeNull()
    expect(stats!.coincidences).toBe(20)
    expect(stats!.triggered).toBe(20)
    expect(stats!.causeEvents).toBe(30)
    expect(stats!.effectEvents).toBe(30)
    expect(stats!.lift).toBeGreaterThan(2)
    expect(stats!.pValue).toBeLessThan(0.01)
  })

  it('does not count a fixed daily routine as a trigger', () => {
    const cause: DayTimes = new Map(days(30).map((d) => [d, [8 * 60]]))
    const effect: DayTimes = new Map(days(30).map((d) => [d, [10 * 60]]))

    const stats = eventCoincidence(cause, effect, days(30), 180, 1)
    expect(stats!.coincidences).toBe(30)
    expect(stats!.lift).toBeCloseTo(1, 10)
    expect(stats!.pValue).toBe(1)
  })

  it('only counts effects after the cause, within the same day', () => {
    const cause: DayTimes = new Map([
      [0, [600]],
      [1, [23 * 60 + 30]],
    ])
    const effect: DayTimes = new Map([
      [0, [540]],
      [2, [30]],
    ])
    const stats = eventCoincidence(cause, effect, days(3), 180, 1)
    expect(stats!.coincidences).toBe(0)
  })

  it('returns null without events on either side', () => {
    const cause: DayTimes = new Map([[0, [600]]])
    expect(eventCoincidence(cause, new Map(), days(5), 180, 1)).toBeNull()
  })
})
