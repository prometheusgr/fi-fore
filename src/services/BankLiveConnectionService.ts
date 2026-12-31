import {
  BankLiveConnection,
  BankLiveConnectionListing,
  BankLiveConnectionSyncStatus,
  NewLinkedAccount,
  ProviderConnectionInfo,
  ProviderLinkRow,
} from "../models/BankLiveConnection";
import { AccountType } from "../models/Account";
import { AccountRepository } from "../repositories/AccountRepository";
import { BankLiveConnectionRepository } from "../repositories/BankLiveConnectionRepository";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { sqliteErrorCode } from "../utils/sqliteErrors";

const VALID_SYNC_STATUSES: readonly BankLiveConnectionSyncStatus[] = [
  "connected",
  "disconnected",
  "error",
  "needs_reauth",
];

function isAccountType(value: string): value is AccountType {
  return (Object.values(AccountType) as string[]).includes(value);
}

export interface NewAccount {
  name: string;
  /** Unchecked form input; validated as an AccountType. */
  accountType: string;
  bankName: string | null;
}

/** Links an existing account, or one created in the same save. */
export type ProviderLink = { externalAccountId: string } & (
  | { accountId: number }
  | { newAccount: NewAccount }
);

export class BankLiveConnectionService {
  constructor(
    private repo: BankLiveConnectionRepository,
    private accounts: AccountRepository,
  ) {}

  async getByAccountId(accountId: number): Promise<BankLiveConnection | null> {
    return this.repo.getByAccountId(accountId);
  }

  async getAll(): Promise<BankLiveConnectionListing[]> {
    return this.repo.getAll();
  }

  async createConnection(
    accountId: number,
    provider: string,
    externalAccountId: string,
  ): Promise<number> {
    if (!provider?.trim()) throw new ValidationError("Provider is required");
    if (!externalAccountId?.trim())
      throw new ValidationError("External account id is required");

    // The UNIQUE constraints are the duplicate check, so concurrent creates can't both pass a lookup (#195).
    try {
      return await this.repo.create({
        account_id: accountId,
        provider: provider.trim(),
        external_account_id: externalAccountId.trim(),
      });
    } catch (err) {
      const code = sqliteErrorCode(err);
      if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") {
        throw new NotFoundError("Account", accountId);
      }
      if (code === "SQLITE_CONSTRAINT_UNIQUE") {
        throw new ConflictError(
          (await this.repo.getByAccountId(accountId))
            ? `Account ${accountId} already has a live connection`
            : "That bank account is already linked to another account",
        );
      }
      throw err;
    }
  }

  async updateStatus(
    accountId: number,
    fields: Partial<
      Pick<BankLiveConnection, "sync_status" | "last_synced_at" | "last_attempted_at" | "last_error" | "external_connection_id" | "history_backfilled_to" | "history_empty_windows" | "history_complete">
    >,
  ): Promise<void> {
    if (
      fields.sync_status !== undefined &&
      !VALID_SYNC_STATUSES.includes(fields.sync_status)
    ) {
      throw new Error(`Invalid sync status: ${fields.sync_status}`);
    }
    await this.repo.update(accountId, fields);
  }

  async deleteConnection(accountId: number): Promise<void> {
    await this.repo.delete(accountId);
  }

  /** Replaces a provider's links to the shown external accounts; any invalid link leaves the old ones, and creates nothing. */
  async replaceProviderConnections(
    provider: string,
    links: ProviderLink[],
    shownExternalIds: string[],
  ): Promise<void> {
    const newNames = new Set<string>();
    const rows: ProviderLinkRow[] = [];
    for (const link of links) {
      const target =
        "newAccount" in link
          ? { new_account: await this.checkNewAccount(link.newAccount, newNames) }
          : { account_id: link.accountId };
      rows.push({ external_account_id: link.externalAccountId.trim(), ...target });
    }
    if (rows.some((row) => !row.external_account_id)) throw new ValidationError("External account id is required");
    const accountIds = rows.flatMap((r) => ("account_id" in r ? [r.account_id] : []));
    if (new Set(accountIds).size < accountIds.length)
      throw new ValidationError("Each account can link to only one bank account. Pick a different account or Skip.");
    if (new Set(rows.map((r) => r.external_account_id)).size < rows.length)
      throw new ValidationError("Each bank account can link to only one account");

    try {
      await this.repo.replaceForProvider(provider, rows, shownExternalIds.map((id) => id.trim()));
    } catch (err) {
      const code = sqliteErrorCode(err);
      if (code === "SQLITE_CONSTRAINT_FOREIGNKEY") throw new ValidationError("One of the picked accounts no longer exists");
      if (code === "SQLITE_CONSTRAINT_UNIQUE" && (await this.anyNameTaken(rows)))
        throw new ConflictError("An account with one of the new names already exists. Use another name.");
      if (code === "SQLITE_CONSTRAINT_UNIQUE")
        throw new ConflictError("One of the picked accounts is already linked to another bank connection");
      throw err;
    }
  }

  /** The save rolled back, so a new name that exists now was taken by someone else mid-save. */
  private async anyNameTaken(rows: ProviderLinkRow[]): Promise<boolean> {
    for (const row of rows) {
      if ("new_account" in row && (await this.accounts.getAccountByName(row.new_account.name))) return true;
    }
    return false;
  }

  /** Before any write: a blank, repeated or taken name would fail the save part-way. */
  private async checkNewAccount(account: NewAccount, newNames: Set<string>): Promise<NewLinkedAccount> {
    const name = account.name.trim();
    if (!name) throw new ValidationError("Enter a name for each new account.");
    if (!isAccountType(account.accountType))
      throw new ValidationError(`Pick Cash, Credit or Investment as the type of new account "${name}".`);
    if (newNames.has(name.toLowerCase()))
      throw new ValidationError(`Two new accounts are named "${name}". Give each one its own name.`);
    newNames.add(name.toLowerCase());
    if (await this.accounts.getAccountByName(name))
      throw new ConflictError(`An account named "${name}" already exists. Pick it in the list, or use another name.`);
    return { name, account_type: account.accountType, bank_name: account.bankName?.trim() || null };
  }

  async saveProviderConnections(provider: string, infos: ProviderConnectionInfo[]): Promise<void> {
    await this.repo.saveProviderConnections(provider, infos);
  }

  async deleteProviderConnections(provider: string): Promise<void> {
    await this.repo.deleteForProvider(provider);
  }
}
