import { BaseRepository } from "./BaseRepository";

export interface ImportedTransaction {
  id: number;
  date: string;
}

export interface ProviderSyncLink {
  last_synced_at: string | null;
  last_attempted_at: string | null;
  /** The login the link syncs through; one per account when the provider gave none. */
  bank_key: string;
  bank_name: string;
  account_name: string;
}

export class CheckInRepository extends BaseRepository {
  /** Timestamps of user reconciliation actions; auto matches are not user actions. */
  async getActionTimestamps(): Promise<string[]> {
    const rows = await this.allAsync<{ at: string }>(
      `
      SELECT created_at AS at FROM reconciliation_matches
        WHERE match_type IN ('manual', 'suggested') AND created_at IS NOT NULL
      UNION ALL
      SELECT reviewed_date AS at FROM transactions WHERE reviewed_date IS NOT NULL
      UNION ALL
      SELECT reviewed_date AS at FROM forecast_reviews WHERE reviewed_date IS NOT NULL
      `,
    );
    return rows.map((r) => r.at);
  }

  /** Open accounts' links, each with the login and name the sync box groups it under (#2341). */
  async getProviderSyncLinks(provider: string): Promise<ProviderSyncLink[]> {
    return this.allAsync<ProviderSyncLink>(
      `SELECT c.last_synced_at, c.last_attempted_at,
              COALESCE(c.external_connection_id, 'account:' || c.account_id) AS bank_key,
              COALESCE(p.name, b.name, a.name) AS bank_name,
              a.name AS account_name
       FROM bank_live_connections c
       JOIN accounts a ON a.id = c.account_id
       LEFT JOIN banks b ON b.id = a.bank_id
       LEFT JOIN provider_connections p ON p.provider = c.provider AND p.external_connection_id = c.external_connection_id
       WHERE c.provider = ? AND a.closed_on IS NULL
       ORDER BY a.name`,
      [provider],
    );
  }

  // History rows are never reviewed, so they neither open nor widen a check-in (#1113).
  async getLatestImportAt(): Promise<string | null> {
    const row = await this.getAsync<{ at: string | null }>(
      "SELECT MAX(created_at) AS at FROM transactions WHERE is_history = 0",
    );
    return row?.at ?? null;
  }

  /** `since` is a zoneless UTC "YYYY-MM-DD HH:MM:SS", like CURRENT_TIMESTAMP. */
  async getTransactionsCreatedAfter(
    since: string,
  ): Promise<ImportedTransaction[]> {
    return this.allAsync<ImportedTransaction>(
      `SELECT id, date FROM transactions WHERE datetime(created_at) > datetime(?) AND is_history = 0`,
      [since],
    );
  }
}
