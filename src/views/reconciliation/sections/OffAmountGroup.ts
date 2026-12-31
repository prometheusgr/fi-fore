import { formatMoney } from "../../BaseView";
import type { OffAmountSurprise } from "../../../services/SurpriseService";
import { renderOffAmountRow, rowWhy } from "../../components/TransactionRow";
import { offAmountActions } from "../shared/ReviewRowActions";

function plannedAmount(surprise: OffAmountSurprise): number {
  if (surprise.planned !== undefined) return surprise.planned;
  return Math.sign(surprise.amount) * (Math.abs(surprise.amount) - surprise.difference);
}

// The plan figure and the gap stack under the charge's amount, so the two amounts sit in one column.
function offAmountFigures(surprise: OffAmountSurprise): string {
  const side = surprise.difference > 0 ? "over" : "under";
  const plan = `<span class="off-amount-plan">plan ${formatMoney(plannedAmount(surprise))}</span>`;
  const gap = `<span class="off-amount-gap">${formatMoney(Math.abs(surprise.difference))} ${side}</span>`;
  return `${plan}${gap}`;
}

// A charge's own description leads, so the plan item it was matched to follows it; a budget row is already the plan item.
function planItemWhy(surprise: OffAmountSurprise): string {
  return surprise.description ? rowWhy(surprise.label) : "";
}

/** Matched charges outside the household's threshold (#1428); Update plan leads, Accept keeps the plan (#2338) */
export function renderOffAmountGroupRows(surprises: OffAmountSurprise[], month: string): string[] {
  return surprises.map((s) =>
    renderOffAmountRow(s, { surface: "needs-review", month }, { why: planItemWhy(s), figures: offAmountFigures(s) }, offAmountActions(s, month)),
  );
}
