import { BalanceCheck } from "../../models/BankBalance";
import { escapeHtml, formatMoney, plural } from "../BaseView";

// Hints, not diagnoses: an unrecorded transfer opens the same gap.
const HINT = "a transaction may be missing or double-counted";

function headline(check: BalanceCheck): string {
  const amount = formatMoney(check.difference);
  switch (check.status) {
    case "baseline":
      return `Starting balance of ${formatMoney(check.startingBalance ?? 0)} taken from your bank. Later syncs are checked against it.`;
    case "bank_lower":
      return check.isCredit ? `Bank shows ${amount} more owed than fi-fore — ${HINT}` : `Bank balance is ${amount} lower than fi-fore's — ${HINT}`;
    case "bank_higher":
      return check.isCredit ? `Bank shows ${amount} less owed than fi-fore — ${HINT}` : `Bank balance is ${amount} higher than fi-fore's — ${HINT}`;
    default:
      return "Matches your bank";
  }
}

function ageOf(check: BalanceCheck): string {
  return `Bank balance as of ${plural(check.staleDays ?? 0, "day", "days")} ago`;
}

/** What the check says in words; a stale match is dated, not confirmed. */
function sentence(check: BalanceCheck): string {
  if (check.staleDays === null) return headline(check);
  if (check.status === "matches") return `${ageOf(check)} matched fi-fore's`;
  return `${headline(check)}. ${ageOf(check)}.`;
}

/** One line shared by Accounts and Live Connections so the two can't drift; empty when the bank reported no balance. */
export function renderBalanceCheck(accountId: number, check: BalanceCheck | undefined): string {
  if (!check) return "";
  const warning = check.status === "bank_lower" || check.status === "bank_higher" ? " balance-check-warning" : "";
  return `<div class="balance-check${warning}" data-testid="balance-check-${accountId}">${escapeHtml(sentence(check))}</div>`;
}
