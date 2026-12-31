import { BaseRepository } from "./BaseRepository";
import { accountNameSql } from "./accountJoinSql";
import { ConflictError } from "../errors/AppError";

export interface TransferLeg {
  id: number;
  account: string;
  account_id: number | null;
  amount: number;
  transfer_id: number | null;
}

export interface PairLegDetail {
  transaction_id: number;
  date: string;
  account: string;
  description: string;
  amount: number;
}

export interface PairCandidate {
  out: PairLegDetail;
  into: PairLegDetail;
}

// Unary + keeps SQLite on the date range, off the mostly-NULL transfer_id index (#1710).
const MONTH_OUT_LEG_FILTER =
  "o.date >= date(? || '-01', '-' || ? || ' days') AND o.date < date(? || '-01', '+1 month', '+' || ? || ' days') AND +o.transfer_id IS NULL";

const candidateSql = (outLegFilter: string) => `
  SELECT
    o.id AS out_id, o.date AS out_date, oa.name AS out_account,
    o.description AS out_description, o.amount AS out_amount,
    i.id AS in_id, i.date AS in_date, ia.name AS in_account,
    i.description AS in_description, i.amount AS in_amount
  FROM transactions o
  JOIN accounts oa ON oa.id = o.account_id
  JOIN transactions i
    ON i.amount = -o.amount
   AND i.account_id <> o.account_id
   AND ABS(julianday(i.date) - julianday(o.date)) <= ?
  JOIN accounts ia ON ia.id = i.account_id
  WHERE o.amount < 0
    AND ${outLegFilter}
    AND i.transfer_id IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM transfer_pair_dismissals d
      WHERE d.low_transaction_id = MIN(o.id, i.id) AND d.high_transaction_id = MAX(o.id, i.id)
    )
  ORDER BY o.date, o.id, i.id;
`;

interface CandidateRow {
  out_id: number;
  out_date: string;
  out_account: string;
  out_description: string;
  out_amount: number;
  in_id: number;
  in_date: string;
  in_account: string;
  in_description: string;
  in_amount: number;
}

export class TransferRepository extends BaseRepository {
  async getLeg(transactionId: number): Promise<TransferLeg | null> {
    return this.getAsync<TransferLeg>(
      `SELECT t.id, ${accountNameSql(await this.storesAccountNames())} AS account, t.account_id, t.amount, t.transfer_id
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id WHERE t.id = ?;`,
      [transactionId],
    );
  }

  async accountExists(id: number): Promise<boolean> {
    return (await this.getAsync("SELECT 1 AS found FROM accounts WHERE id = ?;", [id])) !== null;
  }

  async getLegIds(transferId: number): Promise<number[]> {
    const rows = await this.allAsync<{ id: number }>(
      "SELECT id FROM transactions WHERE transfer_id = ? ORDER BY id;",
      [transferId],
    );
    return rows.map((r) => Number(r.id));
  }

  /** Every unpaired, undismissed equal-and-opposite pair of transactions in two known accounts within the window. */
  // With a month: every pair whose outflow is within two windows of it, enough to judge ambiguity of the month's pairs.
  async findPairCandidates(windowDays: number, month?: string): Promise<PairCandidate[]> {
    const rows = month
      ? await this.allAsync<CandidateRow>(
          candidateSql(MONTH_OUT_LEG_FILTER),
          [windowDays, month, 2 * windowDays, month, 2 * windowDays],
        )
      : await this.allAsync<CandidateRow>(candidateSql("o.transfer_id IS NULL"), [windowDays]);
    return rows.map((r) => ({
      out: {
        transaction_id: Number(r.out_id),
        date: r.out_date,
        account: r.out_account,
        description: r.out_description,
        amount: Number(r.out_amount),
      },
      into: {
        transaction_id: Number(r.in_id),
        date: r.in_date,
        account: r.in_account,
        description: r.in_description,
        amount: Number(r.in_amount),
      },
    }));
  }

  async recordDismissal(firstId: number, secondId: number): Promise<void> {
    await this.runAsync(
      "INSERT OR IGNORE INTO transfer_pair_dismissals (low_transaction_id, high_transaction_id) VALUES (?, ?);",
      [Math.min(firstId, secondId), Math.max(firstId, secondId)],
    );
  }

  /** Creates the transfer and stamps each leg in one database transaction; a leg already linked rolls it all back. */
  async createTransfer(
    fromAccountId: number,
    toAccountId: number,
    legIds: number[],
    autoPaired = false,
  ): Promise<number> {
    return this.db.executeTransaction(async () => {
      const rows = await this.allAsync<{ id: number }>(
        "INSERT INTO transfers (from_account_id, to_account_id, auto_paired) VALUES (?, ?, ?) RETURNING id;",
        [fromAccountId, toAccountId, autoPaired ? 1 : 0],
      );
      const transferId = Number(rows[0].id);
      for (const legId of legIds) {
        const stamped = await this.runAsync(
          "UPDATE transactions SET transfer_id = ? WHERE id = ? AND transfer_id IS NULL;",
          [transferId, legId],
        );
        if (stamped !== 1) {
          throw new ConflictError("Transaction is already part of a transfer");
        }
      }
      return transferId;
    });
  }

  /** Deleting the row clears transfer_id on every leg (ON DELETE SET NULL). */
  async deleteTransfer(transferId: number): Promise<void> {
    await this.runAsync("DELETE FROM transfers WHERE id = ?;", [transferId]);
  }
}
