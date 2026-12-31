import {
  Transaction,
  TransactionSummary,
  ImportResult,
  ImportPreviewSummary,
  PreviewResult,
  PreviewTransaction,
  ValidationIssue,
  previewRowStatus,
  BLANK_ACCOUNT_MATCH,
  AccountClaim,
} from "../models/Transaction";
import { accountKeyer } from "../repositories/accountJoinSql";
import { ValidationError } from "../errors/AppError";
import { BULK_LABEL_MAX_IDS } from "../models/Label";
import { TransactionRepository } from "../repositories/TransactionRepository";
import type { TransactionFilters } from "../repositories/TransactionFilterBuilder";
import type { TransactionRangeRow } from "../models/Transaction";
import { CategoryService } from "./CategoryService";
import { CategoryRuleService, CategoryRuleMatcher } from "./CategoryRuleService";
import { TransferService } from "./TransferService";
import { ImportedCategory } from "../models/Category";
import { NormalizedImportedTransaction } from "../importer/contracts/TransactionSourceAdapter";
import { isCalendarDate } from "../utils/dateUtils";
import { isUncategorized } from "../utils/CategoryClassificationUtils";
import { starterAliasTarget } from "./defaultCategoryBuckets";
import { categoryNameKey, categoryNamesByKey } from "../utils/categoryNameKey";
import type { BankBalanceService } from "./BankBalanceService";
import type { CashChurnTransaction } from "../models/CashStatusBreakdown";

/** Keeps a bank-anchored account at the bank's figure while older history lands (#1989). */
export type BankAnchorKeeper = Pick<BankBalanceService, "keepingBankAnchors">;

/** The fields that make an incoming row the same transaction as a stored one. */
export type DuplicateMatchFields = Pick<Transaction, "account" | "account_id" | "date" | "description" | "amount">;

// Blank and NULL are one account, the one #424 lets an import claim.
const BLANK_ACCOUNT_KEY = "name:";

type AccountKeyOf = ReturnType<typeof accountKeyer>;

// Banks spell one merchant with other case, punctuation or a trailing store number (#2451).
function descriptionMatchKey(description: string | null | undefined): string {
  const words = (description ?? "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return words.replace(/(?:\s\d+)+$/, "") || words;
}

// Same account by key, so case twins stay apart and one account's spellings match (#403, #1724).
function duplicateMatchKey(t: DuplicateMatchFields, accountKeyOf: AccountKeyOf, stored = false): string {
  return JSON.stringify([accountKeyOf(t, stored), t.date, descriptionMatchKey(t.description), t.amount]);
}

type ValidationTally = Pick<
  PreviewResult["validation"],
  "missingRequiredFields" | "invalidDates" | "invalidAmounts"
>;

/** The row checks every import path runs, CSV or live (#198); an error-level issue keeps the row out. */
function validateRowFields(
  row: number,
  fields: { date: string; amountText: string; description: string },
  tally: ValidationTally,
  dateFormat?: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const { date, amountText, description } = fields;

  if (!date) {
    issues.push({ type: "error", row, column: "date", message: "Date is required" });
    tally.missingRequiredFields++;
  } else if (!isCalendarDate(date)) {
    issues.push({
      type: "error",
      row,
      column: "date",
      message: dateFormat
        ? `"${date}" isn't a date (expected ${dateFormat})`
        : "Invalid date format. Expected YYYY-MM-DD",
      value: date,
    });
    tally.invalidDates++;
  }

  if (!amountText) {
    issues.push({ type: "error", row, column: "amount", message: "Amount is required", value: "" });
    tally.missingRequiredFields++;
  } else if (!/^-?\d+(\.\d+)?$/.test(amountText)) {
    issues.push({
      type: "error",
      row,
      column: "amount",
      message: "Invalid amount format. Only numbers, decimal point, and minus sign are allowed",
      value: amountText,
    });
    tally.invalidAmounts++;
  }

  if (!description) {
    issues.push({ type: "warning", row, column: "description", message: "Description is empty" });
  }

  return issues;
}

const hasError = (issues: ValidationIssue[]) => issues.some((issue) => issue.type === "error");

type NewTransaction = Omit<Transaction, "id">;

/** An account's first and last stored day (#1113). */
export interface HistoryRange {
  earliest: string;
  latest: string;
}

const countHistory = (rows: Array<{ history?: boolean }>) => rows.filter((r) => r.history).length;

const categorizedByRulesNote = (count: number) =>
  count > 0 ? `${count} categorized by your rules.` : "";

// Says it as the import notice does (ImportResultView accountDefaultLine).
const accountDefaultNote = (count: number) =>
  count > 0 ? `${count} filed under ${count === 1 ? "its" : "their"} account's default category.` : "";

/** How an incoming row relates to stored rows: held by its own account, or able to claim an account-less one. */
interface StoredRowMatch {
  /** The stored row's description when its own account holds the incoming row (#2451). */
  heldBy: string | null;
  blankClaimId: number | null;
}

export interface ImportOptions {
  /** Give matching account-less stored rows the incoming row's account instead of importing it again (#424). */
  assignBlankAccounts?: boolean;
  /** File rows marked already here that the user chose to import as new rows (#2487). */
  importAnywayRows?: number[];
}

// The sync files a starter-aliased bank name under its leaf instead of creating it.
function isFiledUnderStarterLeaf(name: string, existingKeys: Set<string>): boolean {
  const target = starterAliasTarget(name);
  return target !== null && existingKeys.has(categoryNameKey(target));
}

// Names new categories as CategoryRepository.syncCategoriesFromTransactions does, from this file's rows.
function summarizePreviewRows(
  transactions: PreviewTransaction[],
  existingCategoryNames: Set<string>,
  matchRule: CategoryRuleMatcher = () => undefined
): ImportPreviewSummary {
  const counts = { new: 0, assign: 0, duplicate: 0, invalid: 0, history: 0, needsCategory: 0 };
  const accounts = new Set<string>();
  const categoryRows: Array<{ name: string; count: number }> = [];
  for (const t of transactions) {
    const status = previewRowStatus(t);
    counts[status]++;
    if (status !== "new") continue;
    if (t.history) counts.history++;
    if (t.account) accounts.add(t.account);
    // The import files a rule hit under the rule's category, so the bank's is never created (#750).
    const category = matchRule(t.description)?.category_name ?? t.category;
    if (isUncategorized(category)) counts.needsCategory++;
    else categoryRows.push({ name: category, count: 1 });
  }
  const existingKeys = new Set([...existingCategoryNames].map(categoryNameKey));
  return {
    newCount: counts.new,
    duplicateCount: counts.duplicate,
    invalidCount: counts.invalid,
    assignCount: counts.assign,
    historyCount: counts.history,
    needsCategoryCount: counts.needsCategory,
    accounts: [...accounts],
    newCategories: [...categoryNamesByKey(categoryRows)]
      .filter(([key, name]) => !existingKeys.has(key) && !isFiledUnderStarterLeaf(name, existingKeys))
      .map(([, name]) => name),
  };
}

// The check shows each new row under the category the import will store, a rule's included (#2473).
function fileRuleHits(rows: PreviewTransaction[], matchRule: CategoryRuleMatcher): PreviewTransaction[] {
  return rows.map((row) => {
    const rule = matchRule(row.description);
    if (!rule || rule.category_name === row.category) return row;
    return { ...row, category: rule.category_name, category_source: "rule" as const };
  });
}

export class TransactionService {
  private repository: TransactionRepository;
  private categoryService: CategoryService;
  private categoryRules: CategoryRuleService;
  private transferService?: TransferService;
  private bankAnchors?: BankAnchorKeeper;

  constructor(
    repository: TransactionRepository,
    categoryService: CategoryService,
    categoryRules: CategoryRuleService,
    transferService?: TransferService,
    bankAnchors?: BankAnchorKeeper,
  ) {
    this.bankAnchors = bankAnchors;
    this.transferService = transferService;
    this.repository = repository;
    this.categoryService = categoryService;
    this.categoryRules = categoryRules;
  }
  async getTransactionById(id: number): Promise<Transaction | null> {
    return this.repository.getById(id);
  }


  async getSummary(): Promise<TransactionSummary> {
    const [balance, recentTransactions] = await Promise.all([
      this.repository.getBalance(),
      this.repository.getRecentTransactions(10),
    ]);

    return {
      balance,
      recentTransactions,
    };
  }

  async getMonthlySummary(accountTypes?: string[]) {
    return this.repository.getMonthlySummary(accountTypes);
  }

  async getMonthlyData(month: string) {
    return this.repository.getMonthlyData(month);
  }

  async getTransactionsByMonthAndCategory(
    month: string,
    category: string,
    accountTypes?: string[]
  ) {
    // Get all descendant categories (includes the category itself and all children)
    const categoryNames =
      await this.categoryService.getAllDescendantCategoryNames(category);

    // If no categories found (e.g., category doesn't exist in tree), just use the category name directly
    if (categoryNames.length === 0) {
      return this.repository.getTransactionsByMonthAndCategory(
        month,
        category,
        accountTypes
      );
    }

    // Get transactions for all descendant categories
    return this.repository.getTransactionsByMonthAndCategories(
      month,
      categoryNames,
      accountTypes
    );
  }

  async getLatestDateForAccount(accountId: number): Promise<string | null> {
    return this.repository.getLatestDateForAccount(accountId);
  }

  /** The last day the account's own rows cover, where a bank sync starts (#2173). */
  async getHeldThrough(accountId: number): Promise<string | null> {
    return this.repository.getHeldThrough(accountId);
  }

  /** Stored CSV rows matching these live rows; reported, never removed, as they may be two real purchases (#747). */
  async findCsvTwins(
    accountName: string,
    rows: NormalizedImportedTransaction[],
  ): Promise<Transaction[]> {
    if (rows.length === 0) return [];
    const stored = await this.repository.findDuplicateTransactions(
      rows.map((row) => ({ date: row.bookedAt, amount: row.amount })),
    );
    const accountKeyOf = await this.repository.getAccountKeyer();
    const wanted = new Set(rows.map((row) => duplicateMatchKey({ ...row, date: row.bookedAt, account: accountName }, accountKeyOf)));
    return stored.filter((t) => t.external_id == null && wanted.has(duplicateMatchKey(t, accountKeyOf, true)));
  }

  /** Per-row flags: a stored CSV row on the same account, day, merchant and amount holds it, one row each (#747, #2451). */
  async flagCsvTwins(accountName: string, rows: NormalizedImportedTransaction[]): Promise<boolean[]> {
    const accountKeyOf = await this.repository.getAccountKeyer();
    const unclaimed = new Map<string, number>();
    for (const stored of await this.findCsvTwins(accountName, rows)) {
      const key = duplicateMatchKey(stored, accountKeyOf, true);
      unclaimed.set(key, (unclaimed.get(key) ?? 0) + 1);
    }
    return rows.map((row) => {
      const key = duplicateMatchKey({ ...row, date: row.bookedAt, account: accountName }, accountKeyOf);
      const left = unclaimed.get(key) ?? 0;
      if (left > 0) unclaimed.set(key, left - 1);
      return left > 0;
    });
  }

  async getLatestMonthWithTransactions(): Promise<string | null> {
    return this.repository.getLatestMonthWithTransactions();
  }

  async getTransactionMonths(): Promise<string[]> {
    return this.repository.getTransactionMonths();
  }

  /** First and last month holding a transaction; null when there are none (#1293). */
  async getTransactionMonthRange(): Promise<{ earliest: string; latest: string } | null> {
    return this.repository.getTransactionMonthRange();
  }

  /** Retrieves paginated transactions with filtering, sorting, and comprehensive statistics */
  async getAllTransactions(
    options: {
      limit?: number;
      offset?: number;
      sortBy?: string;
      sortOrder?: "ASC" | "DESC";
      filters?: {
        dateFrom?: string;
        dateTo?: string;
        category?: string;
        account?: string;
        accountId?: number;
        accountType?: string;
        description?: string;
        amountMin?: number;
        amountMax?: number;
        transactionIds?: number[];
        label?: string;
      };
    } = {}
  ) {
    // statistics.total is the filtered row count, so a separate COUNT(*) would scan the same rows twice (#1713).
    const [transactions, statistics] = await Promise.all([
      this.repository.getAllTransactions(options),
      this.repository.getTransactionStatistics(options.filters || {}),
    ]);
    const total = statistics.total;

    return {
      transactions,
      total,
      statistics,
      page: Math.floor((options.offset || 0) / (options.limit || 200)) + 1,
      pages: Math.ceil(total / (options.limit || 200)),
    };
  }

  /** Every row the filters keep, for the Transactions page's Show chips and range line (#2429) */
  async getRangeRows(filters: TransactionFilters = {}): Promise<TransactionRangeRow[]> {
    return this.repository.getRangeRows(filters);
  }

  private keepingBankAnchors<T>(addRows: () => Promise<T>): Promise<T> {
    return this.bankAnchors ? this.bankAnchors.keepingBankAnchors(addRows) : addRows();
  }

  async importTransactions(
    csvContent: string,
    options: ImportOptions = {},
  ): Promise<ImportResult> {
    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return { success: false, message: "No data lines found." };
    }

    // Use validation parser instead of simple parser
    const validationResult = this.parseCSVWithValidation(lines);

    // Separate valid and invalid transactions
    const invalidTransactions = validationResult.transactions.filter((t) =>
      t.issues.some((issue) => issue.type === "error")
    );
    const validTransactions = validationResult.transactions.filter(
      (t) => !t.issues.some((issue) => issue.type === "error")
    );

    if (validTransactions.length === 0) {
      return {
        success: false,
        message: `Import failed: All ${validationResult.validation.totalRows} transaction(s) have validation errors. No records imported.`,
        invalidRecords: invalidTransactions.length,
        count: 0,
      };
    }

    try {
      const matches = await this.matchStoredRows(validTransactions);
      const anyway = new Set(options.importAnywayRows ?? []);
      const keptAsNew = (t: PreviewTransaction, heldBy: string | null) => heldBy !== null && anyway.has(t.row);
      const duplicateCount = matches.filter((m, i) => m.heldBy !== null && !keptAsNew(validTransactions[i], m.heldBy)).length;
      const claims: AccountClaim[] = [];
      const transactionsToImport = validTransactions.filter((t, i) => {
        const { heldBy, blankClaimId } = matches[i];
        if (options.assignBlankAccounts && blankClaimId !== null) {
          claims.push({ id: blankClaimId, account: t.account });
          return false;
        }
        return heldBy === null || keptAsNew(t, heldBy);
      });

      const { rows: transactions, categorized, filedByAccount } = await this.fileImportedRows(
        transactionsToImport.map((t) => ({
          date: t.date,
          account: t.account,
          description: t.description,
          amount: t.amount,
          category: t.category,
          original_category: t.category, // Set original_category on import
        })),
      );

      if (transactions.length === 0 && claims.length === 0) {
        return {
          success: false,
          message: `Import failed: All ${validTransactions.length} valid transaction(s) are duplicates. No records imported.`,
          duplicatesFound: duplicateCount,
          invalidRecords: invalidTransactions.length,
          count: 0,
        };
      }

      const marked = await this.markHistory(transactions);
      const lastIdBefore = await this.repository.getMaxTransactionId();
      const { batchId } = await this.keepingBankAnchors(() => this.repository.insertImportBatch(marked, claims));
      await this.autoPairTransfers(lastIdBefore);

      // Automatically sync categories from imported transactions
      let categoriesAdded = 0;
      let newCategories: ImportedCategory[] = [];
      try {
        const syncResult = await this.categoryService.syncCategoriesFromTransactions();
        categoriesAdded = syncResult.addedCount || 0;
        newCategories = syncResult.newCategories || [];
      } catch (err) {
        // Log warning but don't fail import if category sync fails
        console.warn("Failed to auto-sync categories after import:", err);
      }

      // Build detailed success message
      const parts: string[] =
        transactions.length > 0
          ? [`Successfully imported ${transactions.length} transaction(s).`]
          : [];

      if (categorized > 0) parts.push(categorizedByRulesNote(categorized));
      if (filedByAccount > 0) parts.push(accountDefaultNote(filedByAccount));

      if (categoriesAdded > 0) {
        parts.push(`Added ${categoriesAdded} new ${categoriesAdded === 1 ? 'category' : 'categories'}.`);
      }

      if (claims.length > 0) {
        parts.push(`Assigned an account to ${claims.length} existing transaction(s).`);
      }

      if (duplicateCount > 0) {
        parts.push(`Skipped ${duplicateCount} duplicate(s).`);
      }

      if (invalidTransactions.length > 0) {
        parts.push(`Skipped ${invalidTransactions.length} invalid record(s).`);
      }

      return {
        success: true,
        message: parts.join(" "),
        count: transactions.length,
        assignedCount: claims.length,
        duplicatesFound: duplicateCount,
        invalidRecords: invalidTransactions.length,
        skippedRecords: duplicateCount + invalidTransactions.length,
        newCategories,
        categorizedByRules: categorized,
        filedByAccountDefault: filedByAccount,
        historyCount: countHistory(marked),
        ...(batchId !== null ? { importBatchId: batchId } : {}),
        ...(await this.landedSummary(lastIdBefore)),
      };
    } catch (err) {
      console.error("Import error:", err);
      return { success: false, message: "Error importing transactions." };
    }
  }

  /** A live source's rows: an external id dedups only by that id, so same-day twins both land; none new is still a success. */
  async importNormalizedTransactions(
    accountName: string,
    transactions: NormalizedImportedTransaction[],
  ): Promise<ImportResult> {
    if (transactions.length === 0) {
      return { success: false, message: "No transactions to import." };
    }

    try {
      const tally = { missingRequiredFields: 0, invalidDates: 0, invalidAmounts: 0 };
      const candidates = transactions
        .filter((t, i) =>
          !hasError(
            validateRowFields(
              i + 1,
              { date: t.bookedAt, amountText: String(t.amount), description: t.description },
              tally,
            ),
          ),
        )
        .map((t) => ({
          date: t.bookedAt,
          account: accountName,
          description: t.description,
          amount: t.amount,
          category: t.category || "Uncategorized",
          original_category: t.category || "Uncategorized",
          external_id: t.externalId || null,
        }));
      const invalidCount = transactions.length - candidates.length;

      const withId = candidates.filter((t) => t.external_id);
      const withoutId = candidates.filter((t) => !t.external_id);

      const seenIds = await this.repository.findStoredExternalIds(
        accountName,
        withId.map((t) => t.external_id!),
      );
      const newWithId = withId.filter((t) => {
        if (seenIds.has(t.external_id!)) return false;
        seenIds.add(t.external_id!);
        return true;
      });
      const isDuplicate = await this.flagStoredDuplicates(withoutId);
      const { rows: toImport, categorized, filedByAccount } = await this.fileImportedRows([
        ...newWithId,
        ...withoutId.filter((_, i) => !isDuplicate[i]),
      ]);

      const marked = await this.markHistory(toImport);
      const lastIdBefore = await this.repository.getMaxTransactionId();
      const inserted = await this.repository.insertTransactions(marked);
      await this.autoPairTransfers(lastIdBefore);
      const duplicateCount = candidates.length - inserted;

      const parts = [
        inserted > 0 ? `Imported ${inserted} transaction(s).` : "No new transactions.",
        categorizedByRulesNote(categorized),
        accountDefaultNote(filedByAccount),
        duplicateCount > 0 ? `Skipped ${duplicateCount} duplicate(s).` : "",
        invalidCount > 0 ? `Skipped ${invalidCount} invalid record(s).` : "",
      ];
      return {
        success: true,
        message: parts.filter(Boolean).join(" "),
        count: inserted,
        duplicatesFound: duplicateCount,
        invalidRecords: invalidCount,
        categorizedByRules: categorized,
        filedByAccountDefault: filedByAccount,
        historyCount: countHistory(marked),
        ...(await this.landedSummary(lastIdBefore)),
      };
    } catch (err) {
      console.error("Normalized import error:", err);
      return { success: false, message: "Error importing transactions." };
    }
  }

  async importTransactionsSkipDuplicates(
    csvContent: string
  ): Promise<ImportResult> {
    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return { success: false, message: "No data lines found." };
    }

    const transactions = this.parseCSV(lines);
    if (transactions.length === 0) {
      return { success: false, message: "No valid rows found to import." };
    }

    try {
      const isDuplicate = await this.flagStoredDuplicates(transactions);
      const duplicateCount = isDuplicate.filter(Boolean).length;
      const { rows: nonDuplicateTransactions, categorized, filedByAccount } = await this.fileImportedRows(
        transactions.filter((_, i) => !isDuplicate[i]),
      );

      if (nonDuplicateTransactions.length === 0) {
        return {
          success: false,
          message: `Import failed: All ${transactions.length} transactions are duplicates.`,
          duplicatesFound: duplicateCount,
        };
      }

      const marked = await this.markHistory(nonDuplicateTransactions);
      const lastIdBefore = await this.repository.getMaxTransactionId();
      await this.repository.insertTransactions(marked);
      await this.autoPairTransfers(lastIdBefore);

      const message = [
        `Successfully imported ${nonDuplicateTransactions.length} transactions.`,
        categorizedByRulesNote(categorized),
        accountDefaultNote(filedByAccount),
        duplicateCount > 0 ? `Skipped ${duplicateCount} duplicates.` : "",
      ].filter(Boolean).join(" ");

      return {
        success: true,
        message,
        count: nonDuplicateTransactions.length,
        duplicatesFound: duplicateCount,
        categorizedByRules: categorized,
        filedByAccountDefault: filedByAccount,
        historyCount: countHistory(marked),
        ...(await this.landedSummary(lastIdBefore)),
      };
    } catch (err) {
      console.error("Import error:", err);
      return { success: false, message: "Error importing transactions." };
    }
  }

  /** Read before inserting, so an import's own rows never move the line it is measured against. */
  private async markHistory<T extends Pick<NewTransaction, "account" | "date">>(rows: T[]): Promise<Array<T & { history: boolean }>> {
    if (rows.length === 0) return [];
    const earliest = await this.repository.getEarliestDatesByAccount();
    const accountKeyOf = await this.repository.getAccountKeyer();
    return rows.map((row) => {
      const first = earliest.get(accountKeyOf(row));
      return { ...row, history: first !== undefined && row.date < first };
    });
  }

  /** The newest CSV-imported day before `before`, or null (#1146). */
  async getLatestCsvDateBefore(accountId: number, before: string): Promise<string | null> {
    return this.repository.getLatestCsvDateBefore(accountId, before);
  }

  /** Each account's first and last stored day, by account id; an account with no rows has none. */
  async getHistoryRanges(): Promise<Record<number, HistoryRange>> {
    const ranges: Record<number, HistoryRange> = {};
    for (const r of await this.repository.getHistoryRanges()) {
      ranges[Number(r.account_id)] = { earliest: r.earliest, latest: r.latest };
    }
    return ranges;
  }

  /** What an import left needing a category, once everything that can file a row has run (#756). */
  /** A failed pairing never fails the import: the rows landed and the pair stays a suggestion (#979). */
  private async autoPairTransfers(afterId: number): Promise<void> {
    try {
      await this.transferService?.autoPairAfter(afterId);
    } catch (err) {
      console.warn("Failed to auto-pair transfers after import:", err);
    }
  }

  private async landedSummary(afterId: number): Promise<Pick<ImportResult, "uncategorized" | "importedFrom" | "importedTo">> {
    const { uncategorized, from, to } = await this.repository.summarizeRowsAfter(afterId);
    if (!from || !to) return { uncategorized: 0 };
    return { uncategorized, importedFrom: from, importedTo: to };
  }

  /** Every import path's rule pass: a hit takes the rule's category and keeps the bank's in original_category (#537). */
  private async applyCategoryRules<T extends NewTransaction>(
    rows: T[],
  ): Promise<{ rows: T[]; categorized: number }> {
    const match = await this.categoryRules.getMatcher();
    let categorized = 0;
    const applied = rows.map((row) => {
      const rule = match(row.description);
      if (!rule || rule.category_name === row.category) return row;
      categorized++;
      return {
        ...row,
        category: rule.category_name,
        original_category: row.original_category || row.category,
        category_source: "rule" as const,
        pre_rule_category: row.category,
      };
    });
    return { rows: applied, categorized };
  }

  /** Every import path files rows the same way: rules first, then the account's default for what is still uncategorized (#2686). */
  private async fileImportedRows<T extends NewTransaction>(
    rows: T[],
  ): Promise<{ rows: T[]; categorized: number; filedByAccount: number }> {
    const { rows: ruled, categorized } = await this.applyCategoryRules(rows);
    const defaultOf = await this.repository.getAccountDefaultCategories();
    let filedByAccount = 0;
    const filed = ruled.map((row) => {
      const fallback = isUncategorized(row.category) ? defaultOf(row.account) : null;
      if (!fallback || isUncategorized(fallback)) return row;
      filedByAccount++;
      return { ...row, category: fallback, original_category: row.original_category || row.category };
    });
    return { rows: filed, categorized, filedByAccount };
  }

  /** dateFormat is the mapping's, named in an unreadable-date note; unset, the file is already YYYY-MM-DD. */
  async previewImport(csvContent: string, dateFormat?: string): Promise<PreviewResult> {
    const lines = csvContent
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      return {
        success: false,
        message: "No data lines found.",
        transactions: [],
        columnMapping: {
          date: -1,
          account: -1,
          description: -1,
          amount: -1,
          category: -1,
        },
        validation: {
          totalRows: 0,
          validRows: 0,
          duplicates: 0,
          missingRequiredFields: 0,
          invalidDates: 0,
          invalidAmounts: 0,
        },
        existingDuplicates: 0,
        summary: summarizePreviewRows([], new Set()),
      };
    }

    try {
      const previewData = this.parseCSVWithValidation(lines, dateFormat);

      // Check for existing duplicates in the database and mark individual transactions
      const matchRule = await this.categoryRules.getMatcher();
      const transactionsWithDbDuplicates = fileRuleHits(
        await this.markHistory(await this.markDatabaseDuplicates(previewData.transactions)),
        matchRule,
      );

      // Count how many are marked as database duplicates
      const existingDuplicates = transactionsWithDbDuplicates.filter((t) =>
        t.issues.some(
          (issue) =>
            issue.type === "error" && issue.column === "database_duplicate"
        )
      ).length;

      // Recalculate valid rows after marking database duplicates
      const updatedValidRows = transactionsWithDbDuplicates.filter(
        (t) => !t.issues.some((issue) => issue.type === "error")
      ).length;

      const existingCategoryNames = new Set(
        await this.categoryService.getCategoryNames()
      );

      return {
        ...previewData,
        transactions: transactionsWithDbDuplicates,
        validation: {
          ...previewData.validation,
          validRows: updatedValidRows,
        },
        existingDuplicates,
        summary: summarizePreviewRows(transactionsWithDbDuplicates, existingCategoryNames, matchRule),
      };
    } catch (err) {
      console.error("Preview error:", err);
      return {
        success: false,
        message: "Error parsing CSV file.",
        transactions: [],
        columnMapping: {
          date: -1,
          account: -1,
          description: -1,
          amount: -1,
          category: -1,
        },
        validation: {
          totalRows: 0,
          validRows: 0,
          duplicates: 0,
          missingRequiredFields: 0,
          invalidDates: 0,
          invalidAmounts: 0,
        },
        existingDuplicates: 0,
        summary: summarizePreviewRows([], new Set()),
      };
    }
  }

  private parseCSV(lines: string[]): Omit<Transaction, "id">[] {
    // CSV split that ignores commas inside quotes
    const splitLine = (line: string) =>
      line
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((s) => s.replace(/^\s*"|"\s*$/g, "").trim());

    // detect header
    let startIndex = 0;
    const firstCols = splitLine(lines[0]);
    let headerNames: string[] | null = null;

    if (firstCols.some((c) => /date|amount|description|account/i.test(c))) {
      startIndex = 1;
      headerNames = firstCols.map((h) =>
        String(h || "")
          .toLowerCase()
          .trim()
      );
    }

    const transactions: Omit<Transaction, "id">[] = [];

    for (let i = startIndex; i < lines.length; i++) {
      const cols = splitLine(lines[i]);
      if (cols.length < 2) continue;

      // find amount column
      let amountIndex = -1;
      const amountHeaderIndex = headerNames?.indexOf("amount") ?? -1;
      if (amountHeaderIndex >= 0) {
        amountIndex = amountHeaderIndex;
      } else {
        for (let j = cols.length - 1; j >= 0; j--) {
          const maybe = cols[j].replace(/[^0-9.-]/g, "");
          if (maybe === "") continue;
          const v = parseFloat(maybe);
          if (!isNaN(v)) {
            amountIndex = j;
            break;
          }
        }
      }

      if (amountIndex === -1) continue;

      // map columns
      let date = "";
      let account = "";
      let desc = "";
      let category = "Uncategorized";

      if (headerNames) {
        const get = (name: string) => {
          const idx = headerNames!.indexOf(name);
          return idx >= 0 && idx < cols.length ? cols[idx] : "";
        };
        date = get("date") || cols[0] || "";
        account = get("account") || "";
        desc = get("description") || get("memo") || get("details") || "";
        category = get("category") || "Uncategorized";
      } else {
        date = cols[0] || "";
        desc =
          amountIndex > 1
            ? cols.slice(1, amountIndex).join(", ")
            : cols[1] || "";
        category =
          amountIndex + 1 < cols.length
            ? cols[amountIndex + 1]
            : "Uncategorized";
      }

      const amountRaw = cols[amountIndex].replace(/[^0-9.-]/g, "");
      const amount = parseFloat(amountRaw || "0");

      if (!date || isNaN(amount)) continue;

      transactions.push({ date, account, description: desc, amount, category });
    }

    return transactions;
  }

  private parseCSVWithValidation(
    lines: string[],
    dateFormat?: string,
  ): Omit<PreviewResult, "existingDuplicates" | "summary"> {
    // CSV split that ignores commas inside quotes
    const splitLine = (line: string) =>
      line
        .split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)
        .map((s) => s.replace(/^\s*"|"\s*$/g, "").trim());

    // detect header
    let startIndex = 0;
    const firstCols = splitLine(lines[0]);
    let headerNames: string[] | null = null;

    const columnMapping = {
      date: -1,
      account: -1,
      description: -1,
      amount: -1,
      category: -1,
    };

    if (firstCols.some((c) => /date|amount|description|account/i.test(c))) {
      startIndex = 1;
      headerNames = firstCols.map((h) =>
        String(h || "")
          .toLowerCase()
          .trim()
      );

      // Map column indices
      columnMapping.date = headerNames.indexOf("date");
      columnMapping.account = headerNames.indexOf("account");
      columnMapping.description = Math.max(
        headerNames.indexOf("description"),
        headerNames.indexOf("memo"),
        headerNames.indexOf("details")
      );
      columnMapping.amount = headerNames.indexOf("amount");
      columnMapping.category = headerNames.indexOf("category");
    }

    const transactions: PreviewTransaction[] = [];
    const validation = {
      totalRows: 0,
      validRows: 0,
      duplicates: 0,
      missingRequiredFields: 0,
      invalidDates: 0,
      invalidAmounts: 0,
    };

    for (let i = startIndex; i < lines.length; i++) {
      const cols = splitLine(lines[i]);
      validation.totalRows++;

      if (cols.length < 2) continue;

      const issues: ValidationIssue[] = [];
      const row = i + 1; // 1-based row number for user display

      // find amount column if not mapped from header
      let amountIndex = columnMapping.amount;
      if (amountIndex === -1) {
        for (let j = cols.length - 1; j >= 0; j--) {
          const maybe = cols[j].replace(/[^0-9.-]/g, "");
          if (maybe === "") continue;
          const v = parseFloat(maybe);
          if (!isNaN(v)) {
            amountIndex = j;
            columnMapping.amount = j;
            break;
          }
        }
      }

      if (amountIndex === -1) {
        issues.push({
          type: "error",
          row,
          column: "amount",
          message: "No valid amount found in row",
        });
        validation.missingRequiredFields++;
      }

      // map columns
      let date = "";
      let account = "";
      let desc = "";
      let category = "Uncategorized";

      if (headerNames) {
        const get = (name: string) => {
          const idx = headerNames!.indexOf(name);
          return idx >= 0 && idx < cols.length ? cols[idx] : "";
        };
        date = get("date") || cols[0] || "";
        account = get("account") || "";
        desc = get("description") || get("memo") || get("details") || "";
        category = get("category") || "Uncategorized";
      } else {
        date = cols[0] || "";
        desc =
          amountIndex > 1
            ? cols.slice(1, amountIndex).join(", ")
            : cols[1] || "";
        category =
          amountIndex + 1 < cols.length
            ? cols[amountIndex + 1]
            : "Uncategorized";
      }

      const amountText = amountIndex >= 0 ? cols[amountIndex].trim() : "";
      issues.push(
        ...validateRowFields(row, { date, amountText, description: desc }, validation, dateFormat),
      );
      const amount = parseFloat(amountText || "0");

      if (!hasError(issues)) {
        validation.validRows++;
      }

      transactions.push({
        row,
        date,
        account,
        description: desc,
        amount,
        category,
        issues,
      });
    }

    return {
      success: validation.validRows > 0,
      message:
        validation.validRows === 0 ? "No valid transactions found" : undefined,
      transactions,
      columnMapping,
      validation,
    };
  }

  /** Per-row "already stored" flags; each stored match absorbs one row, so n identical rows against m stored import n - m. */
  async flagStoredDuplicates(rows: DuplicateMatchFields[]): Promise<boolean[]> {
    return (await this.matchStoredRows(rows)).map((m) => m.heldBy !== null);
  }

  /** One stored row per incoming row; claiming, not wildcard-matching, keeps a second account's same charge (#396, #424). */
  private async matchStoredRows(rows: DuplicateMatchFields[]): Promise<StoredRowMatch[]> {
    const accountKeyOf = await this.repository.getAccountKeyer();
    const unclaimed = new Map<string, Transaction[]>();
    for (const stored of await this.repository.findDuplicateTransactions(rows)) {
      const key = duplicateMatchKey(stored, accountKeyOf, true);
      const held = unclaimed.get(key);
      if (held) held.push(stored);
      else unclaimed.set(key, [stored]);
    }
    const taken = new Map<string, number>();
    const take = (key: string) => {
      const next = taken.get(key) ?? 0;
      const stored = unclaimed.get(key)?.[next];
      if (stored === undefined) return null;
      taken.set(key, next + 1);
      return stored;
    };
    const own = rows.map((row) => take(duplicateMatchKey(row, accountKeyOf)));
    return rows.map((row, i) => ({
      heldBy: own[i] ? (own[i].description ?? "") : null,
      blankClaimId:
        own[i] || accountKeyOf(row) === BLANK_ACCOUNT_KEY
          ? null
          : (take(duplicateMatchKey({ ...row, account: "", account_id: null }, accountKeyOf))?.id ?? null),
    }));
  }

  /** Invalid rows are left out of matching because the import never considers them. */
  private async markDatabaseDuplicates(
    transactions: PreviewTransaction[]
  ): Promise<PreviewTransaction[]> {
    try {
      const valid = transactions.filter(
        (t) => !t.issues.some((issue) => issue.type === "error")
      );
      const matches = await this.matchStoredRows(valid);
      const matchOf = new Map(valid.map((t, i) => [t, matches[i]]));

      return transactions.map((transaction) => {
        const match = matchOf.get(transaction);
        if (match && match.heldBy !== null) {
          return {
            ...transaction,
            issues: [
              ...transaction.issues,
              {
                type: "error" as const,
                row: transaction.row,
                column: "database_duplicate",
                message:
                  "Transaction already exists in database - will not be imported",
                value: match.heldBy,
              },
            ],
          };
        }
        if (match?.blankClaimId != null) {
          return {
            ...transaction,
            issues: [
              ...transaction.issues,
              {
                type: "warning" as const,
                row: transaction.row,
                column: BLANK_ACCOUNT_MATCH,
                message: "Already stored without an account",
              },
            ],
          };
        }
        return transaction;
      });
    } catch (error) {
      console.error("Error marking database duplicates:", error);
      return transactions;
    }
  }

  async updateTransactionCategory(id: number, category: string): Promise<void> {
    return this.repository.updateTransactionCategory(id, category);
  }

  /** Deletes a transaction by its ID */
  async deleteTransaction(id: number): Promise<void> {
    return this.repository.deleteTransaction(id);
  }

  /** The cash transactions Cash Status sums into actual revenue and expense (#1287) */
  async getCashChurnTransactionsForMonth(month: string): Promise<CashChurnTransaction[]> {
    return this.repository.getCashChurnTransactionsForMonth(month);
  }

  async cleanup(): Promise<void> {
    await this.repository.cleanup();
  }

  async bulkSetCategory(ids: number[], category: string): Promise<{ changed: number; previous: { id: number; category: string; categorySource: string }[] }> {
    this.validateBulkIds(ids);
    const trimmed = category?.trim();
    if (!trimmed) throw new ValidationError("A category is required");
    return this.repository.bulkSetCategory(ids, trimmed);
  }

  async bulkRestoreCategories(previous: { id: number; category: string; categorySource: string }[]): Promise<void> {
    return this.repository.bulkRestoreCategories(previous);
  }

  async bulkSetBucket(ids: number[], ruleCategoryId: number | null): Promise<{ changed: number; previous: { id: number; ruleCategoryOverrideId: number | null }[] }> {
    this.validateBulkIds(ids);
    return this.repository.bulkSetBucket(ids, ruleCategoryId);
  }

  async bulkRestoreBuckets(previous: { id: number; ruleCategoryOverrideId: number | null }[]): Promise<void> {
    return this.repository.bulkRestoreBuckets(previous);
  }

  private validateBulkIds(ids: number[]): void {
    if (!Array.isArray(ids) || ids.length === 0) throw new ValidationError("Choose at least one item (ids)");
    if (ids.length > BULK_LABEL_MAX_IDS) throw new ValidationError(`Choose at most ${BULK_LABEL_MAX_IDS} items at a time`);
  }
}
