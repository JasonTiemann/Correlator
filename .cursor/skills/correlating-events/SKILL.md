---
name: correlating-events
description: Research-backed rules for correlating Correlator's tracked items (yes/no, timestamp counts and clock times, values/percents, Google Health metrics, sub-category options), including lagged cause-and-effect checks and group correlations where two or more items together predict an outcome better than either alone. Use when working on src/lib/correlation.ts, CorrelationPage, CorrelationGraph, correlation thresholds, significance, lags, "obvious" pair filtering, or when the user asks how to correlate, compare or combine items.
---

# Correlating events in Correlator

Correlator looks for relationships between one person's tracked items (an n-of-1 dataset, usually 7 to 365 days long). The published research agrees that for this kind of data the **choice of statistic depends on the kind of data being correlated**, that **autocorrelation and multiple testing produce most false findings**, and that **users are overwhelmed by many or obvious results**. The rules below apply that research to this repo's data model. Sources are in [sources.md](sources.md). Formulas and zero-dependency TypeScript snippets are in [reference.md](reference.md).

Before changing anything, read `src/lib/correlation.ts` (how series are built and tested) and the data-model section of `AGENTS.md`.

## 0. What is implemented

| Concern | Where | Notes |
| --- | --- | --- |
| Series kinds `binary` / `count` / `continuous` / `bounded` / `timeOfDay` | `buildAllSeries` in `correlation.ts` | Time features: one `@time` series when ≥ 80% of days have a single event, otherwise `@first` and `@last`. |
| Day-level pairs, lags 0..3 (`PairFinding`) | `correlation.ts` | B × B: phi, p = max(Fisher, t on n_eff). Everything else: rankit r, t test on n_eff. Yes/no sides get a with/without `contrast`. |
| Lag confirmation | `survivesPrewhitening` | A lagged link must keep its sign and p ≤ .05 after AR(1) prewhitening. |
| Small samples (< 20 days) | `holdsUpInSmallSample` | Seeded permutation test must also pass. |
| Weekday confound | `isWeekdayPattern` | Flags (does not hide) links that keep less than half their r, or flip sign, after removing weekday means; shown last. |
| Duplicates | `collapseTimeVariants` | One clock-time variant per item pair; same-day time ↔ time links are dropped when a trigger between the items explains them. |
| Within-hours triggers (`TriggerFinding`) | `eventCoincidence.ts` | Same-day ECA, 3 h window, day-shuffled surrogates (999, extended to 9,999 for strong candidates). |
| Groups of two (`GroupFinding`) | `groupCorrelation.ts` | Median-split conditions, 2×2 cells. BH on the standout cell vs all other days (Fisher / t on n_eff, ×4 for picking the cell), must beat the best single condition by 0.1 in r, then an interaction permutation test confirms. Max 10. With ~10 items (~250 group tests) expect to need about 3 months of data. |
| Stats primitives | `stats.ts` | rankit, inverse normal, Fisher, BH, effective n, seeded PRNG, permutation p. |
| Wording | `correlationText.ts`, `FindingCard.tsx` | "followed by", contrasts, cell counts, confidence hedge from q. |

Not implemented yet (good next steps): threshold-event series from values, categorical × categorical (Cramér's V) beyond per-option breakdowns, weekly/monthly aggregates for slow effects, 3-item groups, groups at lag 1, and T × T groups.

## 1. Event types

Every item becomes one or more *analysis series*. Classify each series before choosing a statistic.

| Kind | Comes from | Per-day value | Distribution notes |
| --- | --- | --- | --- |
| **Binary** (B) | `boolean` items, boolean breakdowns, boolean schedules | 1 / 0 | Two values only. Logged days stamped at noon, so no time of day. |
| **Count** (C) | `timestamp` items and their breakdowns | number of events | Whole numbers, many zeros, right-skewed, many ties. |
| **Times** (T) | `timestamp` items (the `HH:mm` list per day in `Daily`) | a set of clock times | A point process. The only intra-day timing Correlator keeps. |
| **Continuous** (V) | `value` items (time-weighted or latest), Health rollups, sleep | a real number | Health sums (steps, kcal) are skewed. Sleep is keyed by **wake-up date**. |
| **Bounded** (V-b) | `value` items with both `min` and `max` (percent, 0-100 energy, 1-5 rating) | a number in a range | Treat as ordinal: ceiling/floor effects and uneven spacing are common. |
| **Categorical** (N) | the option chosen in a sub-category (`choices`) | one label per day (or several) | Nominal. The code already turns each option into its own breakdown series. |

Derived series, built from the above when a pair needs them:

- **Time features** from T: first time, last time and mean clock time of the day (minutes since midnight), and the gap to the next day's first event. These are V series (for example "time of last coffee").
- **Threshold events** from V: days more than 1 SD above or below that item's own mean (Health Mashups' "deviation" rule) or above a user-set cut. These are B series, useful for "bad sleep days" or "high pain days".

Also account for these hidden drivers, which are not items:

- **Day of week.** Health Mashups found weekday effects everywhere. Items with a weekly `schedule` are *mostly a weekday indicator* until overridden, so any pair with a scheduled item is confounded by weekday.
- **Trend.** Two items that both drift over the months correlate even when unrelated.
- **Logging gaps.** Inside an item's span, a boolean without an entry counts as 0 (did not happen, or forgot to log?), while a value day without a reading is missing. Outside the span, days are missing, not zero (see `buildAllSeries`).

## 2. Pairwise methods for every combination

General rule from Bishara & Hittner (2012): Pearson's *p*-value is unreliable on skewed or heavy-tailed data. For n ≥ 20 days, use **rankit correlation** (rank-based inverse normal transform of both series, then Pearson). When n < 20 *and* the data is badly skewed, use a **permutation test**. Pearson on a 0/1 series is the point-biserial (or phi) coefficient, so one correlation engine covers all types, as long as the **test** and the **wording** change with the types.

| Pair | Effect size to compute | Significance test | Say it as |
| --- | --- | --- | --- |
| B × B | phi (Pearson on 0/1) **and** risk difference P(Y\|X) − P(Y\|¬X) | Fisher exact test on the 2×2 table | "On days you X, Y happened 70% of the time vs 20%." |
| B × C | rank-biserial or mean-count difference | Permutation (or Mann-Whitney) | "On X days you log 2.1 Y vs 0.8." |
| B × V | point-biserial r, mean difference, Hedges g | Welch t if roughly normal, else permutation | "On X days your Y averages 7.2 vs 6.4." |
| B × T | difference in a time feature of T on X vs non-X days | Permutation | "On X days your first Y is 45 min later." |
| B × N | Cramér's V over option × yes/no | Fisher/chi-squared (exact when any cell < 5) | "On X days you mostly choose 'A lot'." |
| C × C | rankit r (Kendall tau-b for heavy ties, small n) | t test on rankit r (n ≥ 20), else permutation | "More X events go with more Y events." |
| C × V | rankit r | as above | "Days with more X have higher Y." |
| C × T | rankit r against a time feature | as above | "More X on days your last Y is later." |
| C × N | Kruskal-Wallis across options, epsilon² | Permutation | "You log more X on 'Healthy: No' days." |
| V × V | rankit r (Pearson only if both look normal) | t test on r; permutation if n < 20 and skewed | "Higher X goes with higher Y." |
| V × T | rankit r against a time feature | as above | "Later last X goes with less sleep." |
| V × N | Kruskal-Wallis (or one-way ANOVA), epsilon² / eta² | Permutation | "Y is higher on 'A lot' days." |
| T × T | **event coincidence analysis** (precursor and trigger rates within a window ΔT, optional lag τ) | Day-shuffle surrogates (preferred) or Poisson binomial test | "70% of Y events came within 3 h after an X." |
| T × N | Kruskal-Wallis on a time feature across options | Permutation | "Your first X is earlier on 'Work: Office' days." |
| N × N | Cramér's V (different items only) | Chi-squared / Fisher, permutation when sparse | "'Meal: Large' days tend to be 'Mood: Low' days." |

Notes:

- **Bounded values** use the V rules but always through ranks (rankit or Spearman), never raw Pearson, because the scale is ordinal and piles up at the ends.
- **Minimum data.** Skip a pair (and say "needs more data") unless it has ≥ 7 overlapping days, and for anything with a B side, at least 3 days (preferably 5) in the *smaller* group. A 2×2 table with an empty cell gives no evidence. Critical |r| at p = .05 is large with few days: n = 7 → .75, 10 → .63, 14 → .53, 20 → .44, 30 → .36, 60 → .25.
- **Same item.** Never correlate an item with its own breakdowns or two breakdowns of the same item. Full option combinations are already their own `Daily` columns.
- **Event coincidence analysis** is the right tool for "does X trigger Y within hours". It counts the share of Y events preceded by an X within ΔT (the *precursor* rate) and the share of X events followed by a Y (the *trigger* rate). The difference between the two gives direction. The Poisson null assumes sparse, uniformly random events (ΔT ≪ T/N). Daily habits like coffee violate that, so the test must **shuffle whole days**: keep each day's clock times but pair X's day with a random other day's Y. That keeps everyday rhythms (coffee mornings, afternoon headaches) and only rewards same-day timing. Formulas are in [reference.md](reference.md#event-coincidence-analysis).

## 3. Lags and direction (cause → effect)

Correlator tests lags of 1..`MAX_LAG_DAYS` and calls a link causal when one direction clearly beats the other. Dean & Dunsmuir (2016) show why that is fragile: **two unrelated series that each carry over from day to day (weight, sleep debt, mood) produce large spurious cross-correlations at many lags**, and the usual p-value limit ±1.96/√n is far too lenient. Rules:

1. **Adjust for autocorrelation before trusting p.** With lag-1 autocorrelations a (of X) and b (of Y), use an effective sample size n_eff = n·(1 − ab)/(1 + ab) (capped at n). Alternatively, **prewhiten**: filter X with its own AR(1) coefficient, apply the same filter to Y, then cross-correlate. Only compare lags after doing this.
2. **Lag is relative to date keys, not to real time.** Sleep on date D is the night *ending* on D, so "sleep → energy on the same date" is already forward in time, while "caffeine on D → sleep" shows up on D + 1. Events after midnight belong to the next date.
3. **Temporal precedence is not causation.** A lag that wins is "X tends to come before Y". Describe it as "followed by", never "causes". Granger-style tests (does X's past improve a prediction of Y beyond Y's own past?) are the stronger version of this check. A real causal test needs a randomized self-experiment (TummyTrials randomizes each day to A or B and analyzes with a randomization test); suggest that to the user rather than claiming cause.
4. **Slow effects** (steps → weight) are invisible day to day. Health Mashups found them by also correlating **weekly and monthly** aggregates. Use a rolling 7-day mean of X against Y, or weekly totals, before adding more daily lags.
5. **Respect `role`**: two `cause` or two `effect` items are never paired, and a `cause` item only leads, never follows.

## 4. Group correlations (2+ items together)

Here the question is whether several items *together* are a better indicator of an outcome Y than any one of them alone. There are two different answers, and the skill must report which one was found:

- **Additive ("both help").** A and B each carry some independent information, so together they predict Y better than either alone. Test: multiple regression Y ~ A + B vs the best single predictor, using *adjusted* R² or leave-one-out prediction error. Say "A and B together explain more of Y than either alone."
- **Synergy ("only together").** The combination does something neither part does: poor sleep plus caffeine gives a headache, but neither alone does. Anastassiou (2007) defines it as `Syn(A,B;Y) = I(A,B;Y) − I(A;Y) − I(B;Y)`: positive means cooperative, negative means redundant (overlapping information). Extreme synergy can exist when each part alone has **zero** correlation with Y, so a pairwise-only search can never find it.

Do not require positive synergy before showing a group. When both items already correlate with Y, synergy can be close to 0 even though the combination is a far better indicator (83% vs 41% in the worked example). Use lift over the best single item (or the interaction contrast) to decide "better together", and use synergy to find groups that pairwise search misses.

Practical procedure (works for every type once inputs are made binary):

1. **Choose candidates.** Outcome Y is any series allowed as an effect. Inputs are 2 (at most 3) series allowed as causes, from **different items**, not an obvious pair, not disallowed. Binarize inputs: B as is, C as "any event", V and T features by median split (or a threshold event). Align each input at the same lag (0 or 1 day) relative to Y.
2. **Build the 2×2 table of days**: neither, A only, B only, both. Require ≥ 3 days per cell (apply the same **support** idea as Agrawal et al.'s association rules: a rule that covers too few days is noise). Prune like Apriori: if A∧B has too little support, every superset (A∧B∧C) does too, so skip it.
3. **Compute the interaction.**
   - Continuous/count Y: interaction contrast `(Ȳ_both − Ȳ_Aonly) − (Ȳ_Bonly − Ȳ_neither)`, or the A×B term in `Y ~ A + B + A·B`.
   - Binary Y: association-rule **confidence** P(Y | A∧B) and **lift over the best single item** P(Y | A∧B) / max(P(Y | A), P(Y | B)). A group is only interesting when that lift is clearly above 1.
   - Any types: synergy in bits from the same counts (normalize by H(Y) for a 0..1 scale).
4. **Test with permutations.** Shuffle Y across days (keeping A and B together) at least 999 times and recompute the statistic. Mutual-information estimates are biased *upward*, more so for the joint table, so a raw positive synergy on a few weeks of data means nothing without this null.
5. **Report only groups that beat every member.** The group's effect must exceed each single item's effect *and* pass the permutation test after false-discovery control (next section). Otherwise show the single-item link instead.

Say it as: "Headaches follow days with **both** under 6 h sleep **and** 3+ coffees (5 of 6 days), but rarely either alone (1 of 9, 2 of 11)." Always show the four cell counts, because they are what make a group finding believable. Worked example: [reference.md](reference.md#group-correlation-worked-example).

For T × T groups, the event-coincidence version counts Y events preceded by **both** an A and a B within ΔT, tested with the same day-shuffle surrogates.

## 5. Multiple testing and what to show

With k series and L lags, Correlator runs about k(k−1)/2 × (2L + 1) tests: 20 series at 3 lags is 1,330 tests, so p ≤ 0.05 alone produces about 66 false "links" from pure noise. Group search multiplies that.

- Control the **false discovery rate** with Benjamini-Hochberg at q = 0.10, **separately for each family** (day-level pairs at every lag, within-hours triggers, groups). One pooled family would let the thousands of group tests drown every pair. Keep raw p for display only.
- Feed BH **analytic p-values** (t on n_eff, Fisher, and for groups the standout cell's test). A permutation p-value cannot go below 1/(rounds + 1), so with thousands of tests it could never survive BH. Use resampling as a **confirmation** step on survivors instead (prewhitening for lags, permutation for small samples and groups). Triggers are the exception: their surrogate p goes into BH directly, with adaptive rounds up to 9,999 so strong ones can pass.
- Keep the effect-size floor as well (the current code uses |r| ≥ 0.3; Health Mashups used 0.5). Significance alone is not enough once there are many days.
- Collapse duplicates: when a lag-1 and lag-2 link between the same pair both pass, show the best one. When an item and its breakdown both pass against the same Y, prefer the more specific one only if it is clearly stronger.
- Filter **obvious** pairs (`isObviousPair`): Jones & Kelly found users call them junk ("you're more active when you have more steps"), and Bentley et al. reported the same. Extend `OBVIOUS_HEALTH_PAIRS` rather than special-casing in the UI.
- Rank what is shown. Jones & Kelly found that strength is *not* what users value most: surprisingness, usefulness (can act on it) and positive framing predicted interest, and a filtered list (about 55% fewer) was rated far more interesting. Prefer links with a manual item (actionable) over Health-vs-Health, and cap the default list.
- Phrase results in plain language with a hedge tied to evidence, following Health Mashups: "On days when you X, you Y", with "likely" / "very likely" (for example q < 0.05 / q < 0.01). Never "X causes Y".

## 6. Pipeline checklist

Copy this when implementing or reviewing correlation code:

```
- [ ] Build series from `dailyValue` per item span; classify each as B / C / T / V / V-b / N
- [ ] Decide how scheduled days, no-entry boolean days and gaps are treated (and say so)
- [ ] Optional: remove weekday means and linear trend from each series (≥ 3 weeks of data)
- [ ] Pick statistic + test from the pair table; enforce minimum days and group sizes
- [ ] Lags: adjust n for autocorrelation (or prewhiten) before comparing lags
- [ ] Groups: binarize, 2x2 support, interaction/lift/synergy, permutation null
- [ ] Benjamini-Hochberg per family (pairs, triggers, groups) on analytic p; resample only survivors
- [ ] Effect-size floor, obvious/disallowed/same-item filters, de-duplicate lags
- [ ] Plain-language sentence + counts/means + hedge; "followed by", never "causes"
- [ ] Unit tests with synthetic data (see below); `npm run lint`, `npm test`, `npm run build`
```

## 7. Repo rules for this code

- Statistics are **pure functions in `src/lib/`** (`correlation.ts` or a sibling such as `lib/stats.ts`) with `*.test.ts` next to them. No npm statistics package: `react` and `react-dom` stay the only runtime dependencies. [reference.md](reference.md) has dependency-free rankit, inverse-normal, Fisher, Benjamini-Hochberg, ECA and synergy code in the repo's style.
- Permutation and surrogate tests need a **seeded PRNG** so tests are deterministic, and a budget: run a cheap screen (rankit r with n_eff) first and permute only the survivors. This runs on phones inside `useMemo`: a full run over ~25 series and 180 days takes about 0.2 s on a desktop (most of it rank transforms and trigger surrogates). Re-measure when adding tests, and move it to a Web Worker if it grows.
- Test with synthetic data: independent AR(1) series must **not** produce links. A planted same-day, lagged, trigger-window or A∧B-only effect **must** be found. Skewed counts must not inflate false positives.
- Only daily aggregates survive in the sheet (values: one synthetic entry per day; times: `HH:mm`; booleans: noon). Do not design methods that need intra-day value readings or boolean times.
- New user-facing settings (window ΔT, FDR level) go in `Settings` and follow the Settings migration rules in `AGENTS.md`.

## Additional resources

- [reference.md](reference.md): formulas, TypeScript snippets, worked group example
- [sources.md](sources.md): the Google Scholar sources and what each one contributes
