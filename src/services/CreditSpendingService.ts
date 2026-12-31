import { TransactionRepository } from "../repositories/TransactionRepository";
import { AccountRepository } from "../repositories/AccountRepository";
import { ForecastRepository } from "../repositories/ForecastRepository";
import { CategoryService } from "./CategoryService";
import { AccountService } from "./AccountService";
import { AccountType } from "../models/Account";
import { Transaction } from "../models/Transaction";
import { CategoryWithPath } from "../models/Category";
import { itemOccursInMonth } from "../utils/forecastApplicability";
import { addMonths, generateMonths, getCurrentMonth, getMonthStartDate } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import type { LoanRepository } from "../repositories/LoanRepository";
import { CARD_CHART_PAST_MONTHS, type CardCategorySpend, type CardMonthActivity } from "../models/AccountPage";

export interface CreditSpendingSummary {
  month: string;
  total: number;
  byCard: {
    accountId: number;
    accountName: string;
    amount: number;
  }[];
}

export interface CategoryBreakdown {
  categoryId: number;
  categoryName: string;
  parentId: number | null;
  amount: number;
  percentage: number;
  children: CategoryBreakdown[];
}

export interface CashPaymentForecast {
  month: string;
  estimatedPayment: number;
  projectedCashBalance: number;
  status: "OK" | "Warning" | "Insufficient";
  isActual: boolean; // true for current month, false for future
}

export class CreditSpendingService {
  private transactionRepo: TransactionRepository;
  private accountRepo: AccountRepository;
  private forecastRepo: ForecastRepository;
  private categoryService: CategoryService;
  private accountService: AccountService;

  private loanRepo?: Pick<LoanRepository, "getAll">;

  constructor(
    transactionRepo: TransactionRepository,
    accountRepo: AccountRepository,
    forecastRepo: ForecastRepository,
    categoryService: CategoryService,
    accountService: AccountService,
    loanRepo?: Pick<LoanRepository, "getAll">,
  ) {
    this.loanRepo = loanRepo;
    this.transactionRepo = transactionRepo;
    this.accountRepo = accountRepo;
    this.forecastRepo = forecastRepo;
    this.categoryService = categoryService;
    this.accountService = accountService;
  }

  /** Helper to determine if a transaction is a credit card payment */
  private isCreditPayment(transaction: Transaction): boolean {
    return transaction.account_type === AccountType.CREDIT && transaction.amount > 0;
  }

  /** Card spend per account: grouped by the row's account key, a row with none keeps its stored name (#1786) */
  private async spendByCard(
    transactions: Transaction[],
  ): Promise<{ total: number; byCard: CreditSpendingSummary["byCard"] }> {
    const byCard = new Map<string, { accountId: number; accountName: string; amount: number }>();
    let total = 0;
    for (const txn of transactions) {
      if (txn.amount >= 0) continue;
      const amount = Math.abs(txn.amount);
      total += amount;
      const accountId = txn.account_id ?? 0;
      const key = accountId ? `id:${accountId}` : `name:${txn.account}`;
      const line = byCard.get(key);
      if (line) {
        line.amount += amount;
        continue;
      }
      const accountName = accountId ? ((await this.accountRepo.getAccountById(accountId))?.name ?? txn.account) : txn.account;
      byCard.set(key, { accountId, accountName, amount });
    }
    return { total, byCard: [...byCard.values()] };
  }

  /** Get credit spending summary for current and past months */
  async getSpendingSummary(monthsBack = 3): Promise<CreditSpendingSummary[]> {
    const currentMonth = getCurrentMonth();
    // Calculate the start month by going back monthsBack months
    const [year, month] = currentMonth.split("-").map(Number);
    const startDate = new Date(year, month - 1 - monthsBack, 1);
    const startMonth = `${startDate.getFullYear()}-${String(
      startDate.getMonth() + 1
    ).padStart(2, "0")}`;
    const months = generateMonths(startMonth, monthsBack);
    const summaries: CreditSpendingSummary[] = [];

    for (const month of months) {
      const [year, monthNum] = month.split("-").map(Number);
      const dateFrom = `${month}-01`;
      
      // Calculate next month for date range
      let nextYear = year;
      let nextMonth = monthNum + 1;
      if (nextMonth > 12) {
        nextYear++;
        nextMonth = 1;
      }
      const dateTo = `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;

      // Get all credit card transactions for this month
      const transactions = await this.transactionRepo.getAllTransactions({
        filters: {
          dateFrom,
          dateTo,
          accountType: AccountType.CREDIT,
        },
      });

      const { total, byCard } = await this.spendByCard(transactions);

      summaries.push({ month, total, byCard });
    }

    return summaries;
  }

  /** Get hierarchical category breakdown for credit spending */
  async getCategoryBreakdown(
    month?: string,
    accountId?: number
  ): Promise<CategoryBreakdown[]> {
    const targetMonth = month || getCurrentMonth();
    const [year, monthNum] = targetMonth.split("-").map(Number);
    
    const dateFrom = `${targetMonth}-01`;
    
    // Calculate next month for date range
    let nextYear = year;
    let nextMonth = monthNum + 1;
    if (nextMonth > 12) {
      nextYear++;
      nextMonth = 1;
    }
    const dateTo = `${nextYear}-${String(nextMonth).padStart(2, "0")}-01`;

    // Build filters
    const filters: {
      dateFrom: string;
      dateTo: string;
      accountType: AccountType;
      accountId?: number;
    } = {
      dateFrom,
      dateTo,
      accountType: AccountType.CREDIT,
    };

    // If specific card is selected, filter by account
    if (accountId) filters.accountId = accountId;

    // Get credit card spending transactions (negative amounts)
    const transactions = await this.transactionRepo.getAllTransactions({
      filters,
    });

    // Calculate total spending
    const totalSpending = transactions
      .filter((t) => t.amount < 0)
      .reduce((sum, t) => sum + Math.abs(t.amount), 0);

    // Group by category
    const categoryMap = new Map<string, number>();
    for (const txn of transactions) {
      if (txn.amount < 0) {
        const absAmount = Math.abs(txn.amount);
        const category = txn.category || "Uncategorized";
        categoryMap.set(category, (categoryMap.get(category) || 0) + absAmount);
      }
    }

    // Get category tree for hierarchical display
    const categoryTree = await this.categoryService.getCategoryTree();

    // Build hierarchical breakdown
    const breakdown: CategoryBreakdown[] = [];
    const categoryByName = new Map<string, CategoryBreakdown>();

    // First pass: create all category entries
    for (const [categoryName, amount] of categoryMap.entries()) {
      const categoryNode = this.findCategoryInTree(categoryTree, categoryName);

      const entry: CategoryBreakdown = {
        categoryId: categoryNode?.id || 0,
        categoryName,
        parentId: categoryNode?.parent_id || null,
        amount,
        percentage: totalSpending > 0 ? (amount / totalSpending) * 100 : 0,
        children: [],
      };

      categoryByName.set(categoryName, entry);
    }

    // Second pass: build hierarchy
    for (const entry of categoryByName.values()) {
      if (entry.parentId === null) {
        breakdown.push(entry);
      } else {
        // Find parent
        const parent = Array.from(categoryByName.values()).find(
          (c) => c.categoryId === entry.parentId
        );
        if (parent) {
          parent.children.push(entry);
        } else {
          breakdown.push(entry);
        }
      }
    }

    // Sort by amount (descending)
    breakdown.sort((a, b) => b.amount - a.amount);
    for (const cat of breakdown) {
      cat.children.sort((a, b) => b.amount - a.amount);
    }

    return breakdown;
  }

  /** Get cash payment forecast for upcoming months */
  async getCashPaymentForecast(
    monthsAhead = 3
  ): Promise<CashPaymentForecast[]> {
    const currentMonth = getCurrentMonth();
    const months = generateMonths(currentMonth, monthsAhead + 1); // +1 to include current month
    const forecasts: CashPaymentForecast[] = [];

    for (let i = 0; i < months.length; i++) {
      const month = months[i];
      const isCurrentMonth = month === currentMonth;

      let estimatedPayment = 0;

      if (isCurrentMonth) {
        // Current month: use actual spending so far
        const summary = await this.getSpendingSummary(1);
        estimatedPayment = summary[0]?.total || 0;
      } else {
        // Future months: use forecast items
        const forecastItems = await this.forecastRepo.getExpenses(
          AccountType.CREDIT
        );

        // Filter forecast items for this month
        for (const item of forecastItems) {
          if (itemOccursInMonth(item, month)) {
            estimatedPayment += Math.abs(item.amount);
          }
        }
      }

      // Simplified: the month's projected cash, not a full balance walk.
      const projectedCashBalance = await this.getProjectedCashBalance(month);

      // Determine status
      let status: "OK" | "Warning" | "Insufficient" = "OK";
      if (projectedCashBalance < estimatedPayment) {
        status = "Insufficient";
      } else if (projectedCashBalance < estimatedPayment * 1.2) {
        status = "Warning";
      }

      forecasts.push({
        month,
        estimatedPayment,
        projectedCashBalance,
        status,
        isActual: isCurrentMonth,
      });
    }

    return forecasts;
  }

  /** The credit cards: credit accounts that are not loans (#2450) */
  async getCreditCardAccounts(): Promise<{ id: number; name: string }[]> {
    const [accounts, loans] = await Promise.all([this.accountRepo.getAllAccounts(), this.loanRepo?.getAll() ?? []]);
    const loanIds = new Set(loans.map((loan) => loan.account_id));
    return accounts
      .filter((a) => a.account_type === AccountType.CREDIT && !loanIds.has(a.id))
      .map((a) => ({ id: a.id, name: a.name }));
  }

  /** Where Credit View's old address lands: the card asked for, else the first open card, else the first card (#2471) */
  async cardPageFor(requested?: number): Promise<number | null> {
    const [cards, accounts] = await Promise.all([this.getCreditCardAccounts(), this.accountRepo.getAllAccounts()]);
    if (requested !== undefined && cards.some((c) => c.id === requested)) return requested;
    const closed = new Set(accounts.filter((a) => a.closed_on).map((a) => a.id));
    return (cards.find((c) => !closed.has(c.id)) ?? cards[0])?.id ?? null;
  }

  /** One card's months for its page's chart and this month's spending by category, each with its bucket (#2471) */
  async getCardActivity(cardAccountId: number, today: string): Promise<{ months: CardMonthActivity[]; categories: CardCategorySpend[] }> {
    const thisMonth = today.slice(0, 7);
    const [months, spend, categories] = await Promise.all([
      this.transactionRepo.getCardMonths(cardAccountId, getMonthStartDate(addMonths(thisMonth, -CARD_CHART_PAST_MONTHS)), today),
      this.transactionRepo.getCardSpendByCategory(cardAccountId, getMonthStartDate(thisMonth), today),
      this.categoryService.getAllCategoriesWithBuckets(),
    ]);
    const bucketOf = new Map(categories.map((c) => [c.name, c.effectiveBucket?.kind === "bucket" ? c.effectiveBucket.name : null]));
    return {
      months: months.map((m) => ({ ...m, spent: roundMoney(m.spent), paid: roundMoney(m.paid) })),
      categories: spend.map((s) => ({ name: s.name, amount: roundMoney(s.amount), bucket: bucketOf.get(s.name) ?? null })),
    };
  }

  private findCategoryInTree(
    tree: CategoryWithPath[],
    name: string,
  ): CategoryWithPath | null {
    for (const node of tree) {
      if (node.name === name) {
        return node;
      }
      if (node.children) {
        const found = this.findCategoryInTree(node.children, name);
        if (found) return found;
      }
    }
    return null;
  }

  private async getProjectedCashBalance(month: string): Promise<number> {
    // Get the previous month to use as the starting balance
    const [year, monthNum] = month.split("-").map(Number);
    const prevMonthDate = new Date(year, monthNum - 2, 1); // -2 because month is 1-indexed
    const prevMonth = `${prevMonthDate.getFullYear()}-${String(
      prevMonthDate.getMonth() + 1
    ).padStart(2, "0")}`;

    // Get the end-of-month cash balance for the previous month
    const previousMonthBalance = await this.accountService.getEndOfMonthCashBalance(prevMonth);
    
    if (previousMonthBalance === null) {
      // If no previous month data, try to get current month balance
      const currentMonthBalance = await this.accountService.getEndOfMonthCashBalance(getCurrentMonth());
      return currentMonthBalance || 0;
    }

    // A future month starts from the month before; its plan items are not applied yet.
    return previousMonthBalance;
  }
}
