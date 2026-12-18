# Sources

All nine were found through Google Scholar (citation counts as shown there in December 2026). Each entry says what the skill takes from it.

## Personal informatics (how self-tracking apps should correlate and present)

1. **Bentley, F., Tollmar, K., Stephenson, P., Levy, L., et al. (2013).** *Health Mashups: Presenting statistical patterns between wellbeing data and context in natural language to promote behavior change.* ACM Transactions on Computer-Human Interaction 20(5), Art. 30. [doi:10.1145/2503823](https://dl.acm.org/doi/abs/10.1145/2503823). Cited by 223.
   - Normalized every stream to one value per day (sum for steps, average for weight).
   - Pairwise Pearson, shown only when p < 0.05 and |r| ≥ 0.5. Deviations shown when more than 1 SD from the mean. Day-of-week differences tested with t-tests.
   - Also analyzed weekly and monthly rollups, which surfaced delayed effects (higher-step weeks followed by weight loss) that daily data hid.
   - Plain-language sentences ("On days when you X, you Y") with "very likely" added at p < 0.01. Users reacted badly to obvious findings.

2. **Jones, S. L., & Kelly, R. (2018).** *Dealing with information overload in multifaceted personal informatics systems.* Human–Computer Interaction 33(1). [doi:10.1080/07370024.2017.1302334](https://www.tandfonline.com/doi/abs/10.1080/07370024.2017.1302334). Cited by 79. (Related: *Finding "interesting" correlations in multi-faceted personal informatics systems*, CHI EA 2016, [doi:10.1145/2851581.2892401](https://dl.acm.org/doi/10.1145/2851581.2892401).)
   - Participants given 39 to 105 correlations each went from "so many, yay" to "analysis paralysis". Obvious and redundant links (steps vs distance, several weather variables) were called junk.
   - Interest was predicted by surprisingness (β = .378), usefulness (β = .370) and positive framing (β = .221), not by statistical strength alone. Filtering cut the list by about 55% and made it rated far more interesting.

3. **Karkar, R., Schroeder, J., Epstein, D. A., Pina, L. R., et al. (2017).** *TummyTrials: A feasibility study of using self-experimentation to detect individualized food triggers.* CHI 2017. [doi:10.1145/3025453.3025480](https://dl.acm.org/doi/abs/10.1145/3025453.3025480) (open copy: [PMC5432136](https://pmc.ncbi.nlm.nih.gov/articles/PMC5432136/)). Cited by 214.
   - An n-of-1 single-case design: each day is randomly assigned to "eat the trigger" or "avoid it" (alternating treatment design), analyzed with a randomization test, and reported in evidence buckets (p < .05, < .10, < .20).
   - Basis for the rule that observational links are "followed by", and that real cause-and-effect needs a randomized self-experiment.

## Statistics (which method for which data)

4. **Bishara, A. J., & Hittner, J. B. (2012).** *Testing the significance of a correlation with nonnormal data: Comparison of Pearson, Spearman, transformation, and resampling approaches.* Psychological Methods 17(3), 399–417. [doi:10.1037/a0028087](https://psycnet.apa.org/journals/met/17/3/399/). Cited by 1,280.
   - Twelve methods compared by simulation. Pearson's test inflates Type I error when both variables are heavy-tailed or skewed.
   - Rank-based inverse normal (rankit) transform, `Φ⁻¹((rank − ½)/n)`, then Pearson, was best overall for n ≥ 20. With n ≤ 10 and extreme non-normality, the permutation test did best. The Spearman t test inflated Type I error at small n.

5. **Dean, R. T., & Dunsmuir, W. T. M. (2016).** *Dangers and uses of cross-correlation in analyzing time series in perception, performance, movement, and neuroscience: The importance of constructing transfer function autoregressive models.* Behavior Research Methods 48, 783–802. [doi:10.3758/s13428-015-0611-2](https://link.springer.com/article/10.3758/s13428-015-0611-2). Cited by 336.
   - Independent series that each carry over from one time step to the next show "nonsense" cross-correlations. The correct significance limit is inflated by `√((1 + ab)/(1 − ab))` for lag-1 autocorrelations a and b.
   - Prewhitening (filter the predictor to remove autocorrelation, apply the same filter to the response) is needed before reading a cross-correlation function. Even then, lead/lag does not settle causality; Granger-style tests and transfer-function models are the next step.

6. **Benjamini, Y., & Hochberg, Y. (1995).** *Controlling the false discovery rate: A practical and powerful approach to multiple testing.* Journal of the Royal Statistical Society B 57(1), 289–300. [doi:10.1111/j.2517-6161.1995.tb02031.x](https://rss.onlinelibrary.wiley.com/doi/abs/10.1111/j.2517-6161.1995.tb02031.x). Cited by 144,605.
   - The step-up procedure used to control the share of false links when testing every pair, lag and group.

## Events and groups

7. **Donges, J. F., Schleussner, C.-F., Siegmund, J. F., & Donner, R. V. (2016).** *Event coincidence analysis for quantifying statistical interrelationships between event time series.* European Physical Journal Special Topics 225, 471–487. [doi:10.1140/epjst/e2015-50233-y](https://link.springer.com/article/10.1140/epjst/e2015-50233-y) (preprint: [arXiv:1508.03534](https://arxiv.org/abs/1508.03534)). Cited by 234.
   - Precursor and trigger coincidence rates with window ΔT and lag τ, which give strength, direction and delay for pairs of timestamped events.
   - Analytic significance under a Poisson null (binomial distribution of coincidences, valid when ΔT ≪ T/N). For non-Poisson event series, use surrogate or Monte Carlo nulls. Aggregated rates combine several series pairs.
   - Implemented in the R package CoinCalc (Siegmund et al., 2017, also on Scholar).

8. **Anastassiou, D. (2007).** *Computational analysis of the synergy among multiple interacting genes.* Molecular Systems Biology 3:83. [doi:10.1038/msb4100124](https://pmc.ncbi.nlm.nih.gov/articles/PMC1828751/). Cited by 236.
   - Synergy `Syn(G1,G2;C) = I(G1,G2;C) − [I(G1;C) + I(G2;C)]`. Positive means cooperative, negative means redundant, and it can be maximal when each input alone is unrelated to the outcome (XOR case).
   - Continuous inputs are binarized and probabilities come from state-count tables. A set of inputs can be decomposed into its synergistic and redundant parts.

9. **Agrawal, R., Imieliński, T., & Swami, A. (1993).** *Mining association rules between sets of items in large databases.* ACM SIGMOD 1993. [doi:10.1145/170035.170072](https://dl.acm.org/doi/abs/10.1145/170035.170072). Cited by 27,820.
   - Support and confidence for rules X∧Y → Z, and the pruning idea that an itemset can only be frequent if all its subsets are (later formalized as Apriori). The skill uses this for group search: days are "transactions" and items are the logged events. Lift over the best single item is the standard extension for judging whether the combination adds anything.
