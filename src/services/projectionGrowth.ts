import type { ProjectionSettingsMap } from "../models/ProjectionSettings";

export type GrowthRates = Pick<ProjectionSettingsMap, "inflation_rate" | "income_growth_rate">;

/** How much a year's income has grown `yearIndex` years out */
export function incomeGrowth(settings: GrowthRates, yearIndex: number): number {
  return (1 + settings.income_growth_rate / 100) ** yearIndex;
}

/** How much a year's spending has inflated `yearIndex` years out; planned Savings is not spending and stays flat (#1822) */
export function spendingGrowth(settings: GrowthRates, yearIndex: number): number {
  return (1 + settings.inflation_rate / 100) ** yearIndex;
}
