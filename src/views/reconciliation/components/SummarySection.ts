/** SummarySection - Financial summary cards for reconciliation view */

import { MonthlyReconciliation } from "../../../models/Reconciliation";
import { formatMoney, getAmountClass } from "../../BaseView";
import { renderCrossMonthNote } from "./CrossMonthNote";
import { renderUncategorizedIncomeNote } from "../../components/UncategorizedIncomeNote";

/** The word that goes beside the tint; none while the month is still open */
function varianceWord(variance: number, labels: { good: string; bad: string }, inProgress?: boolean): string {
  if (inProgress) return "";
  if (variance === 0) return "On plan";
  return variance > 0 ? labels.good : labels.bad;
}

/** Generates summary statistics section with income, expenses, and net cards */
export function generateSummarySection(
  summary: MonthlyReconciliation["summary"],
  options: { outOfBand?: boolean; inProgress?: boolean } = {},
): string {
  const oob = options.outOfBand ? ' hx-swap-oob="true"' : "";
  const incomeVarianceClass = options.inProgress
    ? "variance-neutral"
    : summary.income_variance > 0
      ? "variance-positive"
      : summary.income_variance < 0
        ? "variance-negative"
        : "variance-neutral";

  const expensesVarianceClass = options.inProgress
    ? "variance-neutral"
    : summary.expenses_variance < 0 // Less expense is good
      ? "variance-positive"
      : summary.expenses_variance > 0
        ? "variance-negative"
        : "variance-neutral";

  const netVarianceClass = options.inProgress
    ? "variance-neutral"
    : summary.net_variance > 0
      ? "variance-positive"
      : summary.net_variance < 0
        ? "variance-negative"
        : "variance-neutral";

  const incomeWord = varianceWord(summary.income_variance, { good: "Above plan", bad: "Below plan" }, options.inProgress);
  const expensesWord = varianceWord(-summary.expenses_variance, { good: "Under plan", bad: "Over plan" }, options.inProgress);
  const netWord = varianceWord(summary.net_variance, { good: "Ahead of plan", bad: "Behind plan" }, options.inProgress);

  return `
    <div id="summary-section" class="summary-grid"${oob}>
      <div class="summary-card">
        <h3>Income</h3>
        <div class="summary-value positive">${formatMoney(
          summary.total_actual_income,
        )}</div>
        <div class="summary-subtitle is-forecast">Planned: ${formatMoney(
          summary.total_forecasted_income,
        )}</div>
        <div class="variance-indicator ${incomeVarianceClass}">
          ${incomeWord ? `${incomeWord}: ` : ""}${summary.income_variance >= 0 ? "+" : ""}${formatMoney(
            summary.income_variance,
          )}
          (${summary.income_variance_percent.toFixed(1)}%)
        </div>
        ${renderUncategorizedIncomeNote(summary.uncategorized_income, "summary-subtitle")}
        ${renderCrossMonthNote(summary.cross_month_matches, "income")}
      </div>

      <div class="summary-card">
        <h3>Expenses</h3>
        <div class="summary-value negative">${formatMoney(
          summary.total_actual_expenses,
        )}</div>
        <div class="summary-subtitle is-forecast">Planned: ${formatMoney(
          summary.total_forecasted_expenses,
        )}</div>
        <div class="variance-indicator ${expensesVarianceClass}">
          ${expensesWord ? `${expensesWord}: ` : ""}${summary.expenses_variance >= 0 ? "+" : ""}${formatMoney(
            summary.expenses_variance,
          )}
          (${summary.expenses_variance_percent.toFixed(1)}%)
        </div>
        ${renderCrossMonthNote(summary.cross_month_matches, "expenses")}
      </div>

      <div class="summary-card">
        <h3>Net Position</h3>
        <div class="summary-value ${getAmountClass(
          summary.net_actual,
        )}">${formatMoney(summary.net_actual)}</div>
        <div class="summary-subtitle is-forecast">Planned: ${formatMoney(
          summary.net_forecasted,
        )}</div>
        <div class="variance-indicator ${netVarianceClass}">
          ${netWord ? `${netWord}: ` : ""}${summary.net_variance >= 0 ? "+" : ""}${formatMoney(
            summary.net_variance,
          )}
          (${summary.net_variance_percent.toFixed(1)}%)
        </div>
      </div>
    </div>
  `;
}
