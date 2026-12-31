import { CsvMappingService } from "./CsvMappingService";
import { TransactionService } from "./TransactionService";
import { AccountService } from "./AccountService";
import { StatementBalanceService } from "./StatementBalanceService";
import { Account, AccountType, isAccountType, isClosed } from "../models/Account";
import type { ImportRoute } from "../models/AccountUpdate";
import type { PendingImportAccount, PendingImportAccounts } from "../models/AccountMatch";
import {
  type ColumnRole,
  type CsvColumnMapping,
  type DetectedMapping,
} from "../models/CsvColumnMapping";
import type { PreviewResult, PreviewTransaction } from "../models/Transaction";
import { parseCsvLine } from "../utils/csvUtils";

// The import error lists this many rejected rows, then a count of the rest.
const MAX_INVALID_ROWS_SHOWN = 10;
// A description the user chose may be any free-text column, never one detection reads as an account, date, money or category.
const TEXT_ROLES = new Set<ColumnRole>(["description", "reference", "skip", "type_indicator"]);

export type AccountRoutedMapping = Omit<
  CsvColumnMapping,
  "id" | "account_id" | "mapping_name" | "created_at" | "updated_at"
>;

export type AccountMappingConfig = Omit<AccountRoutedMapping, "account_column" | "account_value_matches">;

export interface MappedPreview {
  standardCsv: string;
  preview: PreviewResult;
  accountIds: number[];
  unmatched: string[];
  accounts: Account[];
}

export interface AccountMatchChoice {
  value: string;
  choice: string;
}

/** The matches less the values a new account now takes */
export function withoutValues(matches: Record<string, number>, values: string[]): Record<string, number> {
  const kept = { ...matches };
  for (const value of values) delete kept[value];
  return kept;
}

/** The match form's choices: accounts of yours by value, and new ones Import will add (#2474) */
export function splitAccountChoices(choices: AccountMatchChoice[]): { matches: Record<string, number>; pending: PendingImportAccount[] } {
  const matches: Record<string, number> = {};
  const pending: PendingImportAccount[] = [];
  for (const { value, choice } of choices) {
    const type = choice.startsWith("new:") ? choice.slice("new:".length) : "";
    if (isAccountType(type)) {
      if (value) pending.push({ value, type });
      continue;
    }
    const id = parseInt(choice, 10);
    if (id) matches[value] = id;
  }
  return { matches, pending };
}

// A file holding one account's rows goes to the account the user selected, as before #271.
export function routeToSelectedAccount(
  values: string[],
  matches: Record<string, number>,
  accountId?: number,
): Record<string, number> {
  if (!accountId || values.length !== 1 || values[0] in matches) return matches;
  return { ...matches, [values[0]]: accountId };
}

// Rows added or already stored both mean the file was read, so its accounts are checked (#2406).
export function importReadFile(result: { success: boolean; duplicatesFound?: number }): boolean {
  return result.success || (result.duplicatesFound ?? 0) > 0;
}

function isRejectedRow(t: PreviewTransaction): boolean {
  return rowErrors(t).length > 0;
}

function rowErrors(t: PreviewTransaction) {
  return (t.issues || []).filter((i) => i.type === "error" && i.column !== "database_duplicate");
}

export class CsvImportService {
  constructor(
    private mappingService: CsvMappingService,
    private transactionService: TransactionService,
    private accountService: AccountService,
    private statementBalanceService: StatementBalanceService,
  ) {}

  async saveAccountMapping(accountId: number, config: AccountMappingConfig): Promise<void> {
    const existing = await this.mappingService.getMappingForAccount(accountId);
    if (existing) {
      await this.mappingService.updateMapping(existing.id, config);
      return;
    }
    await this.mappingService.saveMapping({ account_id: accountId, mapping_name: "Default", ...config });
  }

  async createOrFindAccount(name: string, type: AccountType): Promise<number> {
    const created = await this.accountService.createAccount(name, type);
    // A resubmitted form finds the account it created the first time.
    const accountId =
      created.accountId ??
      (name
        ? (await this.accountService.getAllAccounts()).find(
            (a) => a.name.trim().toLowerCase() === name.toLowerCase(),
          )?.id
        : undefined);
    if (!accountId) {
      throw new Error(`Could not create account "${name}": ${created.message}`);
    }
    return accountId;
  }

  /** Import adds the accounts the Accounts step asked for, and remembers them when it was told to (#2474). */
  async createPendingAccounts(pending: PendingImportAccounts): Promise<number[]> {
    const created: Record<string, number> = {};
    for (const { value, type } of pending.accounts) created[value] = await this.createOrFindAccount(value, type);
    const kept = pending.mappingId ? await this.mappingService.getMappingById(pending.mappingId) : null;
    if (kept) {
      await this.mappingService.updateMapping(kept.id, { account_value_matches: { ...(kept.account_value_matches ?? {}), ...created } });
    }
    return Object.values(created);
  }

  /** Drops a kept layout's remembered matches, so the Accounts step asks again; the columns stay. */
  async forgetAccountMatches(mappingId: number): Promise<CsvColumnMapping | null> {
    const kept = await this.mappingService.getMappingById(mappingId);
    if (!kept || kept.account_column == null) return null;
    await this.mappingService.updateMapping(kept.id, { account_value_matches: {} });
    return { ...kept, account_value_matches: {} };
  }

  /** Saves the multi-account mapping with every value it can match; returns the mapping to preview with. */
  async saveMultiAccountMapping(
    csvContent: string,
    config: AccountRoutedMapping,
    options: { mappingId?: number; submitted: Record<string, number>; accountId?: number; released?: string[] },
  ): Promise<{ mapping: AccountRoutedMapping; mappingId?: number }> {
    const existing = options.mappingId
      ? await this.mappingService.getMappingById(options.mappingId)
      : await this.mappingService.findMultiAccountMapping(csvContent, config);
    const values = this.mappingService.extractAccountValues(csvContent, config);
    const matches = routeToSelectedAccount(
      values,
      withoutValues({ ...(existing?.account_value_matches ?? {}), ...options.submitted }, options.released ?? []),
      options.accountId,
    );
    const mapping: AccountRoutedMapping = { ...config, account_value_matches: matches };

    const resolved = this.mappingService.resolveAccountValues(
      values,
      matches,
      await this.accountService.getAllAccounts(),
    );
    const toSave = { ...mapping, account_value_matches: { ...matches, ...resolved.matches } };
    if (existing) {
      await this.mappingService.updateMapping(existing.id, toSave);
      return { mapping, mappingId: existing.id };
    }
    const mappingId = await this.mappingService.saveMapping({
      account_id: null,
      mapping_name: "Multi-account",
      ...toSave,
    });
    return { mapping, mappingId };
  }

  async previewForAccount(
    csvContent: string,
    mapping: AccountRoutedMapping,
    account: { id: number; name: string },
  ): Promise<MappedPreview> {
    const standardCsv = this.mappingService.applyMapping(csvContent, mapping, account.name);
    const preview = await this.transactionService.previewImport(standardCsv, mapping.date_format);
    return { standardCsv, preview, accountIds: [account.id], unmatched: [], accounts: [] };
  }

  /** Previews a file whose account column routes rows; values the mapping cannot match, and no new account takes, come back unmatched. */
  async previewAcrossAccounts(csvContent: string, mapping: AccountRoutedMapping, pendingValues: string[] = []): Promise<MappedPreview> {
    const accounts = await this.accountService.getAllAccounts();
    const resolved = this.mappingService.resolveAccountValues(
      this.mappingService.extractAccountValues(csvContent, mapping),
      mapping.account_value_matches ?? {},
      accounts,
    );
    const pending = new Set(pendingValues);
    const names = new Map(resolved.names);
    for (const value of resolved.unmatched) if (pending.has(value)) names.set(value, value);
    const unmatched = resolved.unmatched.filter((value) => !pending.has(value));
    const standardCsv = this.mappingService.applyMapping(csvContent, mapping, "", names);
    const preview = await this.transactionService.previewImport(standardCsv, mapping.date_format);
    return { standardCsv, preview, accountIds: resolved.accountIds, unmatched, accounts };
  }

  /** Marks the accounts imported and records their CSV balance; best-effort, the rows are already committed. */
  async recordImportedAccounts(csvContent: string, accountIds: number[], route: ImportRoute | null): Promise<void> {
    try {
      for (const accountId of accountIds) {
        await this.accountService.touchLastImportedAt(accountId, route);
      }
    } catch (err) {
      console.error("Last-imported update failed (non-fatal):", err);
    }
    try {
      await this.updateStatementBalances(csvContent, accountIds);
    } catch (err) {
      console.error("Balance auto-update failed (non-fatal):", err);
    }
  }

  async describeInvalidRows(csvContent: string): Promise<string[]> {
    try {
      const preview = await this.transactionService.previewImport(csvContent);
      const invalidRows = preview.transactions.filter(isRejectedRow);
      const details = invalidRows
        .slice(0, MAX_INVALID_ROWS_SHOWN)
        .map(
          (t) =>
            `Row ${t.row}: ${t.description || "(no description)"} — ${rowErrors(t)
              .map((i) => i.message)
              .join(", ")}`,
        );
      const more = invalidRows.length - details.length;
      if (more > 0) details.push(`...and ${more} more`);
      return details;
    } catch {
      return [];
    }
  }

  /** The one open account whose saved columns fit this file, so Import's Accounts step answers itself (#2473); none when several fit. */
  async recognizeAccount(csvContent: string): Promise<number | undefined> {
    const detected = this.mappingService.detectMapping(csvContent);
    const open = new Set(
      (await this.accountService.getAllAccounts()).filter((a) => !isClosed(a)).map((a) => a.id),
    );
    const fitting = (await this.mappingService.getAllMappings()).filter(
      (m) => m.account_id != null && open.has(m.account_id) && this.mappingFitsFile(csvContent, m, detected),
    );
    const accountIds = new Set(fitting.map((m) => m.account_id as number));
    return accountIds.size === 1 ? [...accountIds][0] : undefined;
  }

  // Each money column must be read as the same kind here, descriptions as text, and some row must read.
  mappingFitsFile(csvContent: string, mapping: CsvColumnMapping, detected: DetectedMapping): boolean {
    if (!this.mappingService.mappingFitsDetection(mapping, detected)) return false;
    const roleAt = (index: number) => detected.columns.find((c) => c.index === index)?.role;
    const money: Array<[number | null, ColumnRole]> = [
      [mapping.amount_column, "amount"],
      [mapping.debit_column, "debit"],
      [mapping.credit_column, "credit"],
    ];
    if (money.some(([index, role]) => index != null && roleAt(index) !== role)) return false;
    if (mapping.description_columns.some((index) => !TEXT_ROLES.has(roleAt(index) as ColumnRole))) return false;
    try {
      return this.mappedRowCount(csvContent, mapping) > 0;
    } catch {
      return false;
    }
  }

  private mappedRowCount(csvContent: string, mapping: CsvColumnMapping): number {
    return this.mappingService.applyMapping(csvContent, mapping, "").split("\n").filter((l) => l.trim()).length - 1;
  }

  /** 1-based row numbers the import skipped as invalid; stored duplicates are not rejected. */
  private async rejectedRowNumbers(csvContent: string): Promise<Set<number>> {
    const preview = await this.transactionService.previewImport(csvContent);
    return new Set(preview.transactions.filter(isRejectedRow).map((t) => t.row));
  }

  /** Records each account's last CSV balance; with several accounts, only that account's rows count. */
  private async updateStatementBalances(csvContent: string, accountIds: number[]): Promise<void> {
    const csvLines = csvContent.split(/\r?\n/).filter((l: string) => l.trim());
    if (csvLines.length <= 1) return;
    const header = parseCsvLine(csvLines[0]).map((h: string) => h.toLowerCase().trim());
    const balanceIdx = header.indexOf("balance");
    if (balanceIdx < 0) return;
    const dateIdx = header.indexOf("date");
    const accountIdx = header.indexOf("account");

    const idByName =
      accountIds.length > 1
        ? new Map(
            (await this.accountService.getAllAccounts())
              .filter((a) => accountIds.includes(a.id))
              .map((a) => [a.name.trim().toLowerCase(), a.id]),
          )
        : null;

    const rejectedRows = await this.rejectedRowNumbers(csvContent);
    const pending = new Set(accountIds);
    for (let i = csvLines.length - 1; i >= 1 && pending.size > 0; i--) {
      if (rejectedRows.has(i + 1)) continue;
      const cols = parseCsvLine(csvLines[i]);
      const accountId = idByName
        ? idByName.get((cols[accountIdx] || "").trim().toLowerCase())
        : accountIds[0];
      if (accountId === undefined || !pending.has(accountId)) continue;

      const balanceStr = (cols[balanceIdx] || "").trim();
      if (!balanceStr || balanceStr === "0") continue;
      pending.delete(accountId);
      const balance = parseFloat(balanceStr);
      const date = dateIdx >= 0 ? (cols[dateIdx] || "").trim() : "";
      if (!isNaN(balance) && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        await this.statementBalanceService.createOrUpdateStatementBalance({
          account_id: accountId,
          statement_date: date,
          balance,
          notes: "Auto-imported from CSV",
        });
      }
    }
  }
}
