import { BaseRepository } from "./BaseRepository";
import { accountNameSql } from "./accountJoinSql";
import { accountTypeOf } from "../models/Account";
import type { RecurringHistoryRow } from "../models/RecurringProposal";
import { NOT_A_TRANSFER_LEG } from "../utils/CategoryClassificationUtils";

interface HistoryRow {
  id: number;
  date: string;
  description: string | null;
  amount: number;
  category: string | null;
  account_id: number;
  account_name: string | null;
  account_type: string | null;
  matched: number;
}

export class RecurringProposalRepository extends BaseRepository {
  /** Rows with an account since the date, transfer legs left out, each saying whether a plan item matched it. */
  async history(sinceDate: string): Promise<RecurringHistoryRow[]> {
    const rows = await this.allAsync<HistoryRow>(
      `SELECT t.id, t.date, t.description, t.amount, t.category, t.account_id,
              ${accountNameSql(await this.storesAccountNames())} AS account_name, a.account_type,
              EXISTS (SELECT 1 FROM reconciliation_matches m WHERE m.transaction_id = t.id) AS matched
       FROM transactions t
       JOIN accounts a ON a.id = t.account_id
       WHERE ${NOT_A_TRANSFER_LEG} AND t.date >= ?
       ORDER BY t.date, t.id;`,
      [sinceDate],
    );
    return rows.map((row) => ({
      id: Number(row.id),
      date: row.date,
      description: row.description ?? "",
      amount: Number(row.amount),
      category: row.category || "Uncategorized",
      accountId: Number(row.account_id),
      accountName: row.account_name ?? "",
      accountType: accountTypeOf(row.account_type),
      matched: Number(row.matched) === 1,
    }));
  }

  async dismissedKeys(): Promise<Set<string>> {
    const rows = await this.allAsync<{ proposal_key: string }>("SELECT proposal_key FROM recurring_proposal_dismissals;");
    return new Set(rows.map((row) => row.proposal_key));
  }

  async dismiss(key: string): Promise<void> {
    await this.runAsync("INSERT OR IGNORE INTO recurring_proposal_dismissals (proposal_key) VALUES (?);", [key]);
  }

  async restore(key: string): Promise<void> {
    await this.runAsync("DELETE FROM recurring_proposal_dismissals WHERE proposal_key = ?;", [key]);
  }
}
