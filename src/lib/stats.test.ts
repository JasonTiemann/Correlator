import { describe, expect, it } from 'vitest'
import {
  benjaminiHochberg,
  effectiveN,
  fisherExact,
  hashSeed,
  inverseNormalCdf,
  normalTwoTailedP,
  pearsonPValue,
  pearsonR,
  permutationPValue,
  rankit,
  rankitR,
  ranks,
  seededRandom,
} from './stats'

describe('pearsonR and pearsonPValue', () => {
  it('computes exact +1 and -1 correlations', () => {
    expect(pearsonR([1, 2, 3, 4, 5], [2, 4, 6, 8, 10])).toBeCloseTo(1, 10)
    expect(pearsonR([1, 2, 3, 4, 5], [10, 8, 6, 4, 2])).toBeCloseTo(-1, 10)
  })

  it('returns null for constant series or fewer than 3 points', () => {
    expect(pearsonR([1, 1, 1, 1], [1, 2, 3, 4])).toBeNull()
    expect(pearsonR([1, 2], [3, 4])).toBeNull()
  })

  it('computes accurate two-tailed p-values', () => {
    expect(pearsonPValue(0, 20)).toBe(1)
    expect(pearsonPValue(1, 20)).toBe(0)
    // For n=12 (df=10), r=0.576 corresponds to ~0.05 two-tailed p-value
    expect(pearsonPValue(0.576, 12)).toBeCloseTo(0.05, 2)
    expect(pearsonPValue(0.8, 20)).toBeLessThan(0.0001)
  })

  it('gets less certain as the effective sample size shrinks', () => {
    expect(pearsonPValue(0.5, 12.5)).toBeGreaterThan(pearsonPValue(0.5, 30))
  })
})

describe('normal distribution helpers', () => {
  it('inverts the normal CDF', () => {
    expect(inverseNormalCdf(0.5)).toBeCloseTo(0, 6)
    expect(inverseNormalCdf(0.975)).toBeCloseTo(1.9599640, 6)
    expect(inverseNormalCdf(0.01)).toBeCloseTo(-2.3263479, 6)
    expect(inverseNormalCdf(0.001)).toBeCloseTo(-3.0902323, 6)
  })

  it('gives two-tailed p-values for z scores', () => {
    expect(normalTwoTailedP(1.959964)).toBeCloseTo(0.05, 4)
    expect(normalTwoTailedP(0)).toBeCloseTo(1, 8)
  })
})

describe('ranks and rankit', () => {
  it('averages tied ranks', () => {
    expect(ranks([10, 20, 20, 30])).toEqual([1, 2.5, 2.5, 4])
  })

  it('maps ranks to symmetric normal scores', () => {
    const [lo, mid, hi] = rankit([5, 1, 9].sort((a, b) => a - b))
    expect(mid).toBeCloseTo(0, 6)
    expect(lo).toBeCloseTo(-hi, 6)
  })

  it('is unaffected by monotone transforms and outliers', () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8]
    const ys = [2, 1, 4, 3, 6, 5, 8, 1000]
    expect(rankitR(xs, ys)).toBeCloseTo(rankitR(xs, ys.map((y) => Math.log(y)))!, 10)
    expect(rankitR(xs, ys)!).toBeGreaterThan(0.8)
  })
})

describe('effectiveN', () => {
  it('shrinks n when both series are positively autocorrelated', () => {
    expect(effectiveN(100, 0.5, 0.5)).toBeCloseTo(60, 10)
  })

  it('leaves n alone when the autocorrelations do not reinforce each other', () => {
    expect(effectiveN(100, -0.5, 0.5)).toBe(100)
    expect(effectiveN(100, 0, 0.9)).toBe(100)
  })

  it('never drops below 3', () => {
    expect(effectiveN(10, 0.99, 0.99)).toBe(3)
  })
})

describe('fisherExact', () => {
  it('matches the textbook two-sided p-value', () => {
    // Hypergeometric weights 1, 16, 36, 16, 1 out of 70; the observed table has weight 16.
    expect(fisherExact(3, 1, 1, 3)).toBeCloseTo(34 / 70, 10)
  })

  it('is small for a lopsided table and 1 for a balanced one', () => {
    expect(fisherExact(10, 0, 0, 10)).toBeLessThan(0.0001)
    expect(fisherExact(5, 5, 5, 5)).toBeCloseTo(1, 10)
  })
})

describe('benjaminiHochberg', () => {
  it('adjusts p-values and keeps input order', () => {
    const qs = benjaminiHochberg([0.01, 0.04, 0.03, 0.5])
    expect(qs[0]).toBeCloseTo(0.04, 10)
    expect(qs[1]).toBeCloseTo(0.16 / 3, 10)
    expect(qs[2]).toBeCloseTo(0.16 / 3, 10)
    expect(qs[3]).toBeCloseTo(0.5, 10)
  })

  it('handles an empty list', () => {
    expect(benjaminiHochberg([])).toEqual([])
  })
})

describe('resampling', () => {
  it('produces the same sequence for the same seed', () => {
    const a = seededRandom(42)
    const b = seededRandom(42)
    const first = [a(), a(), a()]
    expect([b(), b(), b()]).toEqual(first)
    expect(first.every((v) => v >= 0 && v < 1)).toBe(true)
    expect(hashSeed('coffee|sleep')).toBe(hashSeed('coffee|sleep'))
    expect(hashSeed('coffee|sleep')).not.toBe(hashSeed('sleep|coffee'))
  })

  it('gives a tiny permutation p-value for a real link and a large one for noise', () => {
    const rand = seededRandom(7)
    const xs = Array.from({ length: 15 }, () => rand())
    const linked = xs.map((x) => x * 2 + rand() * 0.1)
    const noise = xs.map(() => rand())
    const stat = (a: ArrayLike<number>, b: ArrayLike<number>) => pearsonR(a, b) ?? 0

    expect(permutationPValue(xs, linked, stat, 999, 1)).toBeLessThanOrEqual(0.002)
    expect(permutationPValue(xs, noise, stat, 999, 1)).toBeGreaterThan(0.05)
    expect(permutationPValue(xs, noise, stat, 999, 1)).toBe(
      permutationPValue(xs, noise, stat, 999, 1),
    )
  })
})
