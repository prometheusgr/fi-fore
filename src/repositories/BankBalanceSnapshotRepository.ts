import { LatestBankBalance } from "../models/BankBalance";
import { BaseRepository } from "./BaseRepository";

export interface OpeningAnchor {
  id: number;
  balance_date: string;
  created_at: string;
  opening_balance: number;
  history_baseline: number | null;
  history_window_baseline: number | null;
  opening_pending: number;
  latest_pending_total: number;
}

export class BankBalanceSnapshotRepository extends BaseRepository {
  /** Names the database file, so anchor work over one household locks together whichever container or connection runs it. */
  lockScope(): string {
    return `bank-anchor:${this.db.getDatabasePath()}`;
  }

  async hasOpening(accountId: number): Promise<boolean> {
    const row = await this.getAsync<{ id: number }>(`SELECT id FROM bank_balance_snapshots WHERE account_id = ? AND opening_balance IS NOT NULL LIMIT 1;`, [accountId]);
    return row !== null;
  }

  /** The snapshot the account's opening was backed out of: its earliest with one. */
  async getOpeningAnchor(accountId: number): Promise<OpeningAnchor | null> {
    const row = await this.getAsync<OpeningAnchor>(
      `SELECT id, balance_date, created_at, opening_balance, history_baseline, history_window_baseline, opening_pending,
              (SELECT l.pending_total FROM bank_balance_snapshots l WHERE l.account_id = s.account_id ORDER BY l.balance_date DESC LIMIT 1) AS latest_pending_total
       FROM bank_balance_snapshots s
       WHERE account_id = ? AND opening_balance IS NOT NULL ORDER BY balance_date LIMIT 1;`,
      [accountId],
    );
    return (
      row && {
        id: Number(row.id),
        balance_date: row.balance_date,
        created_at: row.created_at,
        opening_balance: Number(row.opening_balance),
        history_baseline: row.history_baseline === null ? null : Number(row.history_baseline),
        history_window_baseline: row.history_window_baseline === null ? null : Number(row.history_window_baseline),
        opening_pending: Number(row.opening_pending ?? 0),
        latest_pending_total: Number(row.latest_pending_total ?? 0),
      }
    );
  }

  async getOpeningAccountIds(): Promise<number[]> {
    const rows = await this.allAsync<{ account_id: number }>(`SELECT DISTINCT account_id FROM bank_balance_snapshots WHERE opening_balance IS NOT NULL;`);
    return rows.map((row) => Number(row.account_id));
  }

  async setOpening(snapshotId: number, openingBalance: number, openingPending: number): Promise<void> {
    await this.runAsync(`UPDATE bank_balance_snapshots SET opening_balance = ?, opening_pending = ? WHERE id = ?;`, [openingBalance, openingPending, snapshotId]);
  }

  /** Written before history lands and kept until the opening has absorbed it. */
  async markHistoryBaseline(snapshotId: number, ledger: number, windowLedger: number): Promise<void> {
    await this.runAsync(
      `UPDATE bank_balance_snapshots SET history_baseline = ?, history_window_baseline = ? WHERE id = ? AND history_baseline IS NULL;`,
      [ledger, windowLedger, snapshotId],
    );
  }

  async settleOpening(snapshotId: number, openingBalance: number): Promise<void> {
    await this.runAsync(`UPDATE bank_balance_snapshots SET opening_balance = ?, history_baseline = NULL, history_window_baseline = NULL WHERE id = ?;`, [
      openingBalance,
      snapshotId,
    ]);
  }

  /** One row per account per bank date; a re-sync updates it and keeps the first opening balance written, with the pending it backed out. */
  async upsert(accountId: number, balanceDate: string, balance: number, recordedOn: string, openingBalance: number | null, pendingTotal = 0, pendingCount = 0): Promise<void> {
    await this.runAsync(
      `INSERT INTO bank_balance_snapshots (account_id, balance_date, balance, recorded_on, opening_balance, opening_pending, pending_total, pending_count)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (account_id, balance_date) DO UPDATE SET
         balance = excluded.balance,
         recorded_on = excluded.recorded_on,
         pending_total = excluded.pending_total,
         pending_count = excluded.pending_count,
         opening_pending = CASE WHEN bank_balance_snapshots.opening_balance IS NULL THEN excluded.opening_pending ELSE bank_balance_snapshots.opening_pending END,
         opening_balance = COALESCE(bank_balance_snapshots.opening_balance, excluded.opening_balance),
         updated_at = CURRENT_TIMESTAMP;`,
      [accountId, balanceDate, balance, recordedOn, openingBalance, openingBalance === null ? null : pendingTotal, pendingTotal, pendingCount],
    );
  }

  /** Open accounts only: a closed account's last balance checks nothing (#1888). */
  async getLatestPerAccount(): Promise<LatestBankBalance[]> {
    return this.latestPerAccount("a.closed_on IS NULL", "", []);
  }

  /** Each account's last balance the bank dated within the range, the month in review's month end (#2631); an account closed on its last day or later still counts. */
  async getLatestPerAccountWithin(firstDate: string, lastDate: string): Promise<LatestBankBalance[]> {
    return this.latestPerAccount("(a.closed_on IS NULL OR a.closed_on >= ?) AND s.balance_date >= ?", "AND l.balance_date <= ?", [lastDate, firstDate, lastDate]);
  }

  private async latestPerAccount(accountWhere: string, latestWhere: string, params: string[]): Promise<LatestBankBalance[]> {
    const rows = await this.allAsync<Omit<LatestBankBalance, "is_first" | "linked"> & { is_first: number; linked: number }>(
      `SELECT s.id AS snapshot_id, s.account_id, a.name AS account_name, a.account_type, s.balance_date, s.balance, s.pending_total, s.pending_count, s.recorded_on, s.updated_at AS recorded_at,
              (SELECT o.opening_balance FROM bank_balance_snapshots o
                WHERE o.account_id = s.account_id AND o.opening_balance IS NOT NULL
                ORDER BY o.balance_date LIMIT 1) AS opening_balance,
              NOT EXISTS (SELECT 1 FROM bank_balance_snapshots f
                           WHERE f.account_id = s.account_id AND f.balance_date < s.balance_date) AS is_first,
              EXISTS (SELECT 1 FROM bank_live_connections c WHERE c.account_id = s.account_id) AS linked
       FROM bank_balance_snapshots s
       JOIN accounts a ON a.id = s.account_id
       WHERE ${accountWhere}
         AND s.balance_date = (SELECT MAX(l.balance_date) FROM bank_balance_snapshots l WHERE l.account_id = s.account_id ${latestWhere});`,
      params,
    );
    return rows.map((row) => ({
      snapshot_id: Number(row.snapshot_id),
      account_id: Number(row.account_id),
      balance_date: row.balance_date,
      balance: Number(row.balance),
      account_name: row.account_name,
      account_type: row.account_type,
      pending_total: Number(row.pending_total),
      pending_count: Number(row.pending_count),
      recorded_on: row.recorded_on,
      recorded_at: String(row.recorded_at),
      opening_balance: row.opening_balance === null ? null : Number(row.opening_balance),
      is_first: Boolean(row.is_first),
      linked: Boolean(row.linked),
    }));
  }
}
