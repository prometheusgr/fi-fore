import { TransactionRepository } from "../repositories/TransactionRepository";
import { CategoryRepository } from "../repositories/CategoryRepository";
import { ForecastRepository } from "../repositories/ForecastRepository";
import { ReconciliationRepository } from "../repositories/ReconciliationRepository";
import { AccountRepository } from "../repositories/AccountRepository";
import { ScenarioRepository } from "../repositories/ScenarioRepository";
import { BudgetRuleRepository } from "../repositories/BudgetRuleRepository";
import { StatementBalanceRepository } from "../repositories/StatementBalanceRepository";
import { ProjectionSettingsRepository } from "../repositories/ProjectionSettingsRepository";
import { MonthNoteRepository } from "../repositories/MonthNoteRepository";
import { MonthNoteService } from "../services/MonthNoteService";
import { UserPreferenceRepository } from "../repositories/UserPreferenceRepository";
import { StarterOfferRepository } from "../repositories/StarterOfferRepository";
import { StarterOfferService } from "../services/StarterOfferService";
import { CsvColumnMappingRepository } from "../repositories/CsvColumnMappingRepository";
import { BankRepository } from "../repositories/BankRepository";
import { BankLiveConnectionRepository } from "../repositories/BankLiveConnectionRepository";
import { BankBalanceSnapshotRepository } from "../repositories/BankBalanceSnapshotRepository";
import { InvestmentHoldingRepository } from "../repositories/InvestmentHoldingRepository";
import { SimpleFinRequestRepository } from "../repositories/SimpleFinRequestRepository";
import { HouseholdSecretRepository } from "../repositories/HouseholdSecretRepository";

import { TransactionService } from "../services/TransactionService";
import { CategoryService } from "../services/CategoryService";
import { CategoryRuleService } from "../services/CategoryRuleService";
import { CategoryRuleRepository } from "../repositories/CategoryRuleRepository";
import { ForecastService } from "../services/ForecastService";
import { planAlreadyInBalanceByCategory, planAlreadyInBalanceByType } from "../utils/accountBalances";
import { ReconciliationService } from "../services/ReconciliationService";
import { SurpriseService } from "../services/SurpriseService";
import { HouseholdClockService } from "../services/HouseholdClockService";
import { AskAboutService } from "../services/AskAboutService";
import { TypicalUnplannedService } from "../services/TypicalUnplannedService";
import { AccountService } from "../services/AccountService";
import { ScenarioService } from "../services/ScenarioService";
import { ReadingsService } from "../services/ReadingsService";
import { MonthTrendsService } from "../services/MonthTrendsService";
import { YearPageService } from "../services/YearPageService";
import { WhatIfEffectService } from "../services/WhatIfEffectService";
import { WhatIfPageService } from "../services/WhatIfPageService";
import { NeedsChangeService } from "../services/NeedsChangeService";
import { WorkbookExportService } from "../services/WorkbookExportService";
import { LabelReportService } from "../services/LabelReportService";
import { BudgetRuleService } from "../services/BudgetRuleService";
import { StatementBalanceService } from "../services/StatementBalanceService";
import { MonthlySummaryService } from "../services/MonthlySummaryService";
import { CategoryStatisticsService } from "../services/CategoryStatisticsService";
import { CreditSpendingService } from "../services/CreditSpendingService";
import { CardPaymentPatternService } from "../services/CardPaymentPatternService";
import { DecadeProjectionService } from "../services/DecadeProjectionService";
import { LoanService } from "../services/LoanService";
import { LoanRepository } from "../repositories/LoanRepository";
import { OwnedAssetRepository } from "../repositories/OwnedAssetRepository";
import { OwnedAssetService } from "../services/OwnedAssetService";
import { SavingsGoalService } from "../services/SavingsGoalService";
import { SavingsGoalRepository } from "../repositories/SavingsGoalRepository";
import { MatchingService } from "../services/MatchingService";
import { AccuracyService } from "../services/AccuracyService";
import { CategoryNoteService } from "../services/CategoryNoteService";
import { RemovedForecastRepository } from "../repositories/RemovedForecastRepository";
import { RemovedScenarioRepository } from "../repositories/RemovedScenarioRepository";
import { CategoryBudgetService } from "../services/CategoryBudgetService";
import { PlanImportService } from "../services/PlanImportService";
import { RecurringProposalService } from "../services/RecurringProposalService";
import { PlanItemsPageService } from "../services/PlanItemsPageService";
import { CategoriesPageService } from "../services/CategoriesPageService";
import { AccountsPageService } from "../services/AccountsPageService";
import { RecurringProposalRepository } from "../repositories/RecurringProposalRepository";
import { TransferRepository } from "../repositories/TransferRepository";
import { ImportBatchRepository } from "../repositories/ImportBatchRepository";
import { ImportBatchService } from "../services/ImportBatchService";
import { TransferService } from "../services/TransferService";
import { UserPreferenceService } from "../services/UserPreferenceService";
import { CsvMappingService } from "../services/CsvMappingService";
import { CsvImportService } from "../services/CsvImportService";
import { FolderImportService } from "../services/FolderImportService";
import { DaysPageService } from "../services/DaysPageService";
import { ReviewCountCache, reviewCountCacheFor } from "../services/ReviewCountCache";
import { sharedReconciliation, type MonthReconciler } from "../services/sharedReconciliation";
import { DEFAULT_ACCOUNT_TYPES } from "../models/Account";
import { BankService } from "../services/BankService";
import { BankLiveConnectionService } from "../services/BankLiveConnectionService";
import { BankBalanceService } from "../services/BankBalanceService";
import {
  SecretStore,
  SECRETS_KEY_ENV_VAR,
  createSecretCipher,
  loadElectronSafeStorage,
} from "../services/SecretStore";
import { SimpleFinSyncService } from "../services/SimpleFinSyncService";
import { SimpleFinUsageService } from "../services/SimpleFinUsageService";
import { guardedFetch } from "../utils/guardedFetch";
import { Features } from "../config/features";
import { HomeService } from "../services/HomeService";
import { MonthStateService } from "../services/MonthStateService";
import { MonthReviewService } from "../services/MonthReviewService";
import { MonthReviewSnapshotRepository } from "../repositories/MonthReviewSnapshotRepository";
import { GetMonthlyReconciliationUseCase } from "../application/usecases/GetMonthlyReconciliationUseCase";
import { CreateForecastFromTransactionUseCase } from "../application/usecases/CreateForecastFromTransactionUseCase";
import { CheckInRepository } from "../repositories/CheckInRepository";
import { CheckInService } from "../services/CheckInService";
import { LabelRepository } from "../repositories/LabelRepository";
import { LabelService } from "../services/LabelService";
import { DatabaseManager } from "../database/DatabaseManager";

/** Service definition with factory function and singleton flag */
interface ServiceDefinition {
  factory: (container: ServiceContainer) => unknown;
  singleton: boolean;
}

/** Maps every service key to the type `get(key)` returns */
export interface ServiceMap {
  transactionRepository: TransactionRepository;
  categoryRepository: CategoryRepository;
  forecastRepository: ForecastRepository;
  reconciliationRepository: ReconciliationRepository;
  accountRepository: AccountRepository;
  scenarioRepository: ScenarioRepository;
  budgetRuleRepository: BudgetRuleRepository;
  statementBalanceRepository: StatementBalanceRepository;
  projectionSettingsRepository: ProjectionSettingsRepository;
  userPreferenceRepository: UserPreferenceRepository;
  starterOfferRepository: StarterOfferRepository;
  monthReviewSnapshotRepository: MonthReviewSnapshotRepository;
  recurringProposalRepository: RecurringProposalRepository;
  csvColumnMappingRepository: CsvColumnMappingRepository;
  categoryRuleRepository: CategoryRuleRepository;
  transferRepository: TransferRepository;
  importBatchRepository: ImportBatchRepository;
  removedForecastRepository: RemovedForecastRepository;
  removedScenarioRepository: RemovedScenarioRepository;
  labelRepository: LabelRepository;
  loanRepository: LoanRepository;
  loanService: LoanService;
  ownedAssetRepository: OwnedAssetRepository;
  ownedAssetService: OwnedAssetService;
  savingsGoalRepository: SavingsGoalRepository;
  savingsGoalService: SavingsGoalService;
  labelService: LabelService;
  labelReportService: LabelReportService;
  transactionService: TransactionService;
  categoryService: CategoryService;
  categoryRuleService: CategoryRuleService;
  forecastService: ForecastService;
  reconciliationService: ReconciliationService;
  accountService: AccountService;
  scenarioService: ScenarioService;
  budgetRuleService: BudgetRuleService;
  readingsService: ReadingsService;
  monthTrendsService: MonthTrendsService;
  yearPageService: YearPageService;
  whatIfEffectService: WhatIfEffectService;
  whatIfPageService: WhatIfPageService;
  needsChangeService: NeedsChangeService;
  workbookExportService: WorkbookExportService;
  statementBalanceService: StatementBalanceService;
  monthlySummaryService: MonthlySummaryService;
  categoryStatisticsService: CategoryStatisticsService;
  creditSpendingService: CreditSpendingService;
  cardPaymentPatternService: CardPaymentPatternService;
  decadeProjectionService: DecadeProjectionService;
  matchingService: MatchingService;
  accuracyService: AccuracyService;
  categoryNoteService: CategoryNoteService;
  categoryBudgetService: CategoryBudgetService;
  planImportService: PlanImportService;
  importBatchService: ImportBatchService;
  recurringProposalService: RecurringProposalService;
  planItemsPageService: PlanItemsPageService;
  categoriesPageService: CategoriesPageService;
  accountsPageService: AccountsPageService;
  transferService: TransferService;
  userPreferenceService: UserPreferenceService;
  starterOfferService: StarterOfferService;
  csvMappingService: CsvMappingService;
  csvImportService: CsvImportService;
  folderImportService: FolderImportService;
  bankRepository: BankRepository;
  bankService: BankService;
  bankLiveConnectionRepository: BankLiveConnectionRepository;
  bankBalanceSnapshotRepository: BankBalanceSnapshotRepository;
  investmentHoldingRepository: InvestmentHoldingRepository;
  simpleFinRequestRepository: SimpleFinRequestRepository;
  bankBalanceService: BankBalanceService;
  bankLiveConnectionService: BankLiveConnectionService;
  householdSecretRepository: HouseholdSecretRepository;
  secretStore: SecretStore;
  simpleFinSyncService: SimpleFinSyncService;
  simpleFinUsageService: SimpleFinUsageService;
  homeService: HomeService;
  monthStateService: MonthStateService;
  monthReviewService: MonthReviewService;
  monthNoteRepository: MonthNoteRepository;
  monthNoteService: MonthNoteService;
  checkInRepository: CheckInRepository;
  checkInService: CheckInService;
  surpriseService: SurpriseService;
  householdClockService: HouseholdClockService;
  askAboutService: AskAboutService;
  daysPageService: DaysPageService;
  reviewCountCache: ReviewCountCache;
  typicalUnplannedService: TypicalUnplannedService;
  sharedReconciliationService: MonthReconciler;
  getMonthlyReconciliationUseCase: GetMonthlyReconciliationUseCase;
  createForecastFromTransactionUseCase: CreateForecastFromTransactionUseCase;
}

/** Type-safe service keys */
export type ServiceKey = keyof ServiceMap;

function planAlreadyIn(reconciliation: Parameters<typeof planAlreadyInBalanceByType>[0]) {
  return {
    byType: planAlreadyInBalanceByType(reconciliation),
    byCategory: planAlreadyInBalanceByCategory(reconciliation),
  };
}

export class ServiceContainer {
  private static instance: ServiceContainer;
  private services = new Map<string, ServiceDefinition>();
  private instances = new Map<string, unknown>();
  private isInitialized = false;

  /** Private constructor to enforce singleton pattern */
  private constructor() {}

  /** Get the singleton instance of the container */
  static getInstance(): ServiceContainer {
    if (!ServiceContainer.instance) {
      ServiceContainer.instance = new ServiceContainer();
    }
    return ServiceContainer.instance;
  }

  /** Build a fresh, fully-wired container against an injected DatabaseManager */
  static forDatabase(dbManager: DatabaseManager): ServiceContainer {
    // A bare household id or a forgotten `await` would otherwise fail later, deep in the first repository.
    if (!(dbManager instanceof DatabaseManager)) {
      throw new Error(
        "ServiceContainer.forDatabase requires a DatabaseManager instance; " +
          `received ${dbManager === null ? "null" : typeof dbManager}. ` +
          "It does not fall back to the process singleton.",
      );
    }

    const container = new ServiceContainer();
    container.registerDefaults(dbManager);
    container.isInitialized = true;
    return container;
  }

  /** Initialize the container with all default services */
  initialize(dbManager?: DatabaseManager): void {
    if (this.isInitialized) {
      console.warn("ServiceContainer is already initialized");
      return;
    }

    this.registerDefaults(dbManager);
    this.isInitialized = true;
    console.log("ServiceContainer initialized with all services");
  }

  /** Register a service with its factory function */
  register<K extends ServiceKey>(
    key: K,
    factory: (container: ServiceContainer) => ServiceMap[K],
    options: { singleton?: boolean } = { singleton: true },
  ): void {
    this.services.set(key, {
      factory,
      singleton: options.singleton ?? true,
    });
    // Clear instance cache if already created
    this.instances.delete(key);
  }

  /** Get a service instance from the container */
  get<K extends ServiceKey>(key: K): ServiceMap[K] {
    const definition = this.services.get(key);
    if (!definition) {
      throw new Error(
        `Service "${key}" not registered in container. Did you call ServiceContainer.initialize()?`,
      );
    }

    // Return cached instance if singleton
    if (definition.singleton) {
      if (!this.instances.has(key)) {
        this.instances.set(key, definition.factory(this));
      }
      return this.instances.get(key) as ServiceMap[K];
    }

    // Return new instance each time if not singleton
    return definition.factory(this) as ServiceMap[K];
  }

  /** Replaces a service instance, mostly in tests. */
  override<K extends ServiceKey>(key: K, instance: ServiceMap[K]): void {
    this.instances.set(key, instance);
  }

  /** Check if a service is registered */
  has(key: ServiceKey): boolean {
    return this.services.has(key);
  }

  /** Clears cached instances, not definitions (for testing). */
  reset(): void {
    this.instances.clear();
  }

  /** Clear all services and instances (for testing) */
  clearAll(): void {
    this.services.clear();
    this.instances.clear();
    this.isInitialized = false;
  }

  /** Register all default services and their dependencies */
  private registerDefaults(dbManager?: DatabaseManager): void {
    // Lazy, so a container whose repositories are never pulled out never touches the singleton.
    let resolved: DatabaseManager | undefined = dbManager;
    const resolvedDbManager = (): DatabaseManager => (resolved ??= DatabaseManager.getInstance());
    this.registerRepositories(resolvedDbManager);
    this.registerCoreServices();
    this.registerBankingAndImport();
    this.registerForecasting();
    this.registerReconciliation();
    this.registerPages(resolvedDbManager);
  }

  private registerRepositories(resolvedDbManager: () => DatabaseManager): void {
    this.register(
      "monthNoteRepository",
      () => new MonthNoteRepository(resolvedDbManager()),
    );

    this.register(
      "checkInRepository",
      () => new CheckInRepository(resolvedDbManager()),
    );

    this.register(
      "transactionRepository",
      () => new TransactionRepository(resolvedDbManager()),
    );

    this.register(
      "categoryRepository",
      () => new CategoryRepository(resolvedDbManager()),
    );

    this.register(
      "forecastRepository",
      () => new ForecastRepository(resolvedDbManager()),
    );

    this.register(
      "reconciliationRepository",
      () => new ReconciliationRepository(resolvedDbManager()),
    );

    this.register(
      "transferRepository",
      () => new TransferRepository(resolvedDbManager()),
    );
    this.register("importBatchRepository", () => new ImportBatchRepository(resolvedDbManager()));

    this.register(
      "removedForecastRepository",
      () => new RemovedForecastRepository(resolvedDbManager()),
    );

    this.register(
      "removedScenarioRepository",
      (container) => new RemovedScenarioRepository(resolvedDbManager(), container.get("removedForecastRepository")),
    );

    this.register("accountRepository", () => new AccountRepository(resolvedDbManager()));

    this.register("labelRepository", () => new LabelRepository(resolvedDbManager()));
    this.register("loanRepository", () => new LoanRepository(resolvedDbManager()));
    this.register("ownedAssetRepository", () => new OwnedAssetRepository(resolvedDbManager()));
    this.register("savingsGoalRepository", () => new SavingsGoalRepository(resolvedDbManager()));
    this.register("labelService", (container) => new LabelService(container.get("labelRepository")));
    this.register(
      "labelReportService",
      (container) =>
        new LabelReportService({
          labelRepository: container.get("labelRepository"),
          forecastService: container.get("forecastService"),
          categoryService: container.get("categoryService"),
        }),
    );

    this.register(
      "scenarioRepository",
      () => new ScenarioRepository(resolvedDbManager()),
    );

    this.register(
      "budgetRuleRepository",
      () => new BudgetRuleRepository(resolvedDbManager()),
    );

    this.register(
      "statementBalanceRepository",
      () => new StatementBalanceRepository(resolvedDbManager()),
    );

    this.register(
      "projectionSettingsRepository",
      () => new ProjectionSettingsRepository(resolvedDbManager()),
    );

    this.register(
      "userPreferenceRepository",
      () => new UserPreferenceRepository(resolvedDbManager()),
    );

    this.register(
      "starterOfferRepository",
      () => new StarterOfferRepository(resolvedDbManager()),
    );

    this.register(
      "monthReviewSnapshotRepository",
      () => new MonthReviewSnapshotRepository(resolvedDbManager()),
    );

    this.register(
      "recurringProposalRepository",
      () => new RecurringProposalRepository(resolvedDbManager()),
    );

    this.register(
      "csvColumnMappingRepository",
      () => new CsvColumnMappingRepository(resolvedDbManager()),
    );

    this.register("bankRepository", () => new BankRepository(resolvedDbManager()));

    this.register(
      "bankLiveConnectionRepository",
      () => new BankLiveConnectionRepository(resolvedDbManager()),
    );

    this.register(
      "bankBalanceSnapshotRepository",
      () => new BankBalanceSnapshotRepository(resolvedDbManager()),
    );

    this.register(
      "investmentHoldingRepository",
      () => new InvestmentHoldingRepository(resolvedDbManager()),
    );

    this.register(
      "simpleFinRequestRepository",
      () => new SimpleFinRequestRepository(resolvedDbManager()),
    );

    this.register(
      "householdSecretRepository",
      () => new HouseholdSecretRepository(resolvedDbManager()),
    );

    this.register(
      "categoryRuleRepository",
      () => new CategoryRuleRepository(resolvedDbManager()),
    );
  }

  private registerCoreServices(): void {
    this.register(
      "categoryService",
      (container) =>
        new CategoryService(
          container.get("categoryRepository"),
          container.get("budgetRuleRepository"),
        ),
    );

    this.register(
      "categoryRuleService",
      (container) =>
        new CategoryRuleService(
          container.get("categoryRuleRepository"),
          container.get("transactionRepository"),
          container.get("categoryService"),
        ),
    );

    this.register(
      "accountService",
      (container) => new AccountService(container.get("accountRepository"), container.get("bankRepository")),
    );

    this.register(
      "budgetRuleService",
      (container) =>
        new BudgetRuleService(
          container.get("budgetRuleRepository"),
          container.get("categoryService"),
          container.get("householdClockService"),
        ),
    );

    this.register("readingsService", (container) => new ReadingsService(container.get("budgetRuleService")));

    this.register(
      "monthTrendsService",
      (container) =>
        new MonthTrendsService({
          budgetRuleService: container.get("budgetRuleService"),
          decadeProjectionService: container.get("decadeProjectionService"),
          accountService: container.get("accountService"),
          forecastService: container.get("forecastService"),
          userPreferenceService: container.get("userPreferenceService"),
          householdClock: container.get("householdClockService"),
          categoryService: container.get("categoryService"),
        }),
    );

    this.register(
      "yearPageService",
      (container) =>
        new YearPageService({
          decadeProjectionService: container.get("decadeProjectionService"),
          monthTrendsService: container.get("monthTrendsService"),
          budgetRuleService: container.get("budgetRuleService"),
          scenarioService: container.get("scenarioService"),
          userPreferenceService: container.get("userPreferenceService"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "whatIfEffectService",
      (container) =>
        new WhatIfEffectService({
          scenarioService: container.get("scenarioService"),
          decadeProjectionService: container.get("decadeProjectionService"),
          budgetRuleService: container.get("budgetRuleService"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "whatIfPageService",
      (container) =>
        new WhatIfPageService({
          scenarioService: container.get("scenarioService"),
          whatIfEffectService: container.get("whatIfEffectService"),
          categoryService: container.get("categoryService"),
          forecastService: container.get("forecastService"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "needsChangeService",
      (container) =>
        new NeedsChangeService({
          whatIfEffectService: container.get("whatIfEffectService"),
          categoryService: container.get("categoryService"),
          forecastService: container.get("forecastService"),
          scenarioService: container.get("scenarioService"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "workbookExportService",
      (container) =>
        new WorkbookExportService({
          forecastService: container.get("forecastService"),
          reconciliationService: container.get("reconciliationService"),
          budgetRuleService: container.get("budgetRuleService"),
          readingsService: container.get("readingsService"),
          categoryService: container.get("categoryService"),
          transactionRepository: container.get("transactionRepository"),
          accountRepository: container.get("accountRepository"),
          labelService: container.get("labelService"),
        }),
    );

    this.register(
      "statementBalanceService",
      (container) =>
        new StatementBalanceService(
          container.get("statementBalanceRepository"),
          container.get("accountRepository"),
          container.get("bankBalanceService"),
          container.get("loanRepository"),
        ),
    );

    this.register(
      "categoryStatisticsService",
      (container) =>
        new CategoryStatisticsService(container.get("transactionRepository")),
    );

    this.register(
      "userPreferenceService",
      (container) =>
        new UserPreferenceService(container.get("userPreferenceRepository")),
    );

    this.register(
      "starterOfferService",
      (container) =>
        new StarterOfferService(
          container.get("categoryService"),
          container.get("userPreferenceService"),
          container.get("starterOfferRepository"),
          container.get("categoryRepository"),
        ),
    );

    this.register(
      "csvMappingService",
      (container) =>
        new CsvMappingService(container.get("csvColumnMappingRepository")),
    );
  }

  private registerBankingAndImport(): void {
    this.register(
      "bankBalanceService",
      (container) =>
        new BankBalanceService(
          container.get("bankBalanceSnapshotRepository"),
          container.get("accountRepository"),
        ),
    );

    this.register(
      "bankService",
      (container) => new BankService(container.get("bankRepository")),
    );

    this.register(
      "bankLiveConnectionService",
      (container) =>
        new BankLiveConnectionService(
          container.get("bankLiveConnectionRepository"),
          container.get("accountRepository"),
        ),
    );

    this.register(
      "secretStore",
      (container) =>
        new SecretStore(
          container.get("householdSecretRepository"),
          createSecretCipher({
            serverMode: Features.SERVER_MODE,
            secretsKey: process.env[SECRETS_KEY_ENV_VAR],
            safeStorage: loadElectronSafeStorage(),
          }),
        ),
    );

    this.register(
      "transactionService",
      (container) =>
        new TransactionService(
          container.get("transactionRepository"),
          container.get("categoryService"),
          container.get("categoryRuleService"),
          container.get("transferService"),
          container.get("bankBalanceService"),
        ),
    );

    this.register(
      "csvImportService",
      (container) =>
        new CsvImportService(
          container.get("csvMappingService"),
          container.get("transactionService"),
          container.get("accountService"),
          container.get("statementBalanceService"),
        ),
    );

    this.register(
      "folderImportService",
      (container) =>
        new FolderImportService(
          container.get("csvImportService"),
          container.get("transactionService"),
          container.get("importBatchService"),
        ),
    );

    this.register(
      "simpleFinUsageService",
      (container) => new SimpleFinUsageService(container.get("simpleFinRequestRepository")),
    );

    this.register(
      "simpleFinSyncService",
      (container) =>
        new SimpleFinSyncService(
          container.get("bankLiveConnectionService"),
          container.get("transactionService"),
          container.get("secretStore"),
          guardedFetch,
          () => new Date(),
          container.get("bankBalanceService"),
          container.get("investmentHoldingRepository"),
          container.get("simpleFinUsageService"),
          container.get("userPreferenceService"),
        ),
    );

    this.register(
      "transferService",
      (container) => new TransferService(container.get("transferRepository")),
    );
  }

  private registerForecasting(): void {
    this.register(
      "scenarioService",
      (container) =>
        new ScenarioService(
          container.get("scenarioRepository"),
          container.get("forecastRepository"),
          container.get("removedScenarioRepository"),
        ),
    );

    this.register(
      "forecastService",
      (container) =>
        new ForecastService(
          container.get("forecastRepository"),
          container.get("accountService"),
          container.get("scenarioService"),
          container.get("categoryService"),
          async (month) => planAlreadyIn(await container.get("reconciliationService").getMonthlyReconciliation(month)),
          () => container.get("budgetRuleService").getSavingsBuckets(),
          (today) => container.get("cardPaymentPatternService").getProjectionBases(today),
          (accounts, items) => container.get("loanService").getProjectionInputs(accounts, items),
          container.get("loanRepository"),
        ),
    );

    this.register(
      "categoryBudgetService",
      (container) =>
        new CategoryBudgetService(
          container.get("forecastService"),
          container.get("categoryService"),
          container.get("transactionRepository"),
          container.get("reconciliationService"),
          container.get("removedForecastRepository"),
        ),
    );

    this.register(
      "planImportService",
      (container) => new PlanImportService(container.get("forecastService"), container.get("categoryService")),
    );

    this.register(
      "importBatchService",
      (container) => new ImportBatchService(container.get("importBatchRepository"), container.get("bankBalanceService")),
    );

    this.register(
      "recurringProposalService",
      (container) =>
        new RecurringProposalService(
          container.get("recurringProposalRepository"),
          container.get("forecastService"),
          container.get("categoryService"),
          container.get("reviewCountCache"),
        ),
    );

    this.register(
      "planItemsPageService",
      (container) =>
        new PlanItemsPageService({
          forecastService: container.get("forecastService"),
          reconciliationService: container.get("reconciliationService"),
          monthTrendsService: container.get("monthTrendsService"),
          recurringProposalService: container.get("recurringProposalService"),
          budgetRuleService: container.get("budgetRuleService"),
          categoryService: container.get("categoryService"),
          scenarioService: container.get("scenarioService"),
          userPreferenceService: container.get("userPreferenceService"),
          removedForecastRepository: container.get("removedForecastRepository"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "categoriesPageService",
      (container) =>
        new CategoriesPageService({
          categoryService: container.get("categoryService"),
          categoryRuleService: container.get("categoryRuleService"),
          budgetRuleService: container.get("budgetRuleService"),
        }),
    );

    this.register(
      "accountsPageService",
      (container) =>
        new AccountsPageService({
          accountService: container.get("accountService"),
          loanService: container.get("loanService"),
          forecastService: container.get("forecastService"),
          bankBalanceService: container.get("bankBalanceService"),
          transactionService: container.get("transactionService"),
          statementBalanceService: container.get("statementBalanceService"),
          matchingService: container.get("matchingService"),
          creditSpendingService: container.get("creditSpendingService"),
          cardPaymentPatternService: container.get("cardPaymentPatternService"),
          ownedAssetService: container.get("ownedAssetService"),
          projectionSettings: container.get("projectionSettingsRepository"),
        }),
    );

    this.register(
      "creditSpendingService",
      (container) =>
        new CreditSpendingService(
          container.get("transactionRepository"),
          container.get("accountRepository"),
          container.get("forecastRepository"),
          container.get("categoryService"),
          container.get("accountService"),
          container.get("loanRepository"),
        ),
    );

    this.register(
      "cardPaymentPatternService",
      (container) =>
        new CardPaymentPatternService(
          container.get("accountRepository"),
          container.get("transactionRepository"),
          container.get("loanRepository"),
        ),
    );

    this.register(
      "decadeProjectionService",
      (container) =>
        new DecadeProjectionService(
          container.get("projectionSettingsRepository"),
          container.get("forecastService"),
          container.get("accountService"),
          container.get("scenarioService"),
          container.get("loanService"),
          container.get("ownedAssetService"),
        ),
    );

    this.register(
      "loanService",
      (container) => new LoanService(container.get("loanRepository"), container.get("forecastService")),
    );
    this.register("ownedAssetService", (container) => new OwnedAssetService(container.get("ownedAssetRepository"), container.get("loanService"), container.get("accountService"), container.get("householdClockService")));

    this.register(
      "savingsGoalService",
      (container) =>
        new SavingsGoalService(
          container.get("savingsGoalRepository"),
          container.get("forecastService"),
          container.get("budgetRuleService"),
          container.get("accountService"),
        ),
    );
  }

  private registerReconciliation(): void {
    this.register(
      "matchingService",
      (container) =>
        new MatchingService(
          container.get("reconciliationRepository"),
          container.get("forecastRepository"),
          container.get("transactionRepository"),
          container.get("categoryService"),
        ),
    );

    this.register(
      "accuracyService",
      (container) =>
        new AccuracyService(
          container.get("forecastRepository"),
          container.get("transactionRepository"),
        ),
    );

    this.register(
      "categoryNoteService",
      (container) =>
        new CategoryNoteService(container.get("reconciliationRepository")),
    );

    this.register(
      "reconciliationService",
      (container) =>
        new ReconciliationService(
          container.get("getMonthlyReconciliationUseCase"),
          container.get("categoryService"),
          container.get("matchingService"),
          container.get("accuracyService"),
          container.get("categoryNoteService"),
          container.get("forecastRepository"),
          container.get("transactionRepository"),
        ),
    );

    this.register(
      "getMonthlyReconciliationUseCase",
      (container) =>
        new GetMonthlyReconciliationUseCase(
          container.get("forecastService"),
          container.get("transactionRepository"),
          container.get("reconciliationRepository"),
          container.get("matchingService"),
          container.get("categoryService"),
          container.get("forecastRepository"),
          container.get("transferService"),
        ),
    );

    this.register(
      "createForecastFromTransactionUseCase",
      (container) =>
        new CreateForecastFromTransactionUseCase(
          container.get("forecastService"),
          container.get("transactionService"),
          container.get("matchingService"),
          container.get("reconciliationService"),
        ),
    );
  }

  private registerPages(resolvedDbManager: () => DatabaseManager): void {
    this.register("reviewCountCache", () => reviewCountCacheFor(resolvedDbManager()));

    this.register("sharedReconciliationService", (container) =>
      sharedReconciliation(container.get("reviewCountCache"), container.get("reconciliationService"), () =>
        container.get("householdClockService").today(),
      ),
    );

    this.register(
      "monthlySummaryService",
      (container) =>
        new MonthlySummaryService(
          container.get("transactionService"),
          container.get("reconciliationService"),
          container.get("forecastService"),
          container.get("accountService"),
          container.get("budgetRuleService"),
        ),
    );

    this.register(
      "homeService",
      (container) =>
        new HomeService({
          accountService: container.get("accountService"),
          reconciliationService: container.get("reconciliationService"),
          monthlySummaryService: container.get("monthlySummaryService"),
          monthTrendsService: container.get("monthTrendsService"),
          budgetRuleService: container.get("budgetRuleService"),
          forecastService: container.get("forecastService"),
          checkInService: container.get("checkInService"),
          bankService: container.get("bankService"),
          cashStatus: container.get("daysPageService"),
          countReview: (month) => container.get("daysPageService").countReview(month),
        }),
    );

    this.register(
      "monthStateService",
      (container) =>
        new MonthStateService({
          householdClock: container.get("householdClockService"),
          transactionMonths: () => container.get("transactionService").getTransactionMonths(),
          countToCheckIn: (month) => container.get("daysPageService").countToCheckIn(month),
        }),
    );

    this.register(
      "monthReviewService",
      (container) =>
        new MonthReviewService({
          monthStateService: container.get("monthStateService"),
          monthTrendsService: container.get("monthTrendsService"),
          typicalUnplannedService: container.get("typicalUnplannedService"),
          reconciliationService: container.get("sharedReconciliationService"),
          matchingService: container.get("matchingService"),
          bankBalanceService: container.get("bankBalanceService"),
          snapshots: container.get("monthReviewSnapshotRepository"),
        }),
    );

    this.register(
      "monthNoteService",
      (container) => new MonthNoteService(container.get("monthNoteRepository")),
    );

    this.register(
      "typicalUnplannedService",
      (container) =>
        new TypicalUnplannedService(container.get("sharedReconciliationService"), container.get("forecastRepository")),
    );

    this.register(
      "surpriseService",
      (container) =>
        new SurpriseService(container.get("userPreferenceService"), container.get("householdClockService")),
    );

    this.register(
      "householdClockService",
      (container) => new HouseholdClockService(container.get("userPreferenceService")),
    );

    this.register(
      "askAboutService",
      (container) =>
        new AskAboutService({
          transactionRepository: container.get("transactionRepository"),
          userPreferenceService: container.get("userPreferenceService"),
          householdClock: container.get("householdClockService"),
        }),
    );

    this.register(
      "checkInService",
      (container) =>
        new CheckInService(
          container.get("checkInRepository"),
          { execute: (month) => container.get("sharedReconciliationService").getMonthlyReconciliation(month, [...DEFAULT_ACCOUNT_TYPES]) },
          container.get("simpleFinUsageService"),
        ),
    );

    this.register(
      "daysPageService",
      (container) =>
        new DaysPageService({
          reconciliationService: container.get("reconciliationService"),
          categoryService: container.get("categoryService"),
          transactionService: container.get("transactionService"),
          monthlySummaryService: container.get("monthlySummaryService"),
          accountService: container.get("accountService"),
          forecastService: container.get("forecastService"),
          surpriseService: container.get("surpriseService"),
          matchingService: container.get("matchingService"),
          scenarioService: container.get("scenarioService"),
          bankBalanceService: container.get("bankBalanceService"),
          budgetRuleService: container.get("budgetRuleService"),
          householdClock: container.get("householdClockService"),
          cardPaymentPatternService: container.get("cardPaymentPatternService"),
          categoryRuleService: container.get("categoryRuleService"),
          reviewCountCache: container.get("reviewCountCache"),
          sharedReconciliation: container.get("sharedReconciliationService"),
        }),
    );
  }

  /** Get diagnostic information about registered services */
  getRegisteredServices(): string[] {
    return Array.from(this.services.keys());
  }

  /** Get diagnostic information about instantiated services */
  getInstantiatedServices(): string[] {
    return Array.from(this.instances.keys());
  }
}

/** Convenience function to get the service container instance */
export function getContainer(): ServiceContainer {
  return ServiceContainer.getInstance();
}

/** The process singleton's service; route handlers use servicesFor(req) instead. */
export function getService<K extends ServiceKey>(key: K): ServiceMap[K] {
  return ServiceContainer.getInstance().get(key);
}
