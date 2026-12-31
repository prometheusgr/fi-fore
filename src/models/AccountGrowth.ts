/** A growth rate per account (#2580): its own, else the household default for its kind */

import { AccountType, type Account } from "./Account";
import type { ProjectionSettingsMap } from "./ProjectionSettings";

// The Investments growth setting's own upper bound; no account outgrows it.
export const ACCOUNT_GROWTH_RATE_MAX = 20;

export type GrowingAccountType = AccountType.CASH | AccountType.INVESTMENT;

/** The household defaults: Savings interest for cash accounts, Investments growth for investment accounts */
export interface GrowthDefaults {
  cash: number;
  investment: number;
}

export interface AccountGrowthRate {
  rate: number;
  isDefault: boolean;
}

export function growthDefaultsOf(settings: Pick<ProjectionSettingsMap, "savings_interest_rate" | "investment_growth_rate">): GrowthDefaults {
  return { cash: settings.savings_interest_rate, investment: settings.investment_growth_rate };
}

export function growsAtRate(accountType: string | null | undefined): accountType is GrowingAccountType {
  return accountType === AccountType.CASH || accountType === AccountType.INVESTMENT || !accountType;
}

/** The rate an account grows at, % a year; null for cards and loans, which keep their own interest */
export function accountGrowthRate(account: Pick<Account, "account_type" | "growth_rate">, defaults: GrowthDefaults): AccountGrowthRate | null {
  if (!growsAtRate(account.account_type)) return null;
  const fallback = account.account_type === AccountType.INVESTMENT ? defaults.investment : defaults.cash;
  const own = account.growth_rate;
  return own === null || own === undefined ? { rate: fallback, isDefault: true } : { rate: own, isDefault: false };
}

/** One account's line in Year's projection; accountId null holds plan money of a kind with no open account to land in */
export interface GrowingAccount {
  accountId: number | null;
  name: string;
  accountType: GrowingAccountType;
  rate: number;
  isDefault: boolean;
}

/** The accounts Year grows, and the one of each kind the plan's money lands in */
export interface AccountLedger {
  accounts: GrowingAccount[];
  cashLanding: number;
  investmentLanding: number;
}
