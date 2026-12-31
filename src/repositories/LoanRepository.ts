import type { LoanTerms } from "../models/Loan";
import { BaseRepository } from "./BaseRepository";

export class LoanRepository extends BaseRepository {
  async getAll(): Promise<LoanTerms[]> {
    return this.allAsync<LoanTerms>(`SELECT account_id, annual_rate, payment_forecast_id, originated_month, term_years, maturity_month, escrow_monthly FROM loans ORDER BY account_id;`);
  }

  async upsert(terms: Omit<LoanTerms, "originated_month" | "term_years"> & Partial<Pick<LoanTerms, "originated_month" | "term_years">>): Promise<void> {
    await this.runAsync(
      `INSERT INTO loans (account_id, annual_rate, payment_forecast_id, originated_month, term_years, maturity_month, escrow_monthly) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(account_id) DO UPDATE SET annual_rate = excluded.annual_rate,
         payment_forecast_id = excluded.payment_forecast_id,
         originated_month = COALESCE(excluded.originated_month, originated_month),
         term_years = COALESCE(excluded.term_years, term_years),
         maturity_month = COALESCE(excluded.maturity_month, maturity_month),
         escrow_monthly = excluded.escrow_monthly, updated_at = CURRENT_TIMESTAMP;`,
      [terms.account_id, terms.annual_rate, terms.payment_forecast_id, terms.originated_month ?? null, terms.term_years ?? null, terms.maturity_month ?? null, terms.escrow_monthly ?? null],
    );
  }

  async isLoan(accountId: number): Promise<boolean> {
    const row = await this.getAsync<{ n: number }>(`SELECT 1 AS n FROM loans WHERE account_id = ?;`, [accountId]);
    return row !== null;
  }

  async delete(accountId: number): Promise<void> {
    await this.runAsync(`DELETE FROM loans WHERE account_id = ?;`, [accountId]);
  }
}
