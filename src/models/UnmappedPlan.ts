import { AccountType, accountTypeOf } from "./Account";

// A plan item on an investment account is a move into savings, not spending, so it never falls back to Wants (#2569).
export function countsAsWantsWhenUnmapped(accountType: string | null | undefined): boolean {
  return accountTypeOf(accountType) !== AccountType.INVESTMENT;
}
