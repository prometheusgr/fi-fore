# Benchmarks: needs, wants and investments

Published reference ratios for fi-fore, so a household's mix can be compared with something
sourced instead of a rule of thumb. Nothing here is computed from a fi-fore household; the
dataset ships inside the app and is read locally, with no network call.

- Dataset: `src/data/benchmarks/ce-2024-us.json`
- Source rows: `src/data/benchmarks/ce-2024-us.source.csv`

## Where the app reads it

- **Needs-first reading** (Month › How it adds up): `needsBenchmarkForBand()` in
  `src/services/incomeBand.ts` maps the household's `benchmark_income_band` preference (`q1`…`q5`,
  unset by default) to that quintile's `buckets.needs.shareOfPretaxIncome`. When the household's
  Needs share of income sits above it for `NEEDS_FIRST_STREAK_MONTHS` (3) complete months in a row,
  Mix reads Needs first: the Needs ratio, the margin left (income minus Needs, per month) and the
  three largest Needs categories. Unset band, or a period that has not started: no reading. The
  card stays dismissed once dismissed (`needs_first_dismissed` preference). fi-fore's income is
  usually take-home pay while the band figure is a share of pre-tax income, so the comparison leans
  toward showing the reading; the footnote names the basis.
- **Income-band benchmark** (Month › How it adds up): the household picks a band under the
  50/30/20 chart (`renderIncomeBandPicker()`, `src/views/components/IncomeBandPicker.ts`), shown as
  the published lower bounds of income before taxes; fi-fore stores only `q1`…`q5` in
  `benchmark_income_band`, never an income. With a band set, every ratio legend (actuals, forecast,
  plan) adds `band N%` after share and target, from `bandBenchmark()` in `src/services/incomeBand.ts`:
  the `shareOfPretaxIncome` series for needs, wants and savings. The share-of-expenditures series is
  never shown beside an income ratio. One footnote under the chart (`benchmarkFootnotes()` in
  `src/services/benchmarkCopy.ts`) names the source, the pre-tax basis against take-home ratios, the
  savings floor caveat and, for the two lowest bands, why figures run above 100%; a test runs every
  line through `assertCalibrationCopy()`, which rejects percentiles, rankings and dollar amounts. Unset band: a
  single prompt and the chart as before. Picking a band also turns on the needs-first reading above.

## Sources

| Item                | Value                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Publisher           | U.S. Bureau of Labor Statistics, Consumer Expenditure Surveys (CE)                                                                                                                                                                                                                                                                                                        |
| Reference period    | Calendar year 2024                                                                                                                                                                                                                                                                                                                                                       |
| Release             | *Consumer Expenditures--2024*, released **2025-12-19** (USDL-25-1586) — <https://www.bls.gov/news.release/cesan.nr0.htm>                                                                                                                                                                                                                                                  |
| Quintile workbook   | Table 1101, *Quintiles of income before taxes: Annual expenditure means, shares, standard errors, and relative standard errors, Consumer Expenditure Surveys, 2024* — <https://www.bls.gov/cex/tables/calendar-year/mean-item-share-average-standard-error/cu-income-quintiles-before-taxes-2024.xlsx>                                                                       |
| Retrieved           | **2026-10-23**, via the Internet Archive snapshot `20260516091712id_` of that bls.gov URL (`bls.gov` refused the direct download); file SHA-256 `05640c17c51547efd7ee9fb4c4e22e5c9062f6988d2c4b75e7013e27ad7ff6b5`, recorded in the dataset                                                                                                                                     |
| All-CU detail       | Table 2500, *All consumer units: Annual expenditure means, shares, standard errors, relative standard errors, and weekly (D) or quarterly (I) percent reporting, Consumer Expenditure Surveys, 2024* — <https://www.bls.gov/cex/tables/calendar-year/mean/cu-all-detail-2024.xlsx>. Retrieved **2026-10-23** via Internet Archive snapshot `20251220081353id_`; SHA-256 `6efdb40841f80cbda56b59039a5a0b1dafceccaaebb686443fb233246fb553ad`, identical across every archived snapshot |
| Checkpoint          | All-consumer-unit column cross-checked against Table B of the release; the dataset reproduces it to the published decimal                                                                                                                                                                                                                                                 |

The release page supplies the headline means (income before taxes, total annual expenditures)
and the all-consumer-unit component shares in Table B. Every per-item and per-quintile share in
the dataset comes from the published quintile workbook, Table 1101 — none is estimated from the
national averages. Table 2500 adds four sub-lines that Table 1101 does not split, published for all
consumer units only (see [Social Security and support payments](#social-security-and-support-payments)).
Source rows carry a `table` column (`1101` or `2500`).

## Item → bucket mapping

Each CE line used here is assigned to exactly one bucket. The mapping is the configuration:
it is fixed, cited and justified one line at a time in the dataset (`items[]`). Changing it is a
data revision with a new retrieval date, not an edit in place.

| CE line (Table 1101)                  | Bucket | Why                                                                     |
| ------------------------------------- | ------ | ----------------------------------------------------------------------- |
| Housing                               | needs  | Shelter, utilities, household operations — non-discretionary short run  |
| Food at home                          | needs  | Groceries; the away-from-home variant is the discretionary swap         |
| Food away from home                   | wants  | Restaurant and takeout meals                                            |
| Transportation                        | needs  | Vehicle purchase, operation, insurance, public transit; commuting       |
| Healthcare                            | needs  | Insurance, medical services, drugs, supplies                            |
| Apparel and services                  | needs  | Clothing, footwear and their care at this level of aggregation          |
| Personal care products and services   | needs  | Hygiene and personal care services                                      |
| Education                             | needs  | Tuition, fees, supplies                                                 |
| Entertainment                         | wants  | Fees, admissions, hobbies, pets, entertainment equipment                |
| Cash contributions                    | wants  | Charitable, religious and gift giving, plus alimony and child support   |
| Miscellaneous                         | wants  | CE residual: legal, accounting, funeral and other services              |
| Alcoholic beverages                   | wants  | Alcohol                                                                 |
| Tobacco products and smoking supplies | wants  | Tobacco                                                                 |
| Reading                               | wants  | Books, subscriptions, reading materials                                 |
| Personal insurance and pensions       | savings | Retirement, pensions, Social Security payroll deductions, life insurance |

`Personal insurance and pensions` is the only savings line, and it carries its two published
sub-lines (`Retirement, pensions, and Social Security`, `Life and other personal insurance`) as
a breakdown. Their rounded parts (11.7 + 0.7) sum to 12.4 against the parent's 12.5 — BLS rounds
each line before publication, so the parts do not have to add to the parent.

### Social Security and support payments

Two lines hold amounts that do not fit their bucket, and Table 1101 cannot separate them by
quintile. Table 2500 separates them for all consumer units:

| Line (all consumer units)          | Sub-line (Table 2500)                                   | Mean   | Share of spend |
| ---------------------------------- | ------------------------------------------------------- | ------ | -------------- |
| Personal insurance and pensions    | Deductions for Social Security                          | 6,684  | 8.5 of 12.5    |
| Cash contributions                 | Alimony, child support, support for college students    | 352    | 0.5 of 2.9     |

- **Social Security payroll deductions** are a mandatory tax, not saving, and they are two thirds
  of the savings line. The dataset keeps the line in savings so every band uses one mapping, records
  the sub-line under `items.personalInsuranceAndPensions.allConsumerUnitDetail`, and derives
  `buckets.savings.excludingSocialSecurity` for all consumer units: **4.0 percent of spend, 3.0
  percent of pre-tax income**. Compare a household's investing with that figure, not with 12.5.
- **Support payments** (alimony, child support, support for students living away) are obligations,
  not choices. At 0.5 points they stay in wants; moving them would shift needs to 72.4 and wants
  to 15.0 for all consumer units.

Neither split is applied to the quintiles. BLS publishes no quintile cut of Table 2500, and scaling
the national ratio onto quintiles is exactly the estimate this dataset refuses to make.

## Derivation

Two series are written into the file, and they are different numbers on purpose.

1. **`shareOfExpenditures`** — per-item values are published CE shares of that band's total
   annual expenditures. A bucket is the sum of its item shares. Provenance `bls-published`.
2. **`expenditureToIncomeRatio`** — `meanAnnualExpenditures / meanIncomeBeforeTaxes`, both
   published means for the band.
3. **`shareOfPretaxIncome`** — `shareOfExpenditures × expenditureToIncomeRatio`.
4. **`buckets.savings.excludingSocialSecurity`** (all consumer units only) — savings share minus
   the Table 2500 Social Security share, in both series. Provenance `fi-fore-derived`.

```
all consumer units:  needs 71.9% × (78,535 / 104,207 = 0.7536) = 54.2%
                     wants 15.5% × 0.7536                      = 11.7%
                     savings 12.5% × 0.7536                     =  9.4%
                     savings excl. Social Security
                       (12.5 − 8.5 = 4.0%) × 0.7536            =  3.0%
```

Series 1 answers "of what this household spends, how much is needs". Series 2 answers "of what
this household earns before tax, how much goes to needs" — the one comparable to fi-fore's
needs/wants/savings ratios. **Series 2 is our derivation, not a BLS-published figure.** CE
publishes no needs/wants/savings split at all, and no bucket share of income; reproducing the
arithmetic does not make it a published statistic, so every pre-tax number in the dataset and
in any UI built on it must carry that label.

### Where fi-fore's defaults depart from this mapping

fi-fore's own category defaults (`STARTER_TREE` in `src/services/defaultCategoryBuckets.ts`) are not
this dataset. They share the intent — needs are what you must pay, wants what you choose — but three
lines land differently from the CE mapping above, each on purpose. Read a household's ratio against
the benchmark knowing this: the same dollars can appear in a different bucket on each side.

| fi-fore category                 | fi-fore bucket | CE line(s)                                                    | CE bucket | Why fi-fore differs                                                                                                                                  |
| -------------------------------- | -------------- | ------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clothing/Shoes                   | wants          | Apparel and services                                          | needs     | A replacement coat is a need, a fourth pair of shoes is not; CE cannot split the line, fi-fore defaults the whole line to the discretionary side      |
| Personal Care                    | wants          | Personal care products and services                           | needs     | Same split: CE bundles soap with salon visits; fi-fore treats the category as the discretionary end it usually is for its users                      |
| Insurance (incl. life insurance) | needs          | Personal insurance and pensions (its life-insurance sub-line) | savings    | Life insurance protects the household; it is not saving. Taking it out of savings moves a household's savings share toward CE's excluding-Social-Security figure, not away from it |

Consequences when comparing:

- **Needs reads lower, Wants reads higher** for a household that files clothing and personal care
  under their fi-fore defaults. Do not read a needs share below the benchmark as under-spending on
  necessities until those two categories are checked.
- **Savings reads lower by the life-insurance premium**, which fi-fore counts in Needs. CE's savings
  line is already mostly Social Security payroll deductions (see below); fi-fore's is closer to
  voluntary saving once life insurance sits outside it.
- Every other fi-fore default matches the CE side it maps to (groceries and rent to needs,
  restaurants, entertainment and travel to wants, investments and retirement contributions to savings).

These are fixed defaults, not a household setting: a household that disagrees remaps the category on
Categories (the bucket chip's picker), which clears its *assumed* mark and moves its spending to the chosen bucket.

## Results (percent)

| Band               | Income before taxes | Expenditures | Exp/Income | Needs exp. | Wants exp. | Savings exp. | Needs pre-tax | Wants pre-tax | Savings pre-tax |
| ------------------ | ------------------- | ------------ | ---------- | ---------- | ---------- | ----------- | ------------- | ------------- | -------------- |
| All consumer units | 104,207             | 78,535       | 0.7536     | 71.9       | 15.5       | 12.5        | 54.2          | 11.7          | 9.4            |
| Lowest 20 percent  | 16,658              | 35,046       | 2.1039     | 83.8       | 14.3       | 2.0         | 176.3         | 30.1          | 4.2            |
| Second 20 percent  | 42,925              | 50,054       | 1.1661     | 79.4       | 15.0       | 5.4         | 92.6          | 17.5          | 6.3            |
| Third 20 percent   | 74,474              | 66,900       | 0.8983     | 75.5       | 15.3       | 9.3         | 67.8          | 13.7          | 8.4            |
| Fourth 20 percent  | 121,548             | 89,972       | 0.7402     | 71.5       | 15.2       | 13.3        | 52.9          | 11.3          | 9.8            |
| Highest 20 percent | 264,510             | 150,342      | 0.5684     | 65.7       | 16.2       | 18.1        | 37.3          | 9.2           | 10.3           |

Quintile lower income bounds (published): second $29,932, third $57,452, fourth $94,511,
highest $155,925.

Every savings column above includes Social Security payroll deductions. For all consumer units,
savings excluding Social Security is 4.0 percent of spend and 3.0 percent of pre-tax income.

Only the **all consumer units** row is a sensible benchmark to compare one household against.
The quintile rows describe group averages whose expenditure-to-income ratio moves with income
reporting, not a target.

## Limitations

The dataset's `caveats[]` array repeats these; read them as part of the data, not as fine print.

- **CE measures expenditures, not income.** Income before taxes is a separate estimate from the
  same survey respondent, not an administrative record; the ratio of the two is a survey
  artefact as much as a behaviour.
- **The savings share is mostly not money saved.** It counts retirement and pension contributions,
  Social Security payroll deductions and life insurance. Social Security alone is 8.5 of the
  12.5 points for all consumer units, so the savings column overstates voluntary saving; use the
  excluding-Social-Security figure (4.0 / 3.0) for all consumer units. No quintile equivalent is
  published.
- **CE does not measure savings transfers.** Money moved to a brokerage, savings account or
  real-estate down payment is not an expenditure in CE, so even the excluding-Social-Security
  figure understates a household that invests outside retirement plans. A household investing
  20 percent of income through a brokerage is not measured as investing.
- **Cash contributions include obligations.** Alimony, child support and support for college
  students are 0.5 of the 2.9 points for all consumer units; they sit in wants with the giving
  they are published under.
- **National, not local.** These are U.S. averages across all consumer units. There is no
  region, metro, age, tenure or household-size cut in this slice, and local housing costs move
  the needs share more than anything else here.
- **Per-quintile item shares come from the published quintile workbook**, Table 1101, not from
  scaling the all-consumer-unit column. The differences are large (housing 41.6 percent of
  spend in the lowest quintile against 29.3 in the highest), so estimating them from the
  national average would be wrong, not merely imprecise.
- **Where expenditures exceed income the pre-tax series breaks down.** In the lowest quintile
  reported spending is 2.10× reported income, so "needs, percent of pre-tax income" reads 176.3.
  That is income under-reporting, dissaving and transfer income showing through, not a
  household on a 176 percent budget. The dataset flags those bands with
  `expendituresExceedIncome: true`.
- **Rounding.** BLS publishes each item share already rounded to one decimal, and buckets are
  sums of those published values, so a band can total 99.8–100.1 rather than 100.0.
- **2024-specific.** BLS could not produce after-tax income for 2024 (its tax model was not
  updated), so there is no after-tax denominator here. Mean estimates with a relative standard
  error of 25 percent or more are published flagged rather than suppressed, and a few of the
  small lines (reading, tobacco in higher quintiles) are in that band.

## Revision policy

A new CE release (or a corrected workbook) is a new dataset, not an edit: bump `period`, add the
new file, keep the old one, and record the new retrieval date and SHA-256. The mapping table
changes only with a stated reason in the change that makes it.
