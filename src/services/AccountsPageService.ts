import type { AccountService } from "./AccountService";
import type { BankBalanceService } from "./BankBalanceService";
import type { ForecastService } from "./ForecastService";
import type { LoanService } from "./LoanService";
import type { MatchingService } from "./MatchingService";
import type { TransactionService } from "./TransactionService";
import type { StatementBalanceService } from "./StatementBalanceService";
import type { CreditSpendingService } from "./CreditSpendingService";
import type { CardPaymentPatternService } from "./CardPaymentPatternService";
import type { OwnedAssetService } from "./OwnedAssetService";
import type { ProjectionSettingsRepository } from "../repositories/ProjectionSettingsRepository";
import { growthDefaultsOf } from "../models/AccountGrowth";
import { ownedRateDefaultsOf } from "../models/OwnedAsset";
import type { AccountShow, AccountsPageData } from "../models/AccountsPage";
import { CARD_CHART_PLAN_MONTHS, type AccountCardInput, type AccountPageData, type HandPlannedCardPayment } from "../models/AccountPage";
import type { AccountWithStats } from "../models/Account";
import { addMonths } from "../utils/dateUtils";
import { roundMoney } from "../utils/moneyUtils";
import type { BalanceCheck } from "../models/BankBalance";
import type { PlannedCardPayment, ProjectedCardPayment } from "../models/CardPaymentPattern";
import type { LoanProjectionInput } from "../models/Loan";
import { type AccountsPageInput, accountKindOf, buildAccountsPage } from "./accountsPage";
import { buildAccountPage } from "./accountPage";

function logProjectionError(err: unknown): void {
  console.error("Card payment projection error:", err instanceof Error ? err.name : typeof err);
}

export interface AccountPageRequest {
  accountId: number;
  today: string;
}

export interface AccountsPageRequest {
  show: AccountShow;
  q: string;
  today: string;
}

/** The Accounts page's data (#2469) and each account's own page (#2470) */
export class AccountsPageService {
  constructor(
    private readonly deps: {
      accountService: AccountService;
      loanService: LoanService;
      forecastService: ForecastService;
      bankBalanceService: BankBalanceService;
      transactionService: TransactionService;
      statementBalanceService: StatementBalanceService;
      matchingService: Pick<MatchingService, "getLastPaidDates">;
      creditSpendingService: Pick<CreditSpendingService, "getCardActivity">;
      cardPaymentPatternService: Pick<CardPaymentPatternService, "getPatterns" | "sharingReads">;
      ownedAssetService: Pick<OwnedAssetService, "list">;
      projectionSettings: Pick<ProjectionSettingsRepository, "getSettingsMap">;
    },
  ) {}

  async build(request: AccountsPageRequest): Promise<AccountsPageData> {
    const [input, settings] = await Promise.all([this.pageInput(request.today), this.deps.projectionSettings.getSettingsMap()]);
    return buildAccountsPage({ ...input, ownedRateDefaults: ownedRateDefaultsOf(settings), ...request });
  }

  /** One account's page (#2470), a card's with its spending and payments (#2471); null when the household has no such account */
  async buildAccount(request: AccountPageRequest): Promise<AccountPageData | null> {
    return this.deps.cardPaymentPatternService.sharingReads(async () => {
      const [page, statements, settings] = await Promise.all([
        this.pageInput(request.today, false),
        this.deps.statementBalanceService.getStatementBalancesByAccount(request.accountId),
        this.deps.projectionSettings.getSettingsMap(),
      ]);
      const input = { ...page, growthDefaults: growthDefaultsOf(settings) };
      const account = input.accounts.find((a) => a.id === request.accountId);
      if (!account || accountKindOf(account) !== "cards") return buildAccountPage({ ...input, statements, ...request });
      const { card, next } = await this.cardInput(account, request.today);
      return buildAccountPage({ ...input, nextCardPayments: next ? [next] : [], statements, card, ...request });
    });
  }

  // One projection gives the card's next payment, the ones after it and those planned by hand.
  private async cardInput(card: AccountWithStats, today: string): Promise<{ card: AccountCardInput; next?: ProjectedCardPayment }> {
    const [activity, patterns, plan] = await Promise.all([
      this.deps.creditSpendingService.getCardActivity(card.id, today),
      this.deps.cardPaymentPatternService.getPatterns(today),
      this.cardPaymentPlan(),
    ]);
    const paymentsAhead = plan.payments.filter((p) => p.cardAccountId === card.id);
    return {
      card: {
        ...activity,
        pattern: patterns.find((p) => p.cardAccountId === card.id) ?? null,
        paymentsAhead,
        handPlanned: await this.handPlanned(plan.planned.filter((p) => p.cardAccountId === card.id), today),
      },
      next: paymentsAhead[0],
    };
  }

  // A month's payment planned by hand stands until it is paid (#1925).
  private async handPlanned(planned: PlannedCardPayment[], today: string): Promise<HandPlannedCardPayment[]> {
    const thisMonth = today.slice(0, 7);
    const inWindow = planned.filter((p) => p.month >= thisMonth && p.month <= addMonths(thisMonth, CARD_CHART_PLAN_MONTHS));
    if (inWindow.length === 0) return [];
    const paid = await this.deps.matchingService.getLastPaidDates([...new Set(inWindow.flatMap((p) => p.items.map((item) => item.id)))], today);
    return inWindow.flatMap(({ month, items }) => {
      const unpaid = items.filter((item) => paid.get(item.id)?.slice(0, 7) !== month);
      return unpaid.length ? [{ month, amount: roundMoney(unpaid.reduce((sum, item) => sum + item.amount, 0)) }] : [];
    });
  }

  private async pageInput(today: string, withNextPayments = true): Promise<Omit<AccountsPageInput, "show" | "q" | "today">> {
    const { accountService, loanService, forecastService, transactionService } = this.deps;
    const [accounts, balanceChecks, historyRanges, nextCardPayments, planItems, owned] = await Promise.all([
      accountService.getAllAccountsWithStats().then((all) => loanService.withTerms(all)),
      this.balanceChecks(),
      transactionService.getHistoryRanges(),
      withNextPayments ? this.nextCardPayments() : [],
      forecastService.getAllForecastItems(),
      this.deps.ownedAssetService.list(),
    ]);
    const loans = await loanService.getProjectionInputs(accounts, planItems);
    const loanPaidDates = await this.loanPaidDates(loans, today);
    return { accounts, balanceChecks, historyRanges, nextCardPayments, loans, loanPaidDates, owned };
  }

  private async loanPaidDates(loans: LoanProjectionInput[], today: string): Promise<Record<number, string>> {
    const ids = loans.flatMap((loan) => (loan.paymentForecastId ? [loan.paymentForecastId] : []));
    if (ids.length === 0) return {};
    return Object.fromEntries(await this.deps.matchingService.getLastPaidDates(ids, today));
  }

  // A failed bank check or card projection drops its words from the rows, not the page.
  private async balanceChecks(): Promise<Record<number, BalanceCheck>> {
    return this.deps.bankBalanceService.getChecks().catch((err: unknown) => {
      console.error("Bank balance check error:", err instanceof Error ? err.name : typeof err);
      return {};
    });
  }

  private async nextCardPayments(): Promise<ProjectedCardPayment[]> {
    return this.deps.forecastService.getNextCardPayments().catch((err: unknown) => {
      logProjectionError(err);
      return [];
    });
  }

  private async cardPaymentPlan(): Promise<{ payments: ProjectedCardPayment[]; planned: PlannedCardPayment[] }> {
    return this.deps.forecastService.getCardPaymentPlan().catch((err: unknown) => {
      logProjectionError(err);
      return { payments: [], planned: [] };
    });
  }
}
