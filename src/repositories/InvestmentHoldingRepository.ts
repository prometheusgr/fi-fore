import type { ReportedHolding } from "../importer";
import type { InvestmentHolding } from "../models/InvestmentHolding";
import { BaseRepository } from "./BaseRepository";

// Under half of the last share digit Accounts shows: a sale's float residue, not a position.
export const HELD_SHARES_MIN = 0.00005;

type HoldingRow = { account_id: number; symbol: string; description: string; shares: number; market_value: number; currency: string };

export class InvestmentHoldingRepository extends BaseRepository {
  /** The bank's list is the whole truth for the account, so the last set goes. */
  async replaceForAccount(accountId: number, holdings: ReportedHolding[]): Promise<void> {
    await this.db.executeTransaction(async () => {
      await this.runAsync(`DELETE FROM investment_holdings WHERE account_id = ?;`, [accountId]);
      for (const h of holdings) {
        await this.runAsync(
          `INSERT INTO investment_holdings (account_id, symbol, description, shares, market_value, currency) VALUES (?, ?, ?, ?, ?, ?);`,
          [accountId, h.symbol, h.description, h.shares, h.marketValue, h.currency],
        );
      }
    });
  }

  /** A position with no shares left is history, not something the account holds. */
  async listHeld(): Promise<InvestmentHolding[]> {
    const rows = await this.allAsync<HoldingRow>(
      `SELECT account_id, symbol, description, shares, market_value, currency FROM investment_holdings
       WHERE ABS(shares) >= ? ORDER BY account_id, market_value DESC, symbol;`,
      [HELD_SHARES_MIN],
    );
    return rows.map((row) => ({
      accountId: Number(row.account_id),
      symbol: row.symbol,
      description: row.description,
      shares: Number(row.shares),
      marketValue: Number(row.market_value),
      currency: row.currency,
    }));
  }
}
