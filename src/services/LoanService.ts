import { AccountType, AccountWithStats, accountTypeOf, isClosed } from "../models/Account";
import { planItemLabel, type ForecastItem } from "../models/Forecast";
import { MAX_LOAN_ANNUAL_RATE, type LoanProjectionInput, type LoanTerms } from "../models/Loan";
import { ValidationError } from "../errors/AppError";
import { isValidMonth } from "../utils/validation";
import type { LoanRepository } from "../repositories/LoanRepository";
import type { ForecastService } from "./ForecastService";
import { occurrencesPerYear } from "../utils/forecastApplicability";
import { accountBalance } from "../utils/accountSummary";

const MONTHS_PER_YEAR = 12;

export type LoanTermsInput = Omit<LoanTerms, "account_id" | "originated_month" | "term_years"> & Partial<Pick<LoanTerms, "originated_month" | "term_years">>;

export interface LoanPaymentChoice {
  id: number;
  label: string;
  amount: number;
  frequency: ForecastItem["frequency"];
}

// The plan items that can pay a loan: recurring base-plan outflows from cash, which Years always counts.
function paysFromCash(item: ForecastItem): boolean {
  const recurringOutflow = item.frequency !== "once" && item.amount < 0 && !item.scenario_id;
  return recurringOutflow && accountTypeOf(item.account_type) === AccountType.CASH;
}

// Years spreads the payment evenly over the year, the same annual figure its cash line spends.
function monthlyPaymentOf(item: ForecastItem): number {
  return (Math.abs(item.amount) * occurrencesPerYear(item)) / MONTHS_PER_YEAR;
}

export class LoanService {
  constructor(
    private repository: LoanRepository,
    private forecastService: ForecastService,
  ) {}

  async getTermsByAccount(): Promise<Map<number, LoanTerms>> {
    const rows = await this.repository.getAll();
    return new Map(rows.map((row) => [row.account_id, row]));
  }

  async withTerms(accounts: AccountWithStats[]): Promise<AccountWithStats[]> {
    const terms = await this.getTermsByAccount();
    return accounts.map((account) => {
      const loan = account.account_type === AccountType.CREDIT ? terms.get(account.id) : undefined;
      return loan ? { ...account, loan } : account;
    });
  }

  async validateTerms(terms: LoanTermsInput): Promise<void> {
    const rate = terms.annual_rate;
    if (rate !== null && !(Number.isFinite(rate) && rate >= 0 && rate < MAX_LOAN_ANNUAL_RATE)) {
      throw new ValidationError(`Interest rate must be from 0 to under ${MAX_LOAN_ANNUAL_RATE}% a year`);
    }
    if (terms.maturity_month !== null && terms.maturity_month !== undefined && !isValidMonth(terms.maturity_month)) {
      throw new ValidationError("Maturity date must be a month as YYYY-MM");
    }
    if (terms.escrow_monthly !== null && terms.escrow_monthly !== undefined && !(Number.isFinite(terms.escrow_monthly) && terms.escrow_monthly >= 0)) {
      throw new ValidationError("Escrow must be zero or a positive amount");
    }
    if (terms.payment_forecast_id === null) return;
    const choices = await this.getPaymentChoices();
    if (!choices.some((choice) => choice.id === terms.payment_forecast_id)) {
      throw new ValidationError("The planned payment must be a recurring plan item paid from cash");
    }
  }

  async getPaymentChoices(): Promise<LoanPaymentChoice[]> {
    const items = await this.forecastService.getAllForecastItems();
    return items
      .filter(paysFromCash)
      .map((item) => ({ id: item.id, label: planItemLabel(item), amount: item.amount, frequency: item.frequency }));
  }

  // Null marks the account a card again.
  async saveFor(accountId: number, terms: LoanTermsInput | null): Promise<void> {
    if (!terms) return this.repository.delete(accountId);
    await this.validateTerms(terms);
    await this.repository.upsert({ account_id: accountId, ...terms });
  }

  // Open credit accounts marked as loans; a payment counts only when Years' baseline holds its plan item.
  async getProjectionInputs(accounts: AccountWithStats[], baselineItems: ForecastItem[]): Promise<LoanProjectionInput[]> {
    const terms = await this.getTermsByAccount();
    const byId = new Map(baselineItems.map((item) => [item.id, item]));
    return accounts
      .filter((account) => account.account_type === AccountType.CREDIT && !isClosed(account) && terms.has(account.id))
      .map((account) => {
        const loan = terms.get(account.id)!;
        const item = loan.payment_forecast_id === null ? undefined : byId.get(loan.payment_forecast_id);
        return {
          accountId: account.id,
          name: account.name,
          balance: accountBalance(account),
          annualRate: loan.annual_rate,
          payment: item && paysFromCash(item) ? { label: planItemLabel(item), monthly: monthlyPaymentOf(item) } : null,
          paymentForecastId: item && paysFromCash(item) ? item.id : null,
          escrowMonthly: loan.escrow_monthly,
        };
      });
  }
}
