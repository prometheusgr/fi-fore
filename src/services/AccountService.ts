import { Account, AccountImportSettings, AccountType, AccountImportStatus, AccountWithStats, MonthlyBalanceByType, UnlinkedAccountName, isClosed } from "../models/Account";
import type { ImportRoute } from "../models/AccountUpdate";
import type { OwnedAsset } from "../models/OwnedAsset";
import { AccountRepository, type MonthEndBankGap } from "../repositories/AccountRepository";
import type { BankRepository } from "../repositories/BankRepository";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { formatDateLocal, getCurrentDate, getCurrentMonth, isCalendarDate } from "../utils/dateUtils";
import { CASH_GAP_TOLERANCE } from "./BankBalanceService";
import { balanceAtEndOf } from "../utils/accountBalances";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { AccountSummary, accountBalance, buildAccountSummary, marketChange, tracksBankValue } from "../utils/accountSummary";
import { ACCOUNT_GROWTH_RATE_MAX, growsAtRate } from "../models/AccountGrowth";

/** An existing bank by id, or one found by name (case-insensitive) or created with that name and URL. */
export type BankChoice = { id: number } | { name: string; url: string | null };

const BANK_URL = /^https?:\/\/.+/;

const CENTS = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export class AccountService {
  private repository: AccountRepository;
  private bankRepository?: BankRepository;

  constructor(repository: AccountRepository, bankRepository?: BankRepository) {
    this.repository = repository;
    this.bankRepository = bankRepository;
  }

  /** Creates the account and links its bank in one transaction: a bad bank leaves no account (#1638). */
  async createAccountWithBank(
    name: string,
    accountType: AccountType,
    bank?: BankChoice,
  ): Promise<{ success: boolean; message: string; accountId?: number }> {
    return this.repository.inTransaction(async () => {
      const result = await this.createAccount(name, accountType);
      if (!result.success || result.accountId === undefined || !bank) return result;
      await this.repository.updateAccount(result.accountId, { bank_id: await this.resolveBank(bank) });
      return result;
    });
  }

  async setAccountBank(accountId: number, bankId: number | null): Promise<void> {
    await this.repository.updateAccount(accountId, { bank_id: bankId });
  }

  private async resolveBank(bank: BankChoice): Promise<number> {
    const banks = this.requireBankRepository();
    if ("id" in bank) {
      if (!(await banks.getById(bank.id))) throw new ValidationError("Bank not found");
      return bank.id;
    }
    if (bank.url && !BANK_URL.test(bank.url)) throw new ValidationError("Invalid bank URL format");
    const existing = await banks.getByName(bank.name);
    return existing ? existing.id : banks.create({ name: bank.name, url: bank.url });
  }

  private requireBankRepository(): BankRepository {
    if (!this.bankRepository) throw new Error("AccountService was built without a BankRepository");
    return this.bankRepository;
  }

  /** Check if any accounts exist (lightweight — does not fetch all rows) */
  async hasAnyAccounts(): Promise<boolean> {
    return this.repository.hasAnyAccounts();
  }

  /** Get all accounts */
  async getAllAccounts(): Promise<Account[]> {
    return this.repository.getAllAccounts();
  }

  async getUnlinkedAccountNames(): Promise<UnlinkedAccountName[]> {
    return this.repository.getUnlinkedAccountNames();
  }

  /** All accounts with transaction statistics; balance discrepancies come in one batch, not one query each */
  async getAllAccountsWithStats(): Promise<AccountWithStats[]> {
    const accounts = await this.repository.getAllAccountsWithStats();

    const accountsWithStatements = accounts.filter(a => a.latest_statement_date && a.latest_statement_balance !== undefined);
    
    if (accountsWithStatements.length > 0) {
      const balanceUpdates = await this.repository.getBatchBalanceDiscrepancies(
        accountsWithStatements.map(a => ({
          id: a.id,
          statementDate: a.latest_statement_date!,
          statementBalance: a.latest_statement_balance!,
        }))
      );

      return accounts.map(account => {
        const update = balanceUpdates.find(u => u.accountId === account.id);
        if (update) {
          return {
            ...account,
            calculated_balance: update.calculated_balance,
            balance_discrepancy: update.balance_discrepancy,
          };
        }
        return account;
      });
    }

    return accounts;
  }

  /** Get import status per account: last transaction date and last imported date */
  async getAccountImportStatuses(): Promise<AccountImportStatus[]> {
    return this.repository.getAccountImportStatuses();
  }

  /** Update last_imported_at to current timestamp for an account; an import names its route, a check keeps the last one */
  async touchLastImportedAt(accountId: number, route?: ImportRoute | null): Promise<void> {
    return this.repository.touchLastImportedAt(accountId, route);
  }

  /** Get a single account by ID */
  async getAccountById(id: number): Promise<Account | null> {
    return this.repository.getAccountById(id);
  }

  /** The account's own growth rate, % a year; null hands it back to its kind's default (#2580) */
  async setGrowthRate(id: number, rate: number | null): Promise<void> {
    const account = await this.repository.getAccountById(id);
    if (!account) throw new NotFoundError("Account", id);
    if (!growsAtRate(account.account_type)) throw new ValidationError("Only a cash or investment account grows at a rate; a loan keeps its interest rate.");
    if (isClosed(account)) throw new ValidationError("A closed account doesn't grow; reopen it to set its rate.");
    if (rate !== null && !(Number.isFinite(rate) && rate >= 0 && rate <= ACCOUNT_GROWTH_RATE_MAX)) {
      throw new ValidationError(`The growth rate takes a number from 0 to ${ACCOUNT_GROWTH_RATE_MAX}% a year.`);
    }
    await this.repository.setGrowthRate(id, rate);
  }

  /** Refuses a default category that no longer exists, before anything is saved (#2686) */
  async checkImportSettings(settings: AccountImportSettings): Promise<void> {
    const id = settings.defaultCategoryId;
    if (id === undefined || id === null) return;
    const name = await this.repository.getCategoryName(id);
    if (name === null) throw new ValidationError("That default category no longer exists. Choose another, or None.");
    if (isUncategorized(name)) throw new ValidationError("Uncategorized can't be a default category. Choose another, or None.");
  }

  /** Skip Needs Review and the default category; stored transactions are never touched (#2686) */
  async setImportSettings(id: number, settings: AccountImportSettings): Promise<void> {
    if (!(await this.repository.getAccountById(id))) throw new NotFoundError("Account", id);
    await this.checkImportSettings(settings);
    await this.repository.setImportSettings(id, settings);
  }

  /** Create a new account */
  async createAccount(
    name: string,
    accountType: AccountType
  ): Promise<{
    success: boolean;
    message: string;
    accountId?: number;
  }> {
    // Validate name
    if (!name || name.trim().length === 0) {
      return {
        success: false,
        message: "Account name cannot be empty",
      };
    }

    // Validate account type
    if (!Object.values(AccountType).includes(accountType)) {
      return {
        success: false,
        message: "Invalid account type. Must be cash, credit, or investment",
      };
    }

    // Check if account already exists
    const existing = await this.repository.getAccountByName(name.trim());
    if (existing) {
      return {
        success: false,
        message: "An account with this name already exists",
      };
    }

    try {
      const accountId = await this.repository.createAccount(
        name.trim(),
        accountType
      );
      return {
        success: true,
        message: "Account created successfully",
        accountId,
      };
    } catch (error) {
      console.error("Error creating account:", error);
      return {
        success: false,
        message: "Failed to create account",
      };
    }
  }

  /** Update an existing account */
  async updateAccount(
    id: number,
    name: string,
    accountType: AccountType
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Validate name
    if (!name || name.trim().length === 0) {
      return {
        success: false,
        message: "Account name cannot be empty",
      };
    }

    // Validate account type
    if (!Object.values(AccountType).includes(accountType)) {
      return {
        success: false,
        message: "Invalid account type. Must be cash, credit, or investment",
      };
    }

    // Check if account exists
    const existing = await this.repository.getAccountById(id);
    if (!existing) {
      return {
        success: false,
        message: "Account not found",
      };
    }

    // Check if new name conflicts with another account
    const nameConflict = await this.repository.getAccountByName(name.trim());
    if (nameConflict && nameConflict.id !== id) {
      return {
        success: false,
        message: "Another account with this name already exists",
      };
    }

    try {
      await this.repository.updateAccount(id, { name: name.trim(), account_type: accountType });
      return {
        success: true,
        message: "Account updated successfully",
      };
    } catch (error) {
      console.error("Error updating account:", error);
      return {
        success: false,
        message: "Failed to update account",
      };
    }
  }

  /** Delete an account */
  async deleteAccount(id: number): Promise<{
    success: boolean;
    message: string;
  }> {
    // Check if account exists
    const existing = await this.repository.getAccountById(id);
    if (!existing) {
      return {
        success: false,
        message: "Account not found",
      };
    }

    const hasTransactions = await this.repository.hasTransactions(id);
    if (hasTransactions) {
      return {
        success: false,
        message:
          "Cannot delete account with existing transactions. Please reassign or delete the transactions first.",
      };
    }

    try {
      await this.repository.deleteAccount(id);
      return {
        success: true,
        message: "Account deleted successfully",
      };
    } catch (error) {
      console.error("Error deleting account:", error);
      return {
        success: false,
        message: "Failed to delete account",
      };
    }
  }

  /** Seed accounts from the transactions' account names, for a household whose accounts table is empty */
  async seedAccountsFromTransactions(
    defaultType: AccountType = AccountType.CASH
  ): Promise<{
    success: boolean;
    message: string;
    seededCount?: number;
    seededIds?: number[];
  }> {
    try {
      const existingAccounts = await this.repository.getAllAccounts();
      if (existingAccounts.length > 0) {
        return {
          success: false,
          message: "Accounts already exist. Seeding not needed.",
        };
      }

      // One account per name, whatever its spellings, so none starts empty (#1776).
      const accountNames = (await this.repository.getUnlinkedAccountNames()).map((u) => u.name);

      const seededIds: number[] = [];
      for (const name of accountNames) {
        try {
          seededIds.push(await this.repository.createAccount(name, defaultType));
        } catch (error) {
          console.error(`Failed to seed account: ${name}`, error);
        }
      }

      return {
        success: true,
        message: `Seeded ${seededIds.length} account${seededIds.length === 1 ? "" : "s"} from transaction data`,
        seededCount: seededIds.length,
        seededIds,
      };
    } catch (error) {
      console.error("Error seeding accounts:", error);
      return {
        success: false,
        message: "Failed to seed accounts from transactions",
      };
    }
  }

  /** Undo for Seed from Transactions: the rows go, their transactions stay, as before the seed (#1583). */
  async unseedAccounts(ids: number[]): Promise<{ success: boolean; removedCount: number }> {
    // Once names are not stored (migration 076), a deleted account's rows would lose their account for good.
    const keepsNames = await this.repository.keepsTransactionAccountNames();
    let removedCount = 0;
    for (const id of ids) {
      if (!keepsNames && (await this.repository.hasTransactions(id))) continue;
      await this.repository.deleteAccount(id);
      removedCount++;
    }
    return { success: true, removedCount };
  }

  /** Closed from closedOn's month on: it leaves cash, projections and sync; every transaction stays (#1888). Money still in it needs acknowledgeBalance (#2090). */
  async closeAccount(
    id: number,
    closedOn: string,
    { acknowledgeBalance = false, today = getCurrentDate() }: { acknowledgeBalance?: boolean; today?: string } = {},
  ): Promise<void> {
    if (typeof closedOn !== "string" || !isCalendarDate(closedOn)) throw new ValidationError("Close date must be a date (YYYY-MM-DD)");
    if (closedOn > today) throw new ValidationError(`Close date can't be after today (${formatDateLocal(today)})`);
    await this.requireAccount(id);
    // Every row it has stays inside its history, so no figure has to leave a row out (#1888).
    const lastRow = await this.repository.getLastTransactionDate(id);
    if (lastRow && closedOn < lastRow) throw new ValidationError(`Close date can't be before its last transaction (${formatDateLocal(lastRow)})`);
    if (!acknowledgeBalance) await this.requireNoBalanceLeaving(id, closedOn);
    await this.repository.setClosedOn(id, closedOn);
  }

  private async requireNoBalanceLeaving(id: number, closedOn: string): Promise<void> {
    const account = (await this.getAllAccountsWithStats()).find((row) => row.id === id);
    if (!account) return;
    const leaving = accountBalance(account) - (await this.repository.sumTransactionsAfterMonth(id, closedOn.slice(0, 7)));
    if (Math.abs(leaving) <= CASH_GAP_TOLERANCE) return;
    throw new ConflictError(
      `${account.name} still holds ${CENTS.format(leaving)}. Closing it takes that out of cash and net worth. Import or add the transfer that moves it first, or close it anyway.`,
    );
  }

  async reopenAccount(id: number): Promise<void> {
    await this.requireAccount(id);
    await this.repository.setClosedOn(id, null);
  }

  private async requireAccount(id: number): Promise<void> {
    if (!(await this.repository.getAccountById(id))) throw new NotFoundError("Account not found");
  }

  /** Get total calculated balances for accounts grouped by type */
  async getBalanceTotalsByType(suppliedAccounts?: AccountWithStats[]): Promise<{
    cash: number;
    credit: number;
    investment: number;
    total: number;
  }> {
    const accounts = suppliedAccounts ?? (await this.getAllAccountsWithStats());

    const totals = {
      cash: 0,
      credit: 0,
      investment: 0,
      total: 0,
    };

    for (const account of accounts.filter((a) => !isClosed(a))) {
      const balance = accountBalance(account);

      switch (account.account_type) {
        case AccountType.CASH:
          totals.cash += balance;
          break;
        case AccountType.CREDIT:
          totals.credit += balance;
          break;
        case AccountType.INVESTMENT:
          totals.investment += balance;
          break;
      }
      totals.total += balance;
    }

    return totals;
  }

  /** Balances per account, grouped Cash / Credit / Investment, on the Days current-cash basis, with each account's freshness */
  async getAccountSummary({ bankSite = false, loanIds, owned }: { bankSite?: boolean; loanIds?: Set<number>; owned?: OwnedAsset[] } = {}): Promise<AccountSummary> {
    const [accounts, statuses, banks] = await Promise.all([
      this.getAllAccountsWithStats(),
      this.getAccountImportStatuses(),
      this.requireBankRepository().getAll(),
    ]);
    return buildAccountSummary(accounts.filter((account) => !isClosed(account)), statuses, new Date(), { banks, bankSite, loanIds, owned });
  }

  /** Cumulative balances by type per month, ending at the same accountBalance() the sidebar shows (#1109) */
  async getMonthlyBalancesByType(suppliedAccounts?: AccountWithStats[]): Promise<MonthlyBalanceByType[]> {
    const [transactionFlows, accounts, firstMonths, bankGaps] = await Promise.all([
      this.repository.getMonthlyTransactionFlowsByType(),
      suppliedAccounts ?? this.getAllAccountsWithStats(),
      this.repository.getFirstTransactionMonths(),
      this.repository.getInvestmentMonthEndGaps(),
    ]);
    const monthlyFlows = [
      ...transactionFlows,
      ...openingFlows(accounts, firstMonths),
      ...marketFlows(accounts, bankGaps),
      ...(await this.closingFlows(accounts, firstMonths)),
    ];

    // Get all unique months and sort chronologically (oldest first for cumulative calc)
    const months = [...new Set(monthlyFlows.map((f) => f.month))].sort();

    // Calculate cumulative balances
    const cumulativeBalances = new Map<AccountType, number>();
    cumulativeBalances.set(AccountType.CASH, 0);
    cumulativeBalances.set(AccountType.CREDIT, 0);
    cumulativeBalances.set(AccountType.INVESTMENT, 0);

    const result: MonthlyBalanceByType[] = [];

    for (const month of months) {
      // Add flows for this month to cumulative balances
      const monthFlows = monthlyFlows.filter((f) => f.month === month);

      for (const flow of monthFlows) {
        const currentBalance = cumulativeBalances.get(flow.account_type) || 0;
        cumulativeBalances.set(
          flow.account_type,
          currentBalance + flow.balance
        );
      }

      // Record cumulative balance for each account type for this month
      for (const [accountType, balance] of cumulativeBalances.entries()) {
        result.push({
          month,
          account_type: accountType,
          balance,
        });
      }
    }

    // Reverse to show newest first (matching the monthly summary order)
    return result.reverse();
  }

  // A closed account's balance leaves in its close month (or its opening month, if later); later rows are out of the flows too.
  private async closingFlows(
    accounts: AccountWithStats[],
    firstMonths: Map<number, string>,
  ): Promise<Array<{ month: string; account_type: AccountType; balance: number }>> {
    return Promise.all(
      accounts.filter(isClosed).map(async (account) => {
        const closeMonth = account.closed_on!.slice(0, 7);
        const later = await this.repository.sumTransactionsAfterMonth(account.id, closeMonth);
        const month = [closeMonth, openingMonth(account, firstMonths)].sort()[1];
        return { month, account_type: account.account_type, balance: -(accountBalance(account) - later) };
      }),
    );
  }

  /** Get end-of-month cash balance for a specific month */
  async getEndOfMonthCashBalance(
    month: string,
    monthlyBalances?: MonthlyBalanceByType[],
  ): Promise<number | null> {
    // A month that hasn't ended has no end balance to carry into.
    if (month > getCurrentMonth()) return null;
    const balances = monthlyBalances ?? (await this.getMonthlyBalancesByType());
    return balanceAtEndOf(balances, AccountType.CASH, month);
  }
}

// What accountBalance() holds beyond the transaction sum (statement anchor or bank opening) starts in the account's first month.
function openingFlows(
  accounts: AccountWithStats[],
  firstMonths: Map<number, string>,
): Array<{ month: string; account_type: AccountType; balance: number }> {
  return accounts
    .map((account) => ({
      month: openingMonth(account, firstMonths),
      account_type: account.account_type,
      balance: accountBalance(account) - (account.total_balance ?? 0) - marketChange(account),
    }))
    .filter((flow) => flow.balance !== 0);
}

// A month moves an investment account by its month-end gap's move, so prices land when they changed; a closed account's later moves land in its close month (#2420).
function marketFlows(accounts: AccountWithStats[], gaps: MonthEndBankGap[]): Array<{ month: string; account_type: AccountType; balance: number }> {
  return accounts
    .filter(tracksBankValue)
    .flatMap((account) => {
      let previous = 0;
      const closeMonth = account.closed_on?.slice(0, 7);
      return gaps
        .filter((gap) => gap.account_id === account.id)
        .map((gap) => {
          const month = closeMonth && gap.month > closeMonth ? closeMonth : gap.month;
          const flow = { month, account_type: account.account_type, balance: gap.gap - previous };
          previous = gap.gap;
          return flow;
        });
    })
    .filter((flow) => flow.balance !== 0);
}

function openingMonth(account: AccountWithStats, firstMonths: Map<number, string>): string {
  return firstMonths.get(account.id) ?? account.latest_statement_date?.slice(0, 7) ?? getCurrentMonth();
}
