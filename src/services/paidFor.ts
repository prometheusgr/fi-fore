import { isClosed, type AccountWithStats } from "../models/Account";
import type { LoanProjectionInput } from "../models/Loan";
import type { OwnedAsset, PaidForData, PaidForMember } from "../models/OwnedAsset";
import { formatMonthDisplay } from "../utils/dateUtils";
import { type AccountsPageInput, loanOwedNow, missingTermsWords, payoffMonth } from "./accountsPage";
import { equityOf, namesWords, ownedTotal, valueWords } from "./ownedAssets";

const FULL_VALUE_WORDS: Record<OwnedAsset["kind"], string> = { home: "the home's full value", car: "the car's full value", other: "its full value" };

function equityPercentOf(equity: number, value: number): number {
  if (value <= 0) return 0;
  return Math.min(100, Math.max(0, Math.round((equity / value) * 100)));
}

function paidForPayoff(full: string, owed: number, loan: LoanProjectionInput | undefined, today: string): string {
  if (owed === 0) return `Nothing is owed, so equity is ${full}.`;
  if (!loan || missingTermsWords(loan)) return `Add the loan's rate and payment to see when equity reaches ${full}.`;
  const month = payoffMonth(loan, today);
  if (!month) return `At this payment the loan isn't paid off, so equity doesn't reach ${full}.`;
  return `Equity reaches ${full} in ${formatMonthDisplay(month)}, when the loan is paid off, if the value holds.`;
}

const memberOf = (asset: OwnedAsset): PaidForMember => ({ id: asset.id, name: asset.name, value: asset.value, valueWords: valueWords(asset) });

/** What a loan account paid for, on its page: the things' value against what the loan owes, read once for all of them (#2501, #2614) */
export function buildPaidFor(account: AccountWithStats, owned: OwnedAsset[], input: Pick<AccountsPageInput, "loans" | "balanceChecks" | "historyRanges" | "loanPaidDates" | "today">): PaidForData[] {
  if (!account.loan || isClosed(account)) return [];
  const things = owned.filter((asset) => asset.loan_account_id === account.id);
  if (things.length === 0) return [];
  const owed = loanOwedNow(account, input);
  const loan = input.loans.find((l) => l.accountId === account.id);
  const alone = things.length === 1;
  const value = ownedTotal(things);
  const equity = equityOf(value, owed);
  const full = alone ? FULL_VALUE_WORDS[things[0].kind] : "their full value";
  return [
    {
      id: things[0].id,
      name: namesWords(things.map((asset) => asset.name)),
      members: things.map(memberOf),
      value,
      valueWords: alone ? valueWords(things[0]) : "",
      owed,
      equity,
      equityPercent: equityPercentOf(equity, value),
      payoff: paidForPayoff(full, owed, loan, input.today),
    },
  ];
}
