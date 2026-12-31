import type { Request } from "express";
import { servicesFor } from "../core/requestServices";
import type { CategoryWithPath } from "../models/Category";
import type { UnifiedMonthlySummaryData } from "../models/MonthlySummary";

// Home's Months ahead window: a quarter back for the trend, half a year ahead for the plan.
const OVERVIEW_PRIOR_MONTHS = 3;
const OVERVIEW_FUTURE_MONTHS = 6;

export interface OverviewRange {
  startMonth?: string;
  endMonth?: string;
}

export interface OverviewSummary {
  data: UnifiedMonthlySummaryData;
  categoryTree: CategoryWithPath[];
}

/** The months Home's Months ahead card draws (#1289, #1858) */
export async function loadOverviewSummary(req: Request, accountTypes: string[], range: OverviewRange = {}): Promise<OverviewSummary> {
  const services = servicesFor(req);
  const [data, categoryTree] = await Promise.all([
    services.get("monthlySummaryService").getUnifiedMonthlySummary({
      accountTypes,
      startMonth: range.startMonth,
      endMonth: range.endMonth,
      priorMonthCount: OVERVIEW_PRIOR_MONTHS,
      futureMonthCount: OVERVIEW_FUTURE_MONTHS,
    }),
    services.get("categoryService").getCategoryTree(),
  ]);
  return { data, categoryTree };
}
