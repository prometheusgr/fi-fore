/** "baseline" is the first check of an account whose starting balance was taken from the bank, so it can't disagree yet. */
export type BalanceCheckStatus = "matches" | "baseline" | "bank_lower" | "bank_higher";

export interface BalanceCheck {
  status: BalanceCheckStatus;
  /** Unsigned; the direction is the status. */
  difference: number;
  bankBalance: number;
  /** A card's balance is negative when owed, so the gap is worded as owed. */
  isCredit: boolean;
  /** YYYY-MM-DD, the bank's own day. */
  balanceDate: string;
  /** Days the bank's balance is old; null unless it predates the sync that recorded it. */
  staleDays: number | null;
  /** Set only on a baseline. */
  startingBalance: number | null;
}

export interface LatestBankBalance {
  snapshot_id: number;
  account_id: number;
  balance_date: string;
  balance: number;
  account_name: string;
  account_type: string;
  /** Signed pending charges seen with the balance; the bank is assumed to have already counted them (#1009). */
  pending_total: number;
  /** How many pending rows made pending_total (#1889). */
  pending_count: number;
  recorded_on: string;
  /** When the snapshot was last written, to tell rows imported before it from rows imported after (#1972). */
  recorded_at: string;
  /** The account's derived starting balance, from whichever of its snapshots holds one. */
  opening_balance: number | null;
  /** The latest snapshot is also the account's first. */
  is_first: boolean;
  /** The account still has a live connection; a dropped link leaves its last snapshot behind (#1886). */
  linked: boolean;
}
