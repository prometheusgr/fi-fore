/** MonthlySummary Model - Data structures for unified monthly summary dashboard */

import type { MonthlyReconciliation } from "./Reconciliation";
import type { AccountWithStats, MonthlyBalanceByType } from "./Account";
import type { BudgetRatioSummary } from "./BudgetRatio";

/** Column type indicator for the unified dashboard */
export type ColumnType =
  | "historical" // Past month actual transaction data
  | "active" // Current month actual transaction data
  | "opening" // Future focus month: today's balance projected to the month's start
  | "forecast" // Current or future month forecast data
  | "reconciliation"; // Current month variance analysis (actual vs forecast)

/** Represents a single column in the monthly summary table */
export interface MonthlySummaryColumn {
  /** Month in YYYY-MM format */
  month: string;

  /** Type of data this column represents */
  type: ColumnType;

  /** Display label for column header (e.g., "2025-11 Active", "2025-12", "2025-11 Recon") */
  label: string;

  /** Unique key for this column (e.g., "2025-11-active", "2025-12-forecast") */
  key: string;

  /** Whether this column is in the past, present, or future */
  timeframe: "past" | "present" | "future";
}

/** Category data entry with amount for a specific column */
export interface CategoryAmount {
  category: string;
  amount: number;
  count?: number; // Transaction count (only for historical/active)
}

/** Account balance data for a specific account type and column */
export interface AccountBalanceEntry {
  accountType: string; // 'cash', 'credit', 'investment'
  balance: number;
}

/** Reconciliation variance data for current month */
export interface ReconciliationVariance {
  category: string;
  actual: number; // From transactions
  forecast: number; // From forecast items
  variance: number; // Difference (actual - forecast)
  variancePercent: number; // Percentage ((actual - forecast) / forecast * 100)
  status: "good" | "bad" | "neutral"; // Color coding indicator
}

/** Unified data structure for the monthly summary dashboard */
export interface UnifiedMonthlySummaryData {
  /** Ordered list of columns to display (left to right: past → current → future) */
  columns: MonthlySummaryColumn[];

  /** Category amounts organized by category name and column key */
  categoryData: Map<string, Map<string, number>>;

  /** Account balances organized by account type and column key */
  accountBalances: Map<string, Map<string, number>>;

  /**
   * Reconciliation variance data for current month
   * Only populated for the current month's reconciliation column
   */
  reconciliationData: ReconciliationVariance[];

  /** Current month in YYYY-MM format */
  currentMonth: string;

  /** Start month for historical data (oldest month shown) */
  startMonth: string;

  /** End month for forecast data (newest month shown) */
  endMonth: string;

  /** Number of historical months included (excluding current) */
  historicalMonthCount: number;

  /** Number of future months included (excluding current) */
  futureMonthCount: number;

  /** Account types included in the data */
  accountTypes: string[];
}

/** Parameters for generating unified monthly summary data */
export interface MonthlySummaryParams {
  /** Number of months prior to current month to include (default: 3) */
  priorMonthCount?: number;

  /** Number of months after current month to include (default: 6) */
  futureMonthCount?: number;

  /** Account types to include (default: ['cash', 'credit', 'investment']) */
  accountTypes?: string[];

  /** Optional start month override (YYYY-MM format) */
  startMonth?: string;

  /** Optional end month override (YYYY-MM format) */
  endMonth?: string;

  /** The month to treat as "now" (YYYY-MM), so a view can show any month the way it shows this one */
  focusMonth?: string;

  /** The current month's reconciliation for these accountTypes, when the caller already has it */
  currentMonthReconciliation?: MonthlyReconciliation;

  /** The monthly balance list, when the caller already scanned it for another reader (#690) */
  monthlyBalances?: MonthlyBalanceByType[];

  /** The account stats, when the caller already scanned them (#1843) */
  accounts?: AccountWithStats[];
}

/** One side-by-side amount: planned, actual and actual minus planned */
export interface PlanActualGap {
  planned: number;
  actual: number;
  gap: number;
}

/** A category's spending against its plan; amounts are positive spending */
export interface CategoryGap extends PlanActualGap {
  category: string;
  /** True when the plan has nothing for the category this month */
  unplanned: boolean;
}

/** The "Plan vs. actual" block on Month Summary */
export interface PlanVsActual {
  month: string;
  /** A future month has no actuals; a current one is still filling in */
  phase: "past" | "current" | "future";
  hasData: boolean;
  income: PlanActualGap;
  spending: PlanActualGap;
  net: PlanActualGap;
  gaps: CategoryGap[];
  /** Null when no 50/30/20 rule is active */
  ratios: { planned: BudgetRatioSummary | null; actual: BudgetRatioSummary | null } | null;
}
