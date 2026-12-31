import { formatMoney } from "../BaseView";

/** "Includes $X uncategorized" under an Income total; empty when no deposit is uncategorized (#1484, #1501). */
export function renderUncategorizedIncomeNote(amount: number | undefined, className: string): string {
  if (!amount || Math.round(amount * 100) <= 0) return "";
  return `<div class="${className}" data-testid="income-uncategorized">Includes ${formatMoney(amount)} uncategorized</div>`;
}
