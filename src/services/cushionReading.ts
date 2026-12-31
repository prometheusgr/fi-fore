import { bucketKey } from "../models/Bucket";
import { round, roundMoney } from "../utils/moneyUtils";
import type { BucketSpendRow } from "./monthMixForecast";

// Three planned months smooth one odd month (an annual bill) without reaching past what the plan knows.
export const CUSHION_NEEDS_MONTHS = 3;

/** `plannedMonths` is the plan's spending rows for each month in the window; no cash or no Needs planned is no reading */
export function cushionMonths(cash: number, plannedMonths: BucketSpendRow[][]): number | null {
  const needsTotal = plannedMonths.flat().filter((row) => bucketKey(row.bucket) === "needs").reduce((sum, row) => sum + row.amount, 0);
  if (needsTotal <= 0 || cash <= 0) return null;
  return round(roundMoney(cash) / roundMoney(needsTotal / Math.max(plannedMonths.length, 1)), 1);
}
