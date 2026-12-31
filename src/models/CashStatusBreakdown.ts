import type { ProjectedCardPayment } from "./CardPaymentPattern";

// A cash-account transaction Cash Status counts as actual revenue or expense (#811, #1915, #1287).
export interface CashChurnTransaction {
  id: number;
  date: string;
  description: string;
  amount: number;
  accountName: string;
  transferAccountName: string | null;
}

export interface CashChurnTotals {
  totalInflows: number;
  totalOutflows: number;
  inflowCount: number;
  outflowCount: number;
}

// One plan line in Cash Status's forecast: an item (or what is left of it), a budget's unspent part, or an inferred card payment.
export interface CashPlanRow {
  kind: "item" | "budget" | "card-payment";
  label: string;
  detail: string | null;
  date: string | null;
  amount: number;
  planned: number | null;
  // An item past its due day (date) with nothing matched to it (#1891).
  overdue?: true;
  // The card behind an inferred card payment, for its link to Credit spending (#2365).
  card?: { id: number; name: string };
  // A card payment already made (date): in the month's plan, never in what is still to come (#2260).
  paid?: true;
}

// income/expense: the month's whole plan (Original row); projection*: what is still to come (Remaining row, #2256).
export interface CashPlanRows {
  income: CashPlanRow[];
  expense: CashPlanRow[];
  projectionIncome: CashPlanRow[];
  projectionExpense: CashPlanRow[];
}

// The lists every Cash Status cell is summed from; the cards' totals come from the same lists (#1287).
export interface CashStatusRows {
  churn: CashChurnTransaction[];
  plan: CashPlanRows;
  gap?: PlanGap;
}

export type PlanGapKind = "unplanned" | "off-amount" | "missing";

// One row's share of actual net minus the month plan; item is its Days row (data-item), null when Days lists none (#1288).
export interface PlanGapLine {
  kind: PlanGapKind;
  label: string;
  amount: number;
  date: string | null;
  accountName: string | null;
  transferAccountName: string | null;
  planned: number | null;
  actual: number | null;
  budget: boolean;
  inferred: boolean;
  item: string | null;
}

export interface PlanGapGroup {
  kind: PlanGapKind;
  lines: PlanGapLine[];
  more: { count: number; amount: number } | null;
  total: number;
}

// Actual net against the month's whole cash plan; groups and other add up to delta (#1288).
export interface PlanGap {
  month: string;
  monthOpen: boolean;
  actualNet: number;
  planNet: number;
  delta: number;
  groups: PlanGapGroup[];
  other: number;
}

export const CASH_STATUS_CELLS = [
  "starting-cash",
  "actual-revenue",
  "actual-expense",
  "actual-net",
  "current-cash",
  "remaining-revenue",
  "remaining-expense",
  "remaining-net",
  "projected-eom",
  "original-revenue",
  "original-expense",
  "original-net",
  "planned-eom",
] as const;

export type CashStatusCell = (typeof CASH_STATUS_CELLS)[number];

// The words Days' Cash tiles use for each figure, read by the tiles and by the dialog the figure opens (#2400).
export function cashStatusCellTitle(cell: CashStatusCell, basis: ProjectionBasis): string {
  const soFar = basis === "remaining" ? " so far" : "";
  switch (cell) {
    case "starting-cash":
      return "Starting cash";
    case "actual-revenue":
      return `Money in${soFar}`;
    case "actual-expense":
      return `Money out${soFar}`;
    case "actual-net":
      return `Money in and out${soFar}`;
    case "current-cash":
      return basis === "closed" ? "Cash at month end" : basis === "plan" ? "Cash today" : "Cash now";
    case "remaining-revenue":
      return "Money in still to come";
    case "remaining-expense":
      return "Money out still to come";
    case "remaining-net":
      return "Money in and out still to come";
    case "projected-eom":
      return "Month ends at";
    case "original-revenue":
      return "Money in planned";
    case "original-expense":
      return "Money out planned";
    case "original-net":
      return "Money in and out planned";
    case "planned-eom":
      return "Month end planned";
  }
}

export function isCashStatusCell(value: unknown): value is CashStatusCell {
  return typeof value === "string" && (CASH_STATUS_CELLS as readonly string[]).includes(value);
}

export type BreakdownLine =
  | { kind: "transaction"; transaction: CashChurnTransaction }
  | { kind: "plan"; plan: CashPlanRow }
  | { kind: "part"; label: string; amount: number; planned: boolean; source?: CashAccountSource };

export interface BreakdownGroup {
  heading: string;
  lines: BreakdownLine[];
  empty: string;
  // The same total another way (Current Cash by account, #1888): it sums to the total on its own, not with the other groups.
  restatesTotal?: true;
}

export interface CashStatusBreakdown {
  cell: CashStatusCell;
  title: string;
  month: string;
  total: number;
  planned: boolean;
  groups: BreakdownGroup[];
  basis: string;
  planGap?: PlanGap;
}

// A future month opens at today's cash, the rest of this month still to come and each month's plan between (#679, #1287).
export interface StartingCashProjection {
  todayCash: number;
  thisMonth: string;
  restOfThisMonthNet: number;
  betweenFrom: string | null;
  betweenTo: string | null;
  betweenNet: number;
  betweenMonths: Array<{ month: string; net: number }>;
  startingCash: number;
}

// What Projected EOM adds to current cash: what is left (remaining), nothing (closed month) or the whole plan (future month).
export type ProjectionBasis = "remaining" | "closed" | "plan";

// What an account's bank balance already counts that the posted ledger leaves out: signed pending total and how many rows (#1889).
export interface PendingSpendLine {
  accountName: string;
  amount: number;
  count: number;
}

// A cash account whose bank balance and fi-fore's posted balance (as of the bank's day) differ; unexplained is what is left after the bank's signed pending (#1886).
export interface CashBankGap {
  accountId: number;
  accountName: string;
  fiFore: number;
  bank: number;
  pending: number;
  unexplained: number;
}

// Where an account's balance comes from: the bank's balance, a statement balance, or the entries since its opening (#1993).
export type CashAccountSource = { kind: "bank" | "statement"; date: string } | { kind: "entries" };

// An open cash account and its balance today, as Current Cash counts it (#1888).
export interface CashAccountBalance {
  name: string;
  balance: number;
  source: CashAccountSource;
}

// A cash account whose data fell behind: past the stale threshold, never pulled, or needing a re-login (#1885).
export interface StaleCashAccount {
  accountName: string;
  kind: "old" | "never" | "reauth";
  lastDataAt: string | null;
  linked: boolean;
}

// The newest day the cash accounts' data reaches, and which accounts are behind it (#1885).
export interface CashFreshness {
  asOf: string | null;
  stale: StaleCashAccount[];
}

export interface CashStatusData {
  currentMonth: string;
  // The household's YYYY-MM-DD; absent, the process's day (#1343).
  today?: string;
  accountBalances: {
    cash: { actual: number; forecast: number };
    credit: { actual: number; forecast: number };
    investment: { actual: number; forecast: number };
  };
  priorMonthCashBalance: number | null;
  cashChurnData: CashChurnTotals;
  cashForecastData: {
    incomeTotal: number;
    expenseTotal: number;
    incomeItemCount: number;
    expenseItemCount: number;
    projectionBasis?: ProjectionBasis;
    projectionIncomeTotal?: number;
    projectionExpenseTotal?: number;
  };
  accountTypes: string[];
  projectedStart?: StartingCashProjection | null;
  cardPayments?: ProjectedCardPayment[];
  pendingSpend?: PendingSpendLine[];
  freshness?: CashFreshness;
  cashGaps?: CashBankGap[];
  // Today's open cash accounts; set for this month and later ones, whose Current Cash is today's (#1888).
  cashAccounts?: CashAccountBalance[];
  rows?: CashStatusRows;
  // Days links its own Needs Review section; Home links to the Days page (#1891).
  needsReviewHref?: string;
  // Home's card names the section itself (#1286).
  heading?: boolean;
}

export type StartingCashSource = "projected" | "recorded" | "worked-back" | "none";

export interface CashStatusTotals {
  startingCash: number | null;
  startingSource: StartingCashSource;
  actualRevenue: number;
  actualExpense: number;
  actualNet: number;
  currentCash: number;
  originalRevenue: number;
  originalExpense: number;
  originalNet: number;
  projection: { basis: ProjectionBasis; incomeTotal: number; expenseTotal: number };
  baseline: { amount: number; label: string } | null;
  projectedCash: number;
  churnWarning: boolean;
  plannedCash: number | null;
}
