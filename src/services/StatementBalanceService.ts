import {
  StatementBalance,
  StatementBalanceWithAccount,
  StatementBalanceInput,
} from "../models/StatementBalance";
import { StatementBalanceRepository } from "../repositories/StatementBalanceRepository";
import { AccountRepository } from "../repositories/AccountRepository";
import type { LoanRepository } from "../repositories/LoanRepository";
import { AccountType } from "../models/Account";
import type { BankBalanceService } from "./BankBalanceService";

export class StatementBalanceService {
  private repository: StatementBalanceRepository;
  private accountRepository: AccountRepository;

  private bankBalance?: Pick<BankBalanceService, "anchorWithoutStatement">;
  private loanRepository?: LoanRepository;

  constructor(
    repository: StatementBalanceRepository,
    accountRepository: AccountRepository,
    bankBalance?: Pick<BankBalanceService, "anchorWithoutStatement">,
    loanRepository?: LoanRepository,
  ) {
    this.repository = repository;
    this.accountRepository = accountRepository;
    this.bankBalance = bankBalance;
    this.loanRepository = loanRepository;
  }

  private async negateForLoan(data: StatementBalanceInput, accountType: string): Promise<StatementBalanceInput> {
    if (data.balance <= 0 || !this.loanRepository || accountType !== AccountType.CREDIT) return data;
    const isLoan = await this.loanRepository.isLoan(data.account_id);
    if (!isLoan) return data;
    return { ...data, balance: -data.balance };
  }

  /** Get all statement balances */
  async getAllStatementBalances(): Promise<StatementBalanceWithAccount[]> {
    return this.repository.getAllStatementBalances();
  }

  /** Get statement balances for a specific account */
  async getStatementBalancesByAccount(
    accountId: number
  ): Promise<StatementBalance[]> {
    return this.repository.getStatementBalancesByAccount(accountId);
  }

  /** Get a single statement balance by ID */
  async getStatementBalanceById(id: number): Promise<StatementBalance | null> {
    return this.repository.getStatementBalanceById(id);
  }

  /** Get the most recent statement balance for an account */
  async getLatestStatementBalance(
    accountId: number
  ): Promise<StatementBalance | null> {
    return this.repository.getLatestStatementBalance(accountId);
  }

  /** Create a new statement balance */
  async createStatementBalance(data: StatementBalanceInput): Promise<{
    success: boolean;
    message: string;
    statementBalanceId?: number;
  }> {
    // Validate account exists
    const account = await this.accountRepository.getAccountById(
      data.account_id
    );
    if (!account) {
      return {
        success: false,
        message: "Account not found",
      };
    }

    // Validate date format (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(data.statement_date)) {
      return {
        success: false,
        message: "Invalid date format. Use YYYY-MM-DD",
      };
    }

    // Validate balance is a number
    if (typeof data.balance !== "number" || isNaN(data.balance)) {
      return {
        success: false,
        message: "Balance must be a valid number",
      };
    }

    data = await this.negateForLoan(data, account.account_type);

    // Check if statement balance already exists for this account and date
    const exists = await this.repository.existsForAccountAndDate(
      data.account_id,
      data.statement_date
    );
    if (exists) {
      return {
        success: false,
        message: "A statement balance already exists for this account and date",
      };
    }

    try {
      const statementBalanceId = await this.repository.createStatementBalance(
        data
      );
      return {
        success: true,
        message: "Statement balance created successfully",
        statementBalanceId,
      };
    } catch (error) {
      console.error("Error creating statement balance:", error);

      const failure = error as { errorType?: string; message?: string };
      // Check if it's a constraint error (duplicate)
      if (
        failure.errorType === "Constraint" ||
        failure.message?.includes("unique constraint")
      ) {
        return {
          success: false,
          message:
            "A statement balance already exists for this account and date. Please delete it first or choose a different date.",
        };
      }

      return {
        success: false,
        message: "Failed to create statement balance",
      };
    }
  }

  /** Update an existing statement balance */
  async updateStatementBalance(
    id: number,
    data: Partial<StatementBalanceInput>
  ): Promise<{
    success: boolean;
    message: string;
  }> {
    // Validate statement balance exists
    const existingBalance = await this.repository.getStatementBalanceById(id);
    if (!existingBalance) {
      return {
        success: false,
        message: "Statement balance not found",
      };
    }

    // Validate date format if provided
    if (data.statement_date) {
      const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
      if (!dateRegex.test(data.statement_date)) {
        return {
          success: false,
          message: "Invalid date format. Use YYYY-MM-DD",
        };
      }

      // Check if changing the date would create a duplicate
      if (data.statement_date !== existingBalance.statement_date) {
        const exists = await this.repository.existsForAccountAndDate(
          existingBalance.account_id,
          data.statement_date
        );
        if (exists) {
          return {
            success: false,
            message:
              "A statement balance already exists for this account and date",
          };
        }
      }
    }

    // Validate balance if provided
    if (data.balance !== undefined) {
      if (typeof data.balance !== "number" || isNaN(data.balance)) {
        return {
          success: false,
          message: "Balance must be a valid number",
        };
      }
    }

    try {
      await this.repository.updateStatementBalance(id, data);
      return {
        success: true,
        message: "Statement balance updated successfully",
      };
    } catch (error) {
      console.error("Error updating statement balance:", error);

      const failure = error as { errorType?: string; message?: string };
      // Check if it's a constraint error (duplicate)
      if (
        failure.errorType === "Constraint" ||
        failure.message?.includes("unique constraint")
      ) {
        return {
          success: false,
          message:
            "A statement balance already exists for this account and date. Please choose a different date.",
        };
      }

      return {
        success: false,
        message: "Failed to update statement balance",
      };
    }
  }

  /**
   * Create or update a statement balance for a given account and date.
   * If one already exists for the account+date, updates the balance.
   * Otherwise creates a new entry.
   */
  async createOrUpdateStatementBalance(data: StatementBalanceInput): Promise<{
    success: boolean;
    message: string;
    statementBalanceId?: number;
  }> {
    // Validate account exists
    const account = await this.accountRepository.getAccountById(
      data.account_id
    );
    if (!account) {
      return {
        success: false,
        message: "Account not found",
      };
    }

    // Validate date format (YYYY-MM-DD)
    const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
    if (!dateRegex.test(data.statement_date)) {
      return {
        success: false,
        message: "Invalid date format. Use YYYY-MM-DD",
      };
    }

    // Validate balance is a number
    if (typeof data.balance !== "number" || isNaN(data.balance)) {
      return {
        success: false,
        message: "Balance must be a valid number",
      };
    }

    data = await this.negateForLoan(data, account.account_type);

    // Check if one already exists for this account+date
    const existing = await this.repository.getByAccountAndDate(
      data.account_id,
      data.statement_date
    );

    if (existing) {
      try {
        await this.repository.updateStatementBalance(existing.id, {
          balance: data.balance,
          notes: data.notes,
        });
        return {
          success: true,
          message: "Statement balance updated successfully",
          statementBalanceId: existing.id,
        };
      } catch (error) {
        console.error("Error updating statement balance:", error);
        return {
          success: false,
          message: "Failed to update statement balance",
        };
      }
    }

    try {
      const statementBalanceId = await this.repository.createStatementBalance(
        data
      );
      return {
        success: true,
        message: "Statement balance created successfully",
        statementBalanceId,
      };
    } catch (error) {
      console.error("Error creating statement balance:", error);
      return {
        success: false,
        message: "Failed to create statement balance",
      };
    }
  }

  /** Delete a statement balance */
  async deleteStatementBalance(id: number): Promise<{
    success: boolean;
    message: string;
  }> {
    // Validate statement balance exists
    const existingBalance = await this.repository.getStatementBalanceById(id);
    if (!existingBalance) {
      return {
        success: false,
        message: "Statement balance not found",
      };
    }

    try {
      await this.repository.deleteStatementBalance(id);
      await this.bankBalance?.anchorWithoutStatement(existingBalance.account_id);
      return {
        success: true,
        message: "Statement balance deleted successfully",
      };
    } catch (error) {
      console.error("Error deleting statement balance:", error);
      return {
        success: false,
        message: "Failed to delete statement balance",
      };
    }
  }
}
