import type { AccountType } from "./Account";

/** Why the Accounts step picked an account for a name in the file (#2474) */
export type AccountMatchReason = "remembered" | "same-name" | "only-of-type" | "none";

/** One account a file names, and what the Accounts step suggests for it */
export interface AccountMatchSuggestion {
  value: string;
  accountId?: number;
  reason: AccountMatchReason;
  /** The type a new account named from the file gets, and the type an only-of-type match shares. */
  type: AccountType;
}

/** An account the Accounts step asked for, created only when Import runs */
export interface PendingImportAccount {
  value: string;
  type: AccountType;
}

/** What Import creates and remembers for a file whose accounts were matched on the Accounts step */
export interface PendingImportAccounts {
  accounts: PendingImportAccount[];
  /** The kept layout whose matches gain the new accounts, when Remember was ticked. */
  mappingId?: number;
}
