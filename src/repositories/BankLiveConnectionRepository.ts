import {
  BankLiveConnection,
  BankLiveConnectionListing,
  NewLinkedAccount,
  ProviderConnectionInfo,
  ProviderLinkRow,
} from "../models/BankLiveConnection";
import { AccountRepository } from "./AccountRepository";
import { BankRepository } from "./BankRepository";
import { BaseRepository } from "./BaseRepository";

type ResolvedLink = Pick<BankLiveConnection, "account_id" | "external_account_id">;

export class BankLiveConnectionRepository extends BaseRepository {
  async create(
    connection: Pick<BankLiveConnection, "account_id" | "provider" | "external_account_id">,
  ): Promise<number> {
    await this.runAsync(
      `INSERT INTO bank_live_connections (account_id, provider, external_account_id)
       VALUES (?, ?, ?);`,
      [connection.account_id, connection.provider, connection.external_account_id],
    );

    const result = await this.getAsync<{ id: number }>(
      `SELECT id FROM bank_live_connections WHERE account_id = ?;`,
      [connection.account_id],
    );

    if (!result) throw new Error("Failed to create bank live connection");
    return Number(result.id);
  }

  async getByAccountId(accountId: number): Promise<BankLiveConnection | null> {
    const row = await this.getAsync<BankLiveConnection>(
      `SELECT * FROM bank_live_connections WHERE account_id = ?;`,
      [accountId],
    );
    if (!row) return null;
    return this.toBankLiveConnection(row);
  }

  async getAll(): Promise<BankLiveConnectionListing[]> {
    const rows = await this.allAsync<BankLiveConnectionListing>(
      `SELECT c.*, a.name AS account_name, a.closed_on AS account_closed_on, b.name AS bank_name, p.org_url, p.sfin_url
       FROM bank_live_connections c
       JOIN accounts a ON a.id = c.account_id
       LEFT JOIN banks b ON b.id = a.bank_id
       LEFT JOIN provider_connections p ON p.provider = c.provider AND p.external_connection_id = c.external_connection_id
       ORDER BY b.name IS NULL, b.name, a.name;`,
    );
    return rows.map((row) => this.toBankLiveConnection(row));
  }

  async update(
    accountId: number,
    fields: Partial<
      Pick<BankLiveConnection, "sync_status" | "last_synced_at" | "last_attempted_at" | "last_error" | "external_connection_id" | "history_backfilled_to" | "history_empty_windows" | "history_complete">
    >,
  ): Promise<void> {
    const parts: string[] = [];
    const values: (string | number | null)[] = [];

    if (fields.sync_status !== undefined) {
      parts.push("sync_status = ?");
      values.push(fields.sync_status);
    }
    if (fields.last_synced_at !== undefined) {
      parts.push("last_synced_at = ?");
      values.push(fields.last_synced_at);
    }
    if (fields.last_attempted_at !== undefined) {
      parts.push("last_attempted_at = ?");
      values.push(fields.last_attempted_at);
    }
    if (fields.last_error !== undefined) {
      parts.push("last_error = ?");
      values.push(fields.last_error);
    }
    if (fields.external_connection_id !== undefined) {
      parts.push("external_connection_id = ?");
      values.push(fields.external_connection_id);
    }
    for (const column of ["history_backfilled_to", "history_empty_windows", "history_complete"] as const) {
      if (fields[column] === undefined) continue;
      parts.push(`${column} = ?`);
      values.push(fields[column] ?? null);
    }

    if (parts.length === 0) return;

    parts.push("updated_at = CURRENT_TIMESTAMP");
    values.push(accountId);

    await this.runAsync(
      `UPDATE bank_live_connections SET ${parts.join(", ")} WHERE account_id = ?;`,
      values,
    );
  }

  /** Unlinking forgets the bank's balances and positions too: a relink starts a new check, not one against a ledger that moved on. */
  async delete(accountId: number): Promise<void> {
    await this.runAsync(`DELETE FROM bank_balance_snapshots WHERE account_id = ?;`, [accountId]);
    await this.runAsync(`DELETE FROM investment_holdings WHERE account_id = ?;`, [accountId]);
    await this.runAsync(
      `DELETE FROM bank_live_connections WHERE account_id = ?;`,
      [accountId],
    );
  }

  /** Swaps a provider's links atomically, creating any new accounts in the same transaction; a kept link keeps its sync status. */
  async replaceForProvider(provider: string, linkRows: ProviderLinkRow[], shownExternalIds: string[]): Promise<void> {
    const same = (row: BankLiveConnection, link: ResolvedLink) =>
      Number(row.account_id) === link.account_id && row.external_account_id === link.external_account_id;

    await this.db.executeTransaction(async () => {
      const links: ResolvedLink[] = [];
      for (const { external_account_id, ...target } of linkRows) {
        const account_id = "new_account" in target ? await this.createLinkedAccount(target.new_account) : target.account_id;
        links.push({ account_id, external_account_id });
      }
      // Only links shown or reused by `links` are replaced.
      const inScope = (row: BankLiveConnection) =>
        shownExternalIds.includes(row.external_account_id) ||
        links.some((link) => link.account_id === Number(row.account_id) || link.external_account_id === row.external_account_id);
      const current = await this.allAsync<BankLiveConnection>(
        `SELECT * FROM bank_live_connections WHERE provider = ?;`,
        [provider],
      );
      for (const row of current) {
        if (inScope(row) && !links.some((link) => same(row, link))) await this.delete(Number(row.account_id));
      }
      for (const link of links) {
        if (!current.some((row) => same(row, link))) await this.create({ ...link, provider });
      }
    });
  }

  // Built on this.db rather than injected: the same DatabaseManager is what makes these writes join the open transaction.
  private async createLinkedAccount(account: NewLinkedAccount): Promise<number> {
    const accounts = new AccountRepository(this.db);
    const accountId = await accounts.createAccount(account.name, account.account_type);
    if (account.bank_name) {
      const banks = new BankRepository(this.db);
      const bankId = (await banks.getByName(account.bank_name))?.id ?? (await banks.create({ name: account.bank_name, url: null }));
      await accounts.updateAccount(accountId, { bank_id: bankId });
    }
    return accountId;
  }

  async deleteForProvider(provider: string): Promise<void> {
    await this.runAsync(
      `DELETE FROM bank_balance_snapshots WHERE account_id IN (SELECT account_id FROM bank_live_connections WHERE provider = ?);`,
      [provider],
    );
    await this.runAsync(`DELETE FROM investment_holdings WHERE account_id IN (SELECT account_id FROM bank_live_connections WHERE provider = ?);`, [provider]);
    await this.runAsync(`DELETE FROM bank_live_connections WHERE provider = ?;`, [provider]);
    await this.runAsync(`DELETE FROM provider_connections WHERE provider = ?;`, [provider]);
  }

  async saveProviderConnections(provider: string, infos: ProviderConnectionInfo[]): Promise<void> {
    for (const info of infos) {
      await this.runAsync(
        `INSERT INTO provider_connections (provider, external_connection_id, name, org_url, sfin_url)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (provider, external_connection_id) DO UPDATE SET
           name = excluded.name, org_url = excluded.org_url, sfin_url = excluded.sfin_url, updated_at = CURRENT_TIMESTAMP;`,
        [provider, info.external_connection_id, info.name, info.org_url, info.sfin_url],
      );
    }
  }

  private toBankLiveConnection<T extends BankLiveConnection>(row: T): T {
    return {
      ...row,
      id: Number(row.id),
      account_id: Number(row.account_id),
    };
  }
}
