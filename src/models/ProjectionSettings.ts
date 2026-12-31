/** Models for the Years page's decade-scale net worth projection */

import type { CategoryPlan, ForecastItem } from "./Forecast";
import type { LoanPath } from "./Loan";
import type { AccountLedger } from "./AccountGrowth";
import type { OwnedLoanGroupPath, OwnedPath } from "./OwnedAsset";

/** Database row for projection_settings table */
export interface ProjectionSettings {
  id: number;
  setting_key: string;
  setting_value: number;
  display_name: string;
  description: string | null;
  setting_type: "percentage" | "currency";
  min_value: number | null;
  max_value: number | null;
  created_at: string;
  updated_at: string;
}

/** Key-value map of projection settings for easy lookup */
export interface ProjectionSettingsMap {
  investment_growth_rate: number;
  inflation_rate: number;
  income_growth_rate: number;
  savings_interest_rate: number;
  // What an owned thing gains or loses a year, % a year, when it has no rate of its own (#2611).
  home_value_rate: number;
  car_value_rate: number;
  other_value_rate: number;
}

/** Projection data for a single year */
export interface YearlyProjection {
  year: number;
  startNetWorth: number;
  endNetWorth: number;
  cashBalance: number;
  investmentBalance: number;
  // Cards only: a loan the household marked is in loanBalance (#1892).
  creditBalance: number;
  loanBalance: number;
  // What the household owns at the year's end, each thing at its rate (#2611); part of the net worth, its own band for #2583.
  ownedValue: number;
  annualIncome: number;
  annualExpenses: number;
  investmentGrowth: number;
  savingsInterest: number;
  inflationAdjustment: number;
  // Each account's year-end balance and what growth added in the year, in accountLedger's order (#2580).
  accountBalances: number[];
  accountGrowth: number[];
}

export interface SavingsOutcome {
  share: number;
  endNetWorth: number;
}

/** Today's Savings share beside the standard, each run to the projection's last year (#1816) */
export interface SavingsWhatIf {
  year: number;
  baselineYear: number;
  relation: "below" | "at" | "above";
  today: SavingsOutcome;
  standard: SavingsOutcome;
  yearlyDifference: number;
}

/** A recurring plan item with its amount over one year */
export interface BaselineItem extends ForecastItem {
  annualAmount: number;
}

/** The yearly baseline Years projects forward, with the items behind it (#1719) */
export interface AnnualBaseline {
  // The year these amounts read; absent for the full-year plan loans look their payments up in.
  year?: number;
  income: BaselineItem[];
  expenses: BaselineItem[];
  annualIncome: number;
  annualExpenses: number;
  // The part of annualExpenses planned into the Savings bucket: it moves to investments, not out of net worth (#1822).
  annualSavings: number;
  // The investment-account side of annualSavings the plan books itself, among the income items (#1835).
  annualSavingsLeg: number;
  // The part of annualExpenses a cash-account inflow in the plan offsets: both stay in cash and out of spending and income (#1841).
  annualSavingsKept: number;
  // Investment-account inflows outside income that pair with no Savings outflow: new money into investments (#1848).
  annualInvestmentInflow: number;
}

/** One month of Years › Charges: the baseline's recurring items that land in it (#2319) */
export interface YearChargesMonth {
  month: string;
  income: number;
  spending: number;
  // Coming in less spending; Savings-bucket items count as saved, as the baseline does (#1836).
  saved: number;
}

/** Years › Charges: the selected year month by month, and the neighbouring years worth stepping to */
export interface YearCharges {
  year: number;
  months: YearChargesMonth[];
  total: Omit<YearChargesMonth, "month">;
  previousYear: number | null;
  nextYear: number | null;
  hasCharges: boolean;
}

// A year's recurring flows: planned Savings moves cash into investments, the other outflows are spending (#1822).
export interface YearFlows {
  income: number;
  spending: number;
  savings: number;
  inflow: number;
}

/** Complete decade-scale projection result */
export interface DecadeProjection {
  years: number[];
  projections: YearlyProjection[];
  settings: ProjectionSettingsMap;
  scenarioOverlays: ScenarioOverlay[];
  // The what-ifs asked for together, as one line; null when none were.
  combinedOverlay: CombinedOverlay | null;
  // The year the baseline figures read: the first projected year, when a line that ends counts only in its months (#2490).
  baselineYear: number;
  baselineAnnualIncome: number;
  baselineAnnualExpenses: number;
  baselineAnnualSavings: number;
  baselineAnnualSavingsLeg: number;
  baselineAnnualSavingsKept: number;
  baselineAnnualInvestmentInflow: number;
  // Cards are paid in full each month, so their balance holds at this all through (#1892).
  cardBalance: number;
  // Each projected year's flows, index 0 being this year; Where Savings leads runs both lines on them.
  yearFlows: YearFlows[];
  // Each projected year's recurring plan by category, the lines Year splits into Needs, Wants and Savings (#2485).
  yearPlans: CategoryPlan[];
  loans: LoanPath[];
  // The cash and investment accounts Year grows, each at its own rate (#2580).
  accountLedger: AccountLedger;
  // What the household owns today, at its recorded values (#2588).
  ownedValue: number;
  // Each owned thing year by year at its rate, and its equity against the loan that paid for it (#2611).
  ownedPaths: OwnedPath[];
  // Things one loan paid for, their equity read once (#2614).
  ownedGroups: OwnedLoanGroupPath[];
}

/** Scenario data formatted for chart overlay */
export interface ScenarioOverlay {
  scenarioId: number;
  scenarioName: string;
  yearlyNetWorth: Record<number, number>;
}

export interface CombinedOverlay {
  scenarioIds: number[];
  yearlyNetWorth: Record<number, number>;
}
