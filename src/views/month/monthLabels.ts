import { DEFAULT_ACCOUNT_TYPES } from "../../models/Account";
import type { TrendMonth } from "../../models/MonthTrends";
import { relativeMonth } from "../../utils/dateUtils";
import { formatMoney } from "../BaseView";

// "Sep", or "Jan ’27" for a month in another year than this one.
export function shortMonth(month: string, thisMonth: string): string {
  const [year, number] = month.split("-").map(Number);
  const name = new Date(year, number - 1, 1).toLocaleDateString("en-US", { month: "short" });
  return month.slice(0, 4) === thisMonth.slice(0, 4) ? name : `${name} ’${month.slice(2, 4)}`;
}

export function monthRelation(month: string, thisMonth: string): string {
  return relativeMonth(month, thisMonth).label;
}

export function whole(amount: number): string {
  return formatMoney(amount, { whole: true });
}

// This month and the months ahead read from the plan; months behind from what happened.
export function readsFromPlan(month: Pick<TrendMonth, "kind">): boolean {
  return month.kind !== "past";
}

const MONEY_DEFINITION_TAIL = "counted when the card is used. Saved is the difference. Transfers count in neither.";

// The money words over the account types Trends counts (#2698).
export function moneyDefinition(accountTypes: readonly string[]): string {
  const counted = DEFAULT_ACCOUNT_TYPES.filter((type) => accountTypes.includes(type));
  if (counted.length === DEFAULT_ACCOUNT_TYPES.length) return `Money in is income on every account. Spent is Needs and Wants on every account, ${MONEY_DEFINITION_TAIL}`;
  return `Money in is income on ${counted.join(" and ")} accounts. Spent is Needs and Wants on them, ${MONEY_DEFINITION_TAIL}`;
}
