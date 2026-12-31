/** Absorbs currency rounding, not a business threshold: anything larger is a real difference. */
export const BALANCE_MATCH_TOLERANCE = 0.01;

export type BalanceComparison = { status: "matches" | "bank_lower" | "bank_higher"; difference: number };

const toCents = (amount: number) => Math.round(amount * 100);

/** Bank against fi-fore, both signed as the ledger sums them; the difference is unsigned, its direction is the status. */
export function compareBalances(bank: number, expected: number): BalanceComparison {
  const cents = toCents(bank) - toCents(expected);
  const difference = Math.abs(cents) / 100;
  if (difference <= BALANCE_MATCH_TOLERANCE) return { status: "matches", difference };
  return { status: cents < 0 ? "bank_lower" : "bank_higher", difference };
}
