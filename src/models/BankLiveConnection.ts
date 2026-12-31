import { AccountType } from "./Account";

export type BankLiveConnectionSyncStatus = "connected" | "disconnected" | "error" | "needs_reauth";

export interface BankLiveConnection {
  id: number;
  account_id: number;
  provider: string;
  external_account_id: string;
  sync_status: BankLiveConnectionSyncStatus;
  last_synced_at: string | null;
  /** Every attempt, successful or not; last_synced_at only moves on success, so this tells "never" from "failed". */
  last_attempted_at: string | null;
  last_error: string | null;
  /** The provider's bank login this account was last seen under; its errors are routed by it. */
  external_connection_id: string | null;
  /** The oldest day the history backfill has fetched (#1146); null until the first sync. */
  history_backfilled_to?: string | null;
  /** Consecutive backfill windows that came back empty. */
  history_empty_windows?: number;
  /** 1 once the bank has no older history to give. */
  history_complete?: number;
  created_at?: string;
  updated_at?: string;
}

export interface BankLiveConnectionListing extends BankLiveConnection {
  account_name: string;
  // A closed account keeps its link but is not synced (#1888).
  account_closed_on?: string | null;
  bank_name: string | null;
  /** Where the provider says this account's bank login is signed in (#741); null when it hasn't said. */
  org_url?: string | null;
  sfin_url?: string | null;
}

export interface ProviderConnectionInfo {
  external_connection_id: string;
  name: string | null;
  org_url: string | null;
  sfin_url: string | null;
}

/** An account a link creates, under the bank named `bank_name` (reused case-insensitively, else created). */
export interface NewLinkedAccount {
  name: string;
  account_type: AccountType;
  bank_name: string | null;
}

/** A link to an existing account, or to one created in the same save. */
export type ProviderLinkRow = Pick<BankLiveConnection, "external_account_id"> &
  ({ account_id: number } | { new_account: NewLinkedAccount });
