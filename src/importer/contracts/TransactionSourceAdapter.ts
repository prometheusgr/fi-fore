export interface NormalizedImportedTransaction {
  externalId?: string;
  bookedAt: string;
  /** The day the source settled it, when that can differ from bookedAt. */
  postedAt?: string;
  description: string;
  amount: number;
  currency?: string;
  balance?: number;
  category?: string;
  metadata?: Record<string, string | number | boolean | null>;
}

/** A fi-fore account linked to one account at the source. */
export interface LinkedSourceAccount {
  accountId: number;
  externalAccountId: string;
  /** The source's login the account was last seen under, for when a pull leaves the account out. */
  externalConnectionId?: string | null;
}

/** One pull covers every linked account: a source like SimpleFIN returns them all per request. */
export interface ImportSourceContext {
  accounts: LinkedSourceAccount[];
  /** Inclusive YYYY-MM-DD days; a bounded window keeps a pull to a few requests. */
  fromDate: string;
  toDate: string;
}

export interface ReportedHolding {
  symbol: string;
  description: string;
  shares: number;
  marketValue: number;
  currency: string;
}

export interface AccountPullResult {
  accountId: number;
  transactions: NormalizedImportedTransaction[];
  /** Charges the source reported as pending and the adapter left out; counted so the user is told (#742). */
  pendingCount?: number;
  /** Signed sum of the pending charges, as the source sent them; the bank's balance may already include it (#1009). */
  pendingTotal?: number;
  /** The newest pending charge's YYYY-MM-DD day, when the source dated one. */
  newestPendingAt?: string;
  /** The balance the source reports for the account, as it sent it; asOf is its YYYY-MM-DD day when it dated one (#748). */
  balance?: { amount: number; asOf?: string };
  /** The positions the source lists for the account, when it lists any; an empty list means it holds none (#2420). */
  holdings?: ReportedHolding[];
  /** The source's problem with this account, shown to the user. */
  error?: string;
  /** The source says the user must sign in again at their bank login; set only with `error`. */
  needsReauth?: boolean;
  /** The source's login this pull saw the account under, to be saved for the next one. */
  externalConnectionId?: string;
}

export interface SourcePullResult {
  sourceName: string;
  accounts: AccountPullResult[];
  // The source's own words about the whole pull; none of them fails an account.
  warnings?: string[];
  /** Accounts the source returned that the pull didn't ask for. */
  otherAccountIds?: string[];
  rawArtifactPath?: string;
}

export interface TransactionSourceAdapter {
  pullTransactions(context: ImportSourceContext): Promise<SourcePullResult>;
}
