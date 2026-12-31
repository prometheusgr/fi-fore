/** Year, one long-view page (Y2, #2485): the plan's net worth with its 50/30/20 split year by year, and a row per year that opens to its months */

import type { BucketSplitShare } from "./WhatIfEffects";
import type { DecadeProjection, ProjectionSettings, SavingsWhatIf } from "./ProjectionSettings";
import type { YearFigures } from "./MonthTrends";
import type { NetWorthBands } from "./NetWorthBands";
import type { YearCheckIn } from "./MonthState";

export const YEAR_RANGES = [5, 10, 20] as const;
export type YearRange = (typeof YEAR_RANGES)[number];
export const DEFAULT_YEAR_RANGE: YearRange = 10;
export const YEAR_RANGE_KEY = "year.range";

export const YEAR_URL = "/years";

export function parseYearRange(value: unknown): YearRange | null {
  const range = Number(value);
  return YEAR_RANGES.find((option) => option === range) ?? null;
}

/** Year's address with a year opened; that year's row opens to its months */
export function yearPageUrl(year?: number): string {
  return year === undefined ? YEAR_URL : `${YEAR_URL}?year=${year}`;
}

export interface YearSplitRow {
  year: number;
  split: BucketSplitShare[];
}

export interface ShareAt {
  year: number;
  share: number;
}

/** The split's one reading: the first bucket to leave its standard, or that none does */
export type SplitReading =
  | { kind: "outside"; bucket: string; line: number; isFloor: boolean; already: boolean; from: ShareAt; last: ShareAt }
  | { kind: "within"; lines: { bucket: string; line: number }[]; lastYear: number };

export interface YearRow extends YearSplitRow {
  netWorth: number;
  // What net worth grew by in the year; null for this year, which starts from today.
  grew: number | null;
}

export interface YearPageData {
  thisMonth: string;
  range: YearRange;
  // The year whose months show open: this year unless another was asked for.
  openYear: number;
  projection: DecadeProjection;
  // The net worth split into bands that add to it each year (#2583).
  bands: NetWorthBands;
  rows: YearRow[];
  reading: SplitReading | null;
  savingsWhatIf: SavingsWhatIf | null;
  // The growth assumptions the chips edit, with their bounds.
  assumptions: ProjectionSettings[];
  // What-ifs in the plan, already counted in its figures.
  inPlan: string[];
  openMonths: YearFigures;
  // This year's checked-in months, on its row (#2630); the route adds it.
  checkIn?: YearCheckIn;
}
