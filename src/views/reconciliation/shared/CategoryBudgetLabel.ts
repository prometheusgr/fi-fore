/** How a category budget's amount reads: "$600.00/mo" (docs/CATEGORY_FORECASTS_DAYS_SPEC.md) */

import { CategoryBudget } from "../../../models/Reconciliation";
import { formatMoney } from "../../BaseView";

const PER_PERIOD: Record<CategoryBudget["frequency"], string> = {
  monthly: "/mo",
  quarterly: "/qtr",
  yearly: "/yr",
  once: " once",
};

/** Budgets are spending, stored negative; 0 - x avoids "-$0.00". */
export function formatBudgetAmount(budget: Pick<CategoryBudget, "amount" | "frequency">): string {
  return `${formatMoney(0 - budget.amount)}${PER_PERIOD[budget.frequency] ?? ""}`;
}
