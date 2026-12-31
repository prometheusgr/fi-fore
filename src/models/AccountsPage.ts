/** The Accounts page (#2469): what the household is worth today, then one compact row per account, grouped by kind */

import type { OwnedGroupData } from "./OwnedAsset";

export const ACCOUNTS_PATH = "/api/accounts";

export const ACCOUNT_KINDS = ["cash", "cards", "loans", "investment"] as const;
export type AccountKind = (typeof ACCOUNT_KINDS)[number];

export const ACCOUNT_KIND_LABELS: Record<AccountKind, string> = {
  cash: "Cash",
  cards: "Cards",
  loans: "Loans",
  investment: "Investment",
};

export const ACCOUNT_SHOWS = ["all", "needs-look", ...ACCOUNT_KINDS, "closed"] as const;
export type AccountShow = (typeof ACCOUNT_SHOWS)[number];

export const ACCOUNT_SHOW_LABELS: Record<AccountShow, string> = {
  all: "All",
  "needs-look": "Needs a look",
  ...ACCOUNT_KIND_LABELS,
  closed: "Closed",
};

export function isAccountShow(value: unknown): value is AccountShow {
  return typeof value === "string" && (ACCOUNT_SHOWS as readonly string[]).includes(value);
}

export function accountsPageUrl({ show, q }: { show: AccountShow; q: string }): string {
  const params = new URLSearchParams();
  if (show !== "all") params.set("show", show);
  if (q) params.set("q", q);
  const query = params.toString();
  return query ? `${ACCOUNTS_PATH}?${query}` : ACCOUNTS_PATH;
}

export function accountTransactionsUrl(accountId: number): string {
  return `/api/transactions?accountId=${accountId}`;
}

export type AccountTagTone = "good" | "info" | "attention";

/** The one state a row names, in words */
export interface AccountTag {
  text: string;
  tone: AccountTagTone;
}

/** A muted fact under a row's name; a link when href is set */
export interface AccountFact {
  text: string;
  href?: string;
  testId: string;
}

/** The work a gap asks for: the statements behind it, or the rows behind the bank's figure */
export type AccountCheck = { kind: "statements" } | { kind: "transactions"; href: string };

export interface AccountRowData {
  id: number;
  name: string;
  kind: AccountKind;
  balance: number;
  tag: AccountTag | null;
  facts: AccountFact[];
  check: AccountCheck | null;
  transactionCount: number;
  /** Why Delete is off, in words; null when the account can go */
  deleteBlocked: string | null;
  closedOn: string | null;
  /** What Edit fills its dialog with */
  edit: {
    id: number;
    name: string;
    account_type: string;
    auto_reconcile: boolean;
    default_category_id: number | null;
    loan?: { annual_rate: number | null; payment_forecast_id: number | null; maturity_month: string | null; term_years: number | null; escrow_monthly: number | null; pays_for_asset_id: number | null };
  };
}

export interface AccountGroupData {
  kind: AccountKind;
  label: string;
  total: number;
  rows: AccountRowData[];
}

export interface AccountsAnswerFact {
  kind: AccountKind | "owned";
  label: string;
  total: number;
  note: string;
}

export interface AccountsAnswer {
  /** Money and what the household owns */
  own: number;
  /** Cash and investment accounts */
  money: number;
  /** The values the household entered for what it owns (#2501) */
  owned: number;
  owe: number;
  netWorth: number;
  facts: AccountsAnswerFact[];
}

export interface AccountsPageData {
  show: AccountShow;
  q: string;
  /** The household's YYYY-MM-DD, for dates in words */
  today: string;
  answer: AccountsAnswer;
  counts: Record<AccountShow, number>;
  groups: AccountGroupData[];
  closed: AccountRowData[];
  hasAccounts: boolean;
  owned: OwnedGroupData;
}
