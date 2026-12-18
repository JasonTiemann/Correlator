/**
 * Dependency-free statistics used by the correlation engine. Method choices and
 * sources are documented in `.cursor/skills/correlating-events/`.
 */

// ---- Distributions ----------------------------------------------------------

function logGamma(z: number): number {
  const g = 7
  const c = [
    0.9999999999998099,
    676.5203681218851,
    -1259.1392167224028,
    771.3234287776531,
    -176.6150291621406,
    12.507343278686905,
    -0.13857109526572012,
    9.984369578019572e-6,
    1.5056327351493116e-7,
  ]
  if (z < 0.5) {
    return Math.log(Math.PI) - Math.log(Math.sin(Math.PI * z)) - logGamma(1 - z)
  }
  const x = z - 1
  let sum = c[0]
  for (let i = 1; i < g + 2; i++) sum += c[i] / (x + i)
  const t = x + g + 0.5
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(sum)
}

function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200
  const EPS = 3e-7
  const FPMIN = 1e-30
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < FPMIN) d = FPMIN
  d = 1 / d
  let h = d
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < EPS) break
  }
  return h
}

/** Regularized incomplete beta function I_x(a, b) for 0 <= x <= 1. */
function regularizedBeta(a: number, b: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x),
  )
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a
  return 1 - (bt * betacf(b, a, 1 - x)) / b
}

/** Complementary error function (Numerical Recipes `erfcc`, relative error < 1.2e-7). */
function erfc(x: number): number {
  const z = Math.abs(x)
  const t = 1 / (1 + 0.5 * z)
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    )
  return x >= 0 ? r : 2 - r
}

/** Two-tailed p-value of a standard normal z score. */
export function normalTwoTailedP(z: number): number {
  return Math.min(1, erfc(Math.abs(z) / Math.SQRT2))
}

/** Acklam's rational approximation of the inverse standard normal CDF, plus one Halley step. */
export function inverseNormalCdf(p: number): number {
  const x = acklam(p)
  if (!Number.isFinite(x)) return x
  const e = 0.5 * erfc(-x / Math.SQRT2) - p
  const u = e * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2)
  return x - u / (1 + (x * u) / 2)
}

function acklam(p: number): number {
  const a = [
    -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269,
    -30.66479806614716, 2.506628277459239,
  ]
  const b = [
    -54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972,
    -13.28068155288572,
  ]
  const c = [
    -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549671010228084,
    4.374664141464968, 2.938163982698783,
  ]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const tail = (q: number) =>
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  if (p <= 0) return -Infinity
  if (p >= 1) return Infinity
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)))
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)))
  const q = p - 0.5
  const r = q * q
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  )
}

// ---- Correlation ------------------------------------------------------------

/**
 * Two-tailed p-value for Pearson r with n paired observations. `n` may be a
 * fractional effective sample size (see `effectiveN`).
 */
export function pearsonPValue(r: number, n: number): number {
  if (n <= 2) return 1
  const absR = Math.min(1, Math.abs(r))
  if (absR >= 1 - 1e-12) return 0
  if (absR === 0) return 1
  const df = n - 2
  const t2 = (df * absR * absR) / (1 - absR * absR)
  return regularizedBeta(df / 2, 0.5, df / (df + t2))
}

/** Pearson r on paired arrays of equal length. Returns null when variance is zero or n < 3. */
export function pearsonR(xs: ArrayLike<number>, ys: ArrayLike<number>): number | null {
  const n = xs.length
  if (n !== ys.length || n < 3) return null
  let sumX = 0
  let sumY = 0
  for (let i = 0; i < n; i++) {
    sumX += xs[i]
    sumY += ys[i]
  }
  const meanX = sumX / n
  const meanY = sumY / n
  let num = 0
  let denX = 0
  let denY = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - meanX
    const dy = ys[i] - meanY
    num += dx * dy
    denX += dx * dx
    denY += dy * dy
  }
  const den = Math.sqrt(denX * denY)
  // Relative guard: floating-point noise on a constant series must not look like variance.
  if (den === 0 || denX <= 1e-12 * n * (meanX * meanX + 1) || denY <= 1e-12 * n * (meanY * meanY + 1)) {
    return null
  }
  return Math.max(-1, Math.min(1, num / den))
}

/** 1-based ranks; ties share their average rank. */
export function ranks(xs: ArrayLike<number>): number[] {
  const n = xs.length
  const order = Array.from({ length: n }, (_, i) => i).sort((p, q) => xs[p] - xs[q])
  const out = new Array<number>(n)
  for (let i = 0; i < n; ) {
    let j = i
    while (j + 1 < n && xs[order[j + 1]] === xs[order[i]]) j++
    const avg = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) out[order[k]] = avg
    i = j + 1
  }
  return out
}

// Normal scores depend only on (rank, n); ranks are whole or half numbers, so index by 2·rank.
const rankitScores = new Map<number, Float64Array>()

function rankitScore(rank: number, n: number): number {
  let scores = rankitScores.get(n)
  if (!scores) {
    scores = new Float64Array(2 * n + 1).fill(Number.NaN)
    rankitScores.set(n, scores)
  }
  const slot = Math.round(rank * 2)
  if (Number.isNaN(scores[slot])) scores[slot] = inverseNormalCdf((rank - 0.5) / n)
  return scores[slot]
}

/** Rank-based inverse normal ("rankit") transform: Φ⁻¹((rank − ½) / n). */
export function rankit(xs: ArrayLike<number>): number[] {
  const n = xs.length
  return ranks(xs).map((r) => rankitScore(r, n))
}

/**
 * Pearson r on rankit-transformed data. Keeps Pearson's Type I error honest on
 * skewed, count-like or heavy-tailed daily data (Bishara & Hittner 2012).
 */
export function rankitR(xs: ArrayLike<number>, ys: ArrayLike<number>): number | null {
  if (xs.length !== ys.length || xs.length < 3) return null
  return pearsonR(rankit(xs), rankit(ys))
}

/**
 * Sample size after accounting for lag-1 autocorrelation a and b of two series
 * (Dean & Dunsmuir 2016): n·(1 − ab)/(1 + ab), never above n and never below 3.
 */
export function effectiveN(n: number, a: number, b: number): number {
  const ab = a * b
  if (!Number.isFinite(ab) || ab <= 0) return n
  if (ab >= 1) return Math.min(n, 3)
  return Math.max(Math.min(n, 3), Math.min(n, (n * (1 - ab)) / (1 + ab)))
}

// ---- Contingency tables -----------------------------------------------------

const logChoose = (n: number, k: number): number =>
  logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1)

/** Two-sided Fisher exact p-value for the 2x2 table [[a, b], [c, d]]. */
export function fisherExact(a: number, b: number, c: number, d: number): number {
  const row1 = a + b
  const row2 = c + d
  const col1 = a + c
  const n = row1 + row2
  const prob = (x: number) =>
    Math.exp(logChoose(row1, x) + logChoose(row2, col1 - x) - logChoose(n, col1))
  const observed = prob(a)
  let p = 0
  for (let x = Math.max(0, col1 - row2); x <= Math.min(row1, col1); x++) {
    const px = prob(x)
    if (px <= observed * (1 + 1e-7)) p += px
  }
  return Math.min(1, p)
}

// ---- Multiple testing -------------------------------------------------------

/** Benjamini-Hochberg adjusted p-values (q-values), returned in input order. */
export function benjaminiHochberg(ps: readonly number[]): number[] {
  const m = ps.length
  const order = ps.map((p, i) => [p, i] as const).sort((x, y) => x[0] - y[0])
  const qs = new Array<number>(m)
  let running = 1
  for (let k = m - 1; k >= 0; k--) {
    const [p, i] = order[k]
    running = Math.min(running, (p * m) / (k + 1))
    qs[i] = running
  }
  return qs
}

// ---- Resampling -------------------------------------------------------------

/** mulberry32: tiny seeded PRNG so resampling results (and tests) are reproducible. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/** FNV-1a hash, used to derive a stable seed from a finding's id. */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

export function shuffleInPlace<V>(
  xs: { length: number; [i: number]: V },
  rand: () => number,
): void {
  for (let i = xs.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    const tmp = xs[i]
    xs[i] = xs[j]
    xs[j] = tmp
  }
}

/**
 * Two-sided permutation p-value for `stat(xs, ys)`, shuffling ys. Returns
 * (1 + #{|stat*| >= |stat|}) / (1 + rounds).
 */
export function permutationPValue(
  xs: ArrayLike<number>,
  ys: ArrayLike<number>,
  stat: (xs: ArrayLike<number>, ys: ArrayLike<number>) => number,
  rounds: number,
  seed: number,
): number {
  const rand = seededRandom(seed)
  const observed = Math.abs(stat(xs, ys)) - 1e-12
  const shuffled = Float64Array.from(ys)
  let atLeast = 0
  for (let i = 0; i < rounds; i++) {
    shuffleInPlace(shuffled, rand)
    if (Math.abs(stat(xs, shuffled)) >= observed) atLeast++
  }
  return (atLeast + 1) / (rounds + 1)
}
