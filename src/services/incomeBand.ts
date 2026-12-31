import benchmarks from "../data/benchmarks/ce-2024-us.json";
import type { UserPreferenceService } from "./UserPreferenceService";

// A label only: fi-fore never asks for, stores or infers the household's income (#615).
export const INCOME_BAND_PREFERENCE = "benchmark_income_band";

export const INCOME_BAND_IDS = ["q1", "q2", "q3", "q4", "q5"] as const;
export type IncomeBandId = (typeof INCOME_BAND_IDS)[number];

// The picker's "Don't compare" choice: clears the band.
export const CLEAR_INCOME_BAND = "none";

const DATASET_BAND: Record<IncomeBandId, string> = {
  q1: "lowest",
  q2: "second",
  q3: "third",
  q4: "fourth",
  q5: "highest",
};

export interface IncomeBand {
  id: IncomeBandId;
  lowerBound: number | null;
  upperBound: number | null;
}

// Income-rebased series: each bucket as a share of the band's pre-tax income (docs/BENCHMARKS.md › Derivation).
export interface BandBenchmark {
  band: IncomeBandId;
  needs: number;
  wants: number;
  savings: number;
  expendituresExceedIncome: boolean;
}

function datasetBand(id: IncomeBandId) {
  const entry = benchmarks.bands.find((band) => band.id === DATASET_BAND[id]);
  if (!entry) throw new Error(`Benchmark dataset has no band ${DATASET_BAND[id]}`);
  return entry;
}

// The published bounds are whole dollars, so a band ends one dollar below the next one's start.
export const INCOME_BANDS: IncomeBand[] = INCOME_BAND_IDS.map((id, index) => {
  const next = INCOME_BAND_IDS[index + 1];
  const nextLower = next ? datasetBand(next).lowerBoundIncomeBeforeTaxes : null;
  return { id, lowerBound: datasetBand(id).lowerBoundIncomeBeforeTaxes, upperBound: nextLower === null ? null : nextLower - 1 };
});

export function isIncomeBand(value: unknown): value is IncomeBandId {
  return typeof value === "string" && (INCOME_BAND_IDS as readonly string[]).includes(value);
}

// undefined: not a choice the picker offers; null: stop comparing.
export function parseBandChoice(value: unknown): IncomeBandId | null | undefined {
  if (value === CLEAR_INCOME_BAND) return null;
  return isIncomeBand(value) ? value : undefined;
}

export function bandBenchmark(band: string | null): BandBenchmark | null {
  if (!isIncomeBand(band)) return null;
  const { buckets, expendituresExceedIncome } = datasetBand(band);
  return {
    band,
    needs: buckets.needs.shareOfPretaxIncome,
    wants: buckets.wants.shareOfPretaxIncome,
    savings: buckets.savings.shareOfPretaxIncome,
    expendituresExceedIncome,
  };
}

// Pre-tax series, the one #615 sets beside an income-based ratio; fi-fore's income is usually take-home.
export function needsBenchmarkForBand(band: string | null): number | null {
  return bandBenchmark(band)?.needs ?? null;
}

export async function loadIncomeBand(preferences: UserPreferenceService): Promise<IncomeBandId | null> {
  const band = await preferences.getPreference(INCOME_BAND_PREFERENCE);
  return isIncomeBand(band) ? band : null;
}

export async function saveIncomeBand(preferences: UserPreferenceService, band: IncomeBandId | null): Promise<void> {
  if (band === null) await preferences.clearPreference(INCOME_BAND_PREFERENCE);
  else await preferences.setPreference(INCOME_BAND_PREFERENCE, band);
}
