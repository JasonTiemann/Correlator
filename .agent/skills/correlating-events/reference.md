# Correlation reference: formulas and snippets

Companion to [SKILL.md](SKILL.md). The snippets follow the repo style (no semicolons, single quotes, strict TS, no dependencies) and are meant to live in `src/lib/` with tests. `pearsonR` and `pearsonPValue` already exist in `src/lib/correlation.ts`; reuse them.

## Contents

- [Ranks and rankit correlation](#ranks-and-rankit-correlation)
- [Seeded permutation test](#seeded-permutation-test)
- [Autocorrelation: effective n and prewhitening](#autocorrelation-effective-n-and-prewhitening)
- [Binary pairs: 2x2 table and Fisher exact](#binary-pairs-2x2-table-and-fisher-exact)
- [Benjamini-Hochberg](#benjamini-hochberg)
- [Event coincidence analysis](#event-coincidence-analysis)
- [Group measures: lift, interaction, synergy](#group-measures-lift-interaction-synergy)
- [Group correlation worked example](#group-correlation-worked-example)
- [Removing weekday and trend](#removing-weekday-and-trend)

## Ranks and rankit correlation

Bishara & Hittner (2012): rank-based inverse normal (RIN) transform, `f(x) = Φ⁻¹((rank − ½) / n)`, then Pearson. It kept Type I error at or below nominal in every scenario they simulated and had the best power for n ≥ 20. Ties get the average rank.

```ts
/** 1-based ranks; ties share their average rank. */
export function ranks(xs: number[]): number[] {
  const order = xs.map((v, i) => [v, i] as const).sort((p, q) => p[0] - q[0])
  const out = new Array<number>(xs.length)
  for (let i = 0; i < order.length; ) {
    let j = i
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++
    const avg = (i + j) / 2 + 1
    for (let k = i; k <= j; k++) out[order[k][1]] = avg
    i = j + 1
  }
  return out
}

/**
 * Acklam's rational approximation of the inverse standard normal CDF. As written it is
 * about 1e-5 off in the tails; `src/lib/stats.ts` adds one Halley step (≈ 1e-8).
 */
export function inverseNormalCdf(p: number): number {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239]
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572]
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549671010228084, 4.374664141464968, 2.938163982698783]
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416]
  const tail = (q: number) =>
    (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) /
    ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1)
  if (p < 0.02425) return tail(Math.sqrt(-2 * Math.log(p)))
  if (p > 1 - 0.02425) return -tail(Math.sqrt(-2 * Math.log(1 - p)))
  const q = p - 0.5
  const r = q * q
  return (
    ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) /
    (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1)
  )
}

export const rankit = (xs: number[]): number[] =>
  ranks(xs).map((r) => inverseNormalCdf((r - 0.5) / xs.length))

/** Rankit correlation: Pearson on RIN-transformed data. */
export const rankitR = (xs: number[], ys: number[]): number | null =>
  pearsonR(rankit(xs), rankit(ys))
```

Use `pearsonPValue(r, n)` on the rankit r (swap in `nEff` from below). Spearman is `pearsonR(ranks(xs), ranks(ys))` if you need it for display.

## Seeded permutation test

Needed when n < 20 with skewed data, for every group statistic, and for surrogate event tests. A seeded PRNG keeps unit tests deterministic.

```ts
/** mulberry32: tiny, fast, good enough for resampling. */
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

export function shuffled<T>(xs: readonly T[], rand: () => number): T[] {
  const out = [...xs]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Two-sided permutation p-value for any statistic of (xs, ys); ys is shuffled. */
export function permutationPValue(
  xs: number[],
  ys: number[],
  stat: (xs: number[], ys: number[]) => number,
  rounds = 999,
  seed = 1,
): number {
  const rand = seededRandom(seed)
  const observed = Math.abs(stat(xs, ys))
  let atLeast = 0
  for (let i = 0; i < rounds; i++) {
    if (Math.abs(stat(xs, shuffled(ys, rand))) >= observed) atLeast++
  }
  return (atLeast + 1) / (rounds + 1)
}
```

Budget: 999 rounds × a few hundred candidates is fine. Thousands of pairs × lags is not, so screen with the analytic test first and permute only candidates with a raw p below about 0.2.

## Autocorrelation: effective n and prewhitening

Dean & Dunsmuir (2016): when X and Y have lag-1 autocorrelations a and b, the real 95% limit for a cross-correlation is `1.96/√n × √((1 + ab)/(1 − ab))`, not `1.96/√n`. Equivalently, test with an effective sample size:

```
n_eff = n × (1 − ab) / (1 + ab)      (clamp to [3, n])
```

Lag-1 autocorrelation on a `Map<date, number>` series uses only pairs of consecutive dates that both have values:

```ts
export function lag1Autocorrelation(values: Map<string, number>): number {
  const xs: number[] = []
  const ys: number[] = []
  for (const [date, v] of values) {
    const next = values.get(addDays(date, 1))
    if (next === undefined) continue
    xs.push(v)
    ys.push(next)
  }
  return pearsonR(xs, ys) ?? 0
}

export function effectiveN(n: number, a: number, b: number): number {
  const ab = a * b
  if (ab >= 1) return 3
  return Math.max(3, Math.min(n, (n * (1 - ab)) / (1 + ab)))
}
```

`pearsonPValue(r, n)` uses `df = n − 2`, so pass `Math.round(n_eff)`.

**Prewhitening** (use before comparing lags to pick a direction): with φ = lag-1 autocorrelation of X, build `x'_d = x_d − φ·x_{d−1}` and `y'_d = y_d − φ·y_{d−1}` (only dates where d and d − 1 exist for that series), then cross-correlate x' and y' at each lag. The remaining cross-correlations reflect prediction rather than shared inertia.

## Binary pairs: 2x2 table and Fisher exact

For X, Y in {0, 1} over the overlapping days:

|  | Y = 1 | Y = 0 |
| --- | --- | --- |
| X = 1 | a | b |
| X = 0 | c | d |

- phi = (ad − bc) / √((a+b)(c+d)(a+c)(b+d)) (same as Pearson on 0/1)
- risk difference = a/(a+b) − c/(c+d); relative risk = (a/(a+b)) / (c/(c+d))
- association-rule terms: support(X∧Y) = a/n, confidence(X → Y) = a/(a+b), lift = confidence / ((a+c)/n)

```ts
const logFactorial = (n: number): number => {
  let s = 0
  for (let i = 2; i <= n; i++) s += Math.log(i)
  return s
}
const logChoose = (n: number, k: number) => logFactorial(n) - logFactorial(k) - logFactorial(n - k)

/** Two-sided Fisher exact p for [[a, b], [c, d]]. */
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
```

B × V: point-biserial r = Pearson(0/1, values). Report both group means and Hedges g. The permutation test on the mean difference is the safe default.

## Benjamini-Hochberg

Run once over **all** p-values from a correlation run (pairs × lags + groups). Returns q-values in input order. Keep a result if q ≤ 0.05 (or 0.10 for exploratory views).

```ts
export function benjaminiHochberg(ps: number[]): number[] {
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
```

## Event coincidence analysis

Donges et al. (2016), for two event series with times t. In Correlator terms X is the candidate trigger and Y the outcome, both `timestamp` items. Convert each `HH:mm` to absolute minutes (`dayIndex × 1440 + minutes`) so windows can cross midnight.

- **Precursor rate**: share of Y events with at least one X in `[t_Y − τ − ΔT, t_Y − τ]`
  `r_p = (1/N_Y) Σ_i Θ[ Σ_j 1_[0,ΔT]((t_i^Y − τ) − t_j^X) ]`
- **Trigger rate**: share of X events followed by at least one Y in `[t_X + τ, t_X + τ + ΔT]`
  `r_t = (1/N_X) Σ_j Θ[ Σ_i 1_[0,ΔT]((t_i^Y − τ) − t_j^X) ]`
- Several events inside one window count once. Reporting both rates gives direction: a high trigger rate with a low precursor rate means "X is usually followed by Y, but most Y have other causes".

**Poisson null** (valid only when events are sparse: ΔT ≪ T/N). T is the observed time span, in the same units as ΔT. On a discrete grid with w steps per window, use `w / (T − τ)`.

```
p  = ΔT / (T − τ)
π  = 1 − (1 − p)^N_X                 chance a given Y has ≥ 1 X in its window by luck
K  ~ Binomial(N_Y, π)                precursor coincidences under the null
p-value = P(K ≥ K_observed) = Σ_{k=K_obs}^{N_Y} C(N_Y, k) π^k (1 − π)^(N_Y − k)
```

For the trigger rate, swap the roles (π' = 1 − (1 − p)^N_Y, K' ~ Binomial(N_X, π')).

**Day-shuffle surrogates (preferred for daily habits).** Everyday routines break the Poisson assumption: coffee is always in the morning and headaches in the afternoon, so "3 h after coffee" happens by routine. Instead:

1. Keep each day's X clock times and Y clock times.
2. For each surrogate, re-pair X's days with a random permutation of the overlapping days and recompute r_p / r_t.
3. p = (1 + #surrogates with rate ≥ observed) / (1 + rounds).

This keeps time-of-day habits and event counts and asks only whether *that day's* X explains *that day's* Y. Aggregated rates across item groups (Donges et al. §2.2) sum coincidences over pairs and divide by the total event count.

Typical windows: ΔT = 1 to 6 h for food/drink → symptom. τ > 0 when a known delay exists.

## Group measures: lift, interaction, synergy

Binarize each input (B as is; C → "any event"; V and time features → median split or threshold event). Count days per cell: `00` neither, `10` A only, `01` B only, `11` both. Each cell needs ≥ 3 days.

**Binary outcome:**

```
confidence(A∧B → Y) = P(Y | 11)
liftOverBest        = P(Y | 11) / max(P(Y | A = 1), P(Y | B = 1))
```

**Continuous or count outcome** (interaction contrast, the same quantity as the A·B coefficient in `Y ~ A + B + A·B`):

```
Δ = (Ȳ11 − Ȳ10) − (Ȳ01 − Ȳ00)
SE ≈ √(s²11/n11 + s²10/n10 + s²01/n01 + s²00/n00)     quick screen: z = Δ / SE
```

**Additive "better together"**: compare adjusted R² (or leave-one-out squared error) of `Y ~ A + B` against the best of `Y ~ A` and `Y ~ B`.

**Information-theoretic synergy** (Anastassiou 2007), with Y discretized (binary or tertiles):

```
Syn(A, B; Y) = I(A, B; Y) − I(A; Y) − I(B; Y)      > 0 cooperative, < 0 redundant
normalized    = Syn / H(Y)                          max +1 for two inputs
```

```ts
/** Mutual information in bits between two small-integer-coded series. */
export function mutualInformation(xs: number[], ys: number[]): number {
  const n = xs.length
  const joint = new Map<string, number>()
  const px = new Map<number, number>()
  const py = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    const key = `${xs[i]},${ys[i]}`
    joint.set(key, (joint.get(key) ?? 0) + 1)
    px.set(xs[i], (px.get(xs[i]) ?? 0) + 1)
    py.set(ys[i], (py.get(ys[i]) ?? 0) + 1)
  }
  let mi = 0
  for (const [key, count] of joint) {
    const [x, y] = key.split(',').map(Number)
    mi += (count / n) * Math.log2((count * n) / ((px.get(x) ?? 1) * (py.get(y) ?? 1)))
  }
  return mi
}

/** a, b are 0/1 inputs; y is a small-integer outcome code. */
export const synergy = (a: number[], b: number[], y: number[]): number =>
  mutualInformation(a.map((v, i) => v * 2 + b[i]), y) -
  mutualInformation(a, y) -
  mutualInformation(b, y)
```

MI estimates are biased upward (roughly (cells − 1) / (2n ln 2) bits), and the joint term has more cells, so raw synergy leans positive on short histories. Always compare to a permutation null: shuffle y, keep a and b paired.

**Which measure answers what:**

| Question | Measure |
| --- | --- |
| Is the outcome much more likely/larger when both happen than with either alone? | liftOverBest (binary Y), Δ and cell means (numeric Y) |
| Do both add predictive power? | adjusted R² / leave-one-out error, additive model vs best single |
| Is there a pattern pairwise search cannot see (each alone ≈ unrelated)? | positive synergy vs permutation null |

## Group correlation worked example

60 days. A = slept under 6 h, B = 3+ coffees, Y = headache (yes/no), all the same day.

| Cell | Days | Headache days | P(headache) |
| --- | --- | --- | --- |
| neither | 34 | 2 | 0.06 |
| A only | 9 | 1 | 0.11 |
| B only | 11 | 2 | 0.18 |
| both | 6 | 5 | 0.83 |

- Singles: P(Y \| A) = 6/15 = 0.40, P(Y \| B) = 7/17 = 0.41. Pairwise search would report both items as moderate headache links.
- Group: P(Y \| A∧B) = 0.83, so liftOverBest = 0.83 / 0.41 ≈ 2.0. Interaction contrast on the probability scale: (0.83 − 0.11) − (0.18 − 0.06) ≈ 0.60.
- Mutual information: H(Y) ≈ 0.65, I(A;Y) ≈ 0.08, I(B;Y) ≈ 0.11, I(A,B;Y) ≈ 0.20 bits, so **synergy ≈ 0.01 bits**. The singles already carry most of the information, because their link comes almost entirely from the "both" days.
- Conclusion: report the group ("headache on 5 of 6 days with both, 1 of 9 and 2 of 11 with either alone"), *after* a permutation test on liftOverBest or Δ and FDR control. Near-zero synergy is not a reason to hide it. It means pairwise search already noticed something, and the group shows where the effect actually is. Strong positive synergy is reserved for XOR-like patterns that pairwise search misses.

## Removing weekday and trend

Do this per series, before correlating, once there are ≥ 3 weeks of data:

- **Weekday**: subtract that weekday's mean, `v'_d = v_d − mean(v over days with the same weekday)`. This is mandatory for any pair that involves an item with a `schedule`.
- **Trend**: subtract the least-squares line over day index, or correlate first differences `v_d − v_{d−1}` (first differences also remove most lag-1 autocorrelation).

Report the de-seasonalized result, and mention in the UI text when a link disappears after weekday removal ("mostly a weekday pattern").
