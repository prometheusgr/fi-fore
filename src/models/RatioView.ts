/** The Ratio card's views (#2201) and the dollars they read */

export const RATIO_VIEWS = ["targets", "scorecard", "gap", "columns"] as const;

export type RatioView = (typeof RATIO_VIEWS)[number];

// Targets answers the card's question first: which bucket is off, and by how much.
export const DEFAULT_RATIO_VIEW: RatioView = "targets";

export const RATIO_VIEW_PREFERENCE_KEY = "ratio.view";

export function parseRatioView(value: unknown): RatioView | null {
  return RATIO_VIEWS.find((view) => view === value) ?? null;
}

// Actual is null before any spending; plan figures are null with no plan; gaps are actual or plan minus target.
export interface RatioDollars {
  bucket: string;
  colorCode?: string;
  targetPercentage: number;
  target: number;
  plan: number | null;
  planShare: number | null;
  planGap: number | null;
  actual: number | null;
  actualShare: number | null;
  spent: number | null;
  pending: number | null;
  gap: number | null;
  gapPoints: number | null;
}

export interface RatioGapReading {
  bucket: string;
  gap: number;
  planGap: number | null;
  spendingGap: number | null;
  savings: boolean;
}
