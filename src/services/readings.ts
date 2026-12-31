import { bucketKey, bucketRank } from "./defaultCategoryBuckets";
import { RATIO_READING_MIN_GAP_PTS } from "./monthMixForecast";
import { formatMonthDisplay } from "../utils/dateUtils";
import type { BudgetRatioSummary, RatioBreakdownBucket } from "../models/BudgetRatio";

// #616: three months is the shortest run that survives one odd month, so the streak counts no further.
export const READING_STREAK_MONTHS = 3;
// Three names the cause and still reads at a glance; the rest are "other".
export const READING_NAMED_PARTS = 3;

export interface ReadingHorizon {
  kind: "actual" | "forecast";
  month: string;
}

export interface ReadingPart {
  category: string;
  share: number;
}

export interface Reading {
  subject: string;
  measure: number;
  standard: number;
  gap: number;
  parts: ReadingPart[];
  horizon: ReadingHorizon;
  streak: number;
}

const OTHER = "other";

// Largest remainder: whole percents that always sum to 100.
function wholePercents(amounts: number[], total: number): number[] {
  const exact = amounts.map((amount) => (amount / total) * 100);
  const shares = exact.map(Math.floor);
  const order = exact.map((value, i) => ({ i, rest: value - shares[i] })).sort((a, b) => b.rest - a.rest || a.i - b.i);
  let missing = 100 - shares.reduce((sum, share) => sum + share, 0);
  for (const { i } of order) {
    if (missing <= 0) break;
    shares[i] += 1;
    missing -= 1;
  }
  return shares;
}

/** The bucket split into its largest categories plus "other", as whole percents of the bucket */
export function readingParts(bucket: RatioBreakdownBucket): ReadingPart[] {
  const named = bucket.parts
    .filter((part) => part.amount > 0)
    .sort((a, b) => b.amount - a.amount || a.category.localeCompare(b.category))
    .slice(0, READING_NAMED_PARTS);
  const namedTotal = named.reduce((sum, part) => sum + part.amount, 0);
  const total = Math.max(bucket.amount, namedTotal);
  if (total <= 0) return [];
  const other = total - namedTotal;
  const rows = other >= 0.005 ? [...named, { category: OTHER, amount: other }] : named;
  const shares = wholePercents(rows.map((row) => row.amount), total);
  return rows.map((row, i) => ({ category: row.category, share: shares[i] })).filter((part) => part.share > 0);
}

function bucketOf(summary: BudgetRatioSummary, name: string): RatioBreakdownBucket | undefined {
  return summary.breakdown?.buckets.find((bucket) => bucketKey(bucket.bucket) === bucketKey(name));
}

/** One reading per bucket whose share is off its standard by at least the reading gap */
export function readingsFrom(summary: BudgetRatioSummary | null | undefined, horizon: ReadingHorizon): Reading[] {
  if (!summary) return [];
  return [...summary.ratios]
    .filter((ratio) => Math.abs(ratio.actualPercentage - ratio.targetPercentage) >= RATIO_READING_MIN_GAP_PTS)
    .sort((a, b) => bucketRank(a.categoryName) - bucketRank(b.categoryName))
    .map((ratio) => {
      const measure = Math.round(ratio.actualPercentage);
      const standard = Math.round(ratio.targetPercentage);
      const bucket = bucketOf(summary, ratio.categoryName);
      return {
        subject: ratio.categoryName,
        measure,
        standard,
        gap: measure - standard,
        parts: bucket ? readingParts(bucket) : [],
        horizon,
        streak: 1,
      };
    });
}

function runsSameWay(reading: Reading, earlier: BudgetRatioSummary | null | undefined): boolean {
  const before = readingsFrom(earlier, reading.horizon).find((r) => bucketKey(r.subject) === bucketKey(reading.subject));
  return before !== undefined && Math.sign(before.gap) === Math.sign(reading.gap);
}

/** `earlier` is the months before the reading's, newest first */
export function withStreak(readings: Reading[], earlier: Array<BudgetRatioSummary | null | undefined>): Reading[] {
  return readings.map((reading) => {
    let streak = 1;
    for (const summary of earlier.slice(0, READING_STREAK_MONTHS - 1)) {
      if (!runsSameWay(reading, summary)) break;
      streak += 1;
    }
    return { ...reading, streak };
  });
}

const RUNNING = ["", "", "Two months running.", "Three months running."];

export interface ReadingPieces {
  before: string;
  parts: ReadingPart[];
  after: string;
}

function horizonLead(horizon: ReadingHorizon): string {
  return horizon.kind === "forecast" ? `In the plan for ${formatMonthDisplay(horizon.month, "long")}, ` : "";
}

/** The sentence around its parts, so a view can link each part and still print the helper's words */
export function readingPieces(reading: Reading): ReadingPieces {
  const direction = reading.gap > 0 ? "above" : "below";
  const subject = horizonLead(reading.horizon) ? `${horizonLead(reading.horizon)}${reading.subject}` : reading.subject;
  const head = `${subject} are ${reading.measure}% of income, ${Math.abs(reading.gap)} points ${direction} the ${reading.standard}% standard`;
  const running = RUNNING[Math.min(reading.streak, READING_STREAK_MONTHS)] ?? "";
  return {
    before: reading.parts.length ? `${head}: ` : head,
    parts: reading.parts,
    after: running ? `. ${running}` : ".",
  };
}

/** A reading as one factual sentence: measure, standard, gap, parts, then how long it has held */
export function renderReading(reading: Reading): string {
  const { before, parts, after } = readingPieces(reading);
  return `${before}${parts.map((part) => `${part.category} ${part.share}%`).join(", ")}${after}`;
}

/** The one reading a month earns: the largest gap, the earlier bucket on a tie */
export function largestReading(readings: Reading[]): Reading | null {
  return readings.reduce<Reading | null>((best, r) => (best && Math.abs(best.gap) >= Math.abs(r.gap) ? best : r), null);
}

/** What the reading line says when no bucket is off its standard */
export function renderWithinStandard(horizon: ReadingHorizon, buckets: number): string {
  const all = buckets === 3 ? "three" : String(buckets);
  const lead = horizonLead(horizon);
  return lead ? `${lead}all ${all} buckets within the standard.` : `All ${all} buckets within the standard.`;
}
