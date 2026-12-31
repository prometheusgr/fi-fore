import { AccountType, isClosed, type AccountWithStats } from "../models/Account";
import {
  accountGrowthRate,
  growsAtRate,
  type AccountLedger,
  type GrowingAccount,
  type GrowingAccountType,
  type GrowthDefaults,
} from "../models/AccountGrowth";
import { accountBalance } from "../utils/accountSummary";

export interface KindTotals {
  cash: number;
  investment: number;
}

export interface GrownYear {
  balances: number[];
  growth: number[];
  cashGrowth: number;
  investmentGrowth: number;
}

const KIND_NAMES: Record<GrowingAccountType, string> = { [AccountType.CASH]: "Cash", [AccountType.INVESTMENT]: "Investments" };

function typeOf(account: AccountWithStats): GrowingAccountType {
  return account.account_type === AccountType.INVESTMENT ? AccountType.INVESTMENT : AccountType.CASH;
}

function growingOf(account: AccountWithStats, defaults: GrowthDefaults): GrowingAccount {
  const { rate, isDefault } = accountGrowthRate(account, defaults)!;
  return { accountId: account.id, name: account.name, accountType: typeOf(account), rate, isDefault };
}

// The account the plan's money of a kind lands in: the one with the most transactions, the everyday account; ties go to the first.
function busiestOf(accounts: GrowingAccount[], counts: number[], type: GrowingAccountType): number {
  let found = -1;
  accounts.forEach((account, i) => {
    if (account.accountType === type && (found < 0 || counts[i] > counts[found])) found = i;
  });
  return found;
}

function holderOf(type: GrowingAccountType, defaults: GrowthDefaults): GrowingAccount {
  return { accountId: null, name: KIND_NAMES[type], accountType: type, rate: defaults[type], isDefault: true };
}

/** Each open cash and investment account at its rate, today's balance beside it, and where the plan's money of each kind lands */
export function buildLedger(all: AccountWithStats[], defaults: GrowthDefaults): { ledger: AccountLedger; today: number[] } {
  const open = all.filter((account) => !isClosed(account) && growsAtRate(account.account_type));
  const accounts = open.map((account) => growingOf(account, defaults));
  const today = open.map(accountBalance);
  const counts = open.map((account) => account.transaction_count ?? 0);
  const landingOf = (type: GrowingAccountType) => {
    const found = busiestOf(accounts, counts, type);
    if (found >= 0) return found;
    accounts.push(holderOf(type, defaults));
    today.push(0);
    counts.push(0);
    return accounts.length - 1;
  };
  const cashLanding = landingOf(AccountType.CASH);
  const investmentLanding = landingOf(AccountType.INVESTMENT);
  return { ledger: { accounts, cashLanding, investmentLanding }, today };
}

export function totalsOf(balances: number[], ledger: AccountLedger): KindTotals {
  const totals = { cash: 0, investment: 0 };
  ledger.accounts.forEach((account, i) => (totals[account.accountType] += balances[i]));
  return totals;
}

/** Today's balances, with what the plan moves before the year ends landed in each kind's landing account */
export function startBalances(today: number[], ledger: AccountLedger, yearEnd: KindTotals): number[] {
  const now = totalsOf(today, ledger);
  return landInto(today, ledger, { cash: yearEnd.cash - now.cash, investment: yearEnd.investment - now.investment });
}

/** A copy with each kind's change added to its landing account */
export function landInto(balances: number[], ledger: AccountLedger, change: KindTotals): number[] {
  const landed = [...balances];
  landed[ledger.cashLanding] += change.cash;
  landed[ledger.investmentLanding] += change.investment;
  return landed;
}

/** A year's growth on each account's start balance, at its own rate */
export function growYear(start: number[], ledger: AccountLedger): GrownYear {
  const growth = start.map((balance, i) => balance * (ledger.accounts[i].rate / 100));
  const byKind = totalsOf(growth, ledger);
  return { balances: start.map((balance, i) => balance + growth[i]), growth, cashGrowth: byKind.cash, investmentGrowth: byKind.investment };
}
