export type MixLevel = "success" | "warning" | "alert";

export interface MixVerdict {
  level: MixLevel;
  badge: string;
  reading: string;
}

export interface GapContributors {
  bucket: string;
  items: Array<{ category: string; amount: number }>;
}

export interface RatioTrendPoint {
  month: string;
  amount: number;
}

// Trend and recurring are filled only on the bucket a drill-in focuses on (#1815).
export interface RatioBreakdownPart {
  category: string;
  amount: number;
  trend?: RatioTrendPoint[];
  recurring?: number;
  // Average monthly spending of a category with no plan, counted as still to come (#2664).
  typical?: number;
  // A parent category's row: its own figures are the children's sum (#2766).
  children?: RatioBreakdownPart[];
}

export interface RatioBreakdownBucket {
  bucket: string;
  colorCode?: string;
  amount: number;
  share: number;
  parts: RatioBreakdownPart[];
  // The same parts rolled up under their parent category; the views list these (#2766).
  groups?: RatioBreakdownPart[];
  // What no category row explains (unspent income in Savings, any gap elsewhere), so parts plus rest equal amount.
  rest: number;
}

export interface RatioBreakdown {
  total: number;
  buckets: RatioBreakdownBucket[];
  uncategorized: number;
  focus?: string;
}

export interface BudgetRatioSummary {
  period: string;
  periodLabel: string;
  ratios: {
    categoryName: string;
    targetPercentage: number;
    actualPercentage: number;
    variance: number; // Actual - Target
    colorCode?: string;
    // Part of actualAmount that comes from categories whose bucket fi-fore guessed (#758).
    assumedAmount?: number;
    // Current month only: points of actualPercentage that are plan still to come (#1544).
    pendingPercentage?: number;
  }[];
  averageIncome: number;
  monthsIncluded: number;
  // The categories behind the gap the reading leads with, when one is flagged (#1140).
  contributors?: GapContributors;
  // Income not spent or planned, already counted in the Savings share (#1139).
  unassignedAmount?: number;
  // Spending with no category: in no bucket, already taken out of unassignedAmount (#1404).
  uncategorizedAmount?: number;
  // Actual dollars in each bucket, so the assumed share can be stated next to its total.
  actualAmounts?: Record<string, number>;
  breakdown?: RatioBreakdown;
  // The badge and reading the services judged from ratios; views show it as given (#1723).
  verdict?: MixVerdict;
}
