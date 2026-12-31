const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { HomeService } = require("../dist/services/HomeService");
const { getTestDatabasePath, createTestServices } = require("./helpers/testDatabase");

describe("HomeService (#1168)", function () {
  this.timeout(15000);

  let dbManager;
  let services;
  let home;
  let monthTrends;
  let checkIn = { attentionMonths: [] };
  let reviewCounts = {};
  const month = "2025-03";

  before(async () => {
    dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("home-service"));
    services = createTestServices(dbManager);
    await dbManager.waitUntilReady();
    const { ServiceContainer } = require("../dist/core/ServiceContainer");
    const container = ServiceContainer.forDatabase(dbManager);
    monthTrends = container.get("monthTrendsService");
    home = new HomeService({
      accountService: services.accountService,
      reconciliationService: services.reconciliationService,
      monthlySummaryService: services.monthlySummaryService,
      monthTrendsService: container.get("monthTrendsService"),
      budgetRuleService: services.budgetRuleService,
      forecastService: services.forecastService,
      checkInService: { getCheckIn: async () => checkIn },
      bankService: container.get("bankService"),
      cashStatus: container.get("daysPageService"),
      countReview: async (m) => reviewCounts[m] ?? 0,
    });
  });

  after(async () => {
    if (dbManager) await dbManager.close();
  });

  beforeEach(async () => {
    for (const table of [
      "reconciliation_matches", "forecast_reviews", "forecast_cancellations", "forecast_delays",
      "statement_balances", "bank_live_connections", "transactions", "forecasts", "category_rule_mappings", "rule_categories",
      "budget_rules", "accounts", "banks",
    ]) {
      await dbManager.runAsync(`DELETE FROM ${table}`);
    }
    checkIn = { attentionMonths: [] };
    reviewCounts = {};
  });

  describe("the headline's cushion (#2302, #2381)", () => {
    async function seedCushion({ withNeeds = true } = {}) {
      const { budgetRuleService } = services;
      const id = await budgetRuleService.createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ]);
      await budgetRuleService.setActiveBudgetRule(id);
      await dbManager.runAsync("INSERT INTO category_rule_mappings (category_id, rule_category_id) SELECT (SELECT id FROM categories WHERE name = 'Rent'), id FROM rule_categories WHERE name = 'Needs' AND budget_rule_id = ?", [id]);
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash'), (2, 'Brokerage', 'investment'), (3, 'Visa', 'credit')");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${month}-01', 1, 'Pay', 7000, 'Income'),
        ('${month}-01', 1, 'Rent', -2000, 'Rent'),
        ('${month}-01', 2, 'Deposit', 90000, 'Invest'),
        ('${month}-01', 3, 'Dinner', -300, 'Dining')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES
        ${withNeeds ? "('Rent', -2000, 'monthly', 'cash', 'transaction')," : ""}
        ('Dining', -500, 'monthly', 'cash', 'category')
      `);
    }

    it("divides the Cash tile's current cash by the plan's monthly Needs", async () => {
      await seedCushion();
      const { headline, cashStatus } = await home.getHeadline(month);
      expect(cashStatus.accountBalances.cash.actual).to.equal(5000);
      expect(headline.cushionMonths).to.equal(2.5);
    });

    it("gives no cushion when no Needs are planned", async () => {
      await seedCushion({ withNeeds: false });
      expect((await home.getHeadline(month)).headline.cushionMonths).to.equal(null);
    });

    it("gives no cushion with no budget rule or no cash", async () => {
      expect((await home.getHeadline(month)).headline.cushionMonths).to.equal(null);
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (3, 'Visa', 'credit')");
      expect((await home.getHeadline(month)).headline.cushionMonths).to.equal(null);
    });
  });

  describe("getRatio (#1290)", () => {
    async function seedPlan(at = month) {
      const { budgetRuleService } = services;
      const id = await budgetRuleService.createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ]);
      await budgetRuleService.setActiveBudgetRule(id);
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category) VALUES
        ('${at}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Pay', 4000, 'Income'),
        ('${at}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Rent', -1800, 'Rent'),
        ('${at}-01', (SELECT id FROM accounts WHERE LOWER(TRIM(name)) = LOWER(TRIM('Checking')) ORDER BY name = 'Checking' DESC, id LIMIT 1), 'Dinner', -200, 'Restaurants')
      `);
      await dbManager.runAsync(`
        INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES
        ('Rent', -2000, 'monthly', 'cash', 'transaction'),
        ('Restaurants', -500, 'monthly', 'cash', 'category')
      `);
    }

    it("reports spent and planned as Trends counts the month (#2421)", async () => {
      await seedPlan();
      const { months } = await monthTrends.getMonthFigures([month]);

      const ratio = await home.getRatio(month);

      expect(ratio.month).to.equal(month);
      expect(ratio.hasForecast).to.equal(true);
      expect(ratio.spent).to.equal(months[0].actual.spent);
      expect(ratio.planned).to.equal(months[0].plan.spent);
      expect(ratio.spent).to.equal(2000);
      expect(ratio.planned).to.equal(2500);
    });

    it("with no rule, nothing is Savings, so spent is every expense (#2421)", async () => {
      await seedPlan();
      await dbManager.runAsync("UPDATE budget_rules SET is_active = 0");

      const ratio = await home.getRatio(month);

      expect(ratio.ruleActive).to.equal(false);
      expect(ratio.spent).to.equal(2000);
      expect(ratio.planned).to.equal(2500);
    });

    it("carries the plan as Forecast and, with nothing left to come, actuals as Current", async () => {
      await seedPlan();

      const ratio = await home.getRatio(month);
      const mix = await services.budgetRuleService.getMonthMix(month);

      expect(ratio.ruleActive).to.equal(true);
      expect(ratio.forecast).to.deep.equal(mix.plan);
      expect(ratio.current).to.deep.equal(mix.actual);
      expect(ratio.currentBlendsPlan).to.equal(false);
    });

    it("carries each bucket's dollars on Months › Mix's own figures, so the two never disagree (#2201)", async () => {
      const { ratioDollars, largestRatioGap } = require("../dist/services/ratioDollars");
      await seedPlan();

      const ratio = await home.getRatio(month);
      const mix = await services.budgetRuleService.getMonthMix(month);

      expect(ratio.dollars).to.deep.equal(ratioDollars(mix.plan, mix.actual));
      expect(ratio.largestGap).to.deep.equal(largestRatioGap(ratio.dollars));
      const actualTotal = Object.values(mix.actual.actualAmounts).reduce((sum, amount) => sum + amount, 0);
      expect(ratio.dollars.reduce((sum, row) => sum + row.actual, 0)).to.be.closeTo(actualTotal, 2);
    });

    it("blends the plan still to come into Current for this month, as Months › Mix does", async () => {
      const { getCurrentMonth } = require("../dist/utils/dateUtils");
      const now = getCurrentMonth();
      await seedPlan(now);
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES ('Utilities', -300, 'monthly', 'cash', 'transaction')",
      );

      const ratio = await home.getRatio(now);
      const reconciliation = await services.reconciliationService.getMonthlyReconciliation(now);
      const mix = await services.budgetRuleService.getMonthMix(now, reconciliation);

      expect(ratio.currentBlendsPlan).to.equal(true);
      expect(ratio.current.periodLabel).to.equal("Current");
      expect(ratio.current).to.deep.equal(mix.forecast.summary);
      expect(ratio.forecast).to.deep.equal(mix.plan);
    });

    async function seedRuleOnly() {
      const id = await services.budgetRuleService.createBudgetRule("50/30/20", "", [
        { name: "Needs", percentage: 50 },
        { name: "Wants", percentage: 30 },
        { name: "Savings", percentage: 20 },
      ]);
      await services.budgetRuleService.setActiveBudgetRule(id);
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
    }

    it("counts a plan item whose category has no bucket in Wants, so there is a forecast (#2569)", async () => {
      await seedRuleOnly();
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES ('Zzz Unbucketed', -100, 'monthly', 'cash', 'transaction')",
      );

      const ratio = await home.getRatio(month);

      expect(ratio.forecast).to.not.equal(null);
      expect(ratio.planItemsOutsideBuckets).to.equal(false);
    });

    it("flags plan items whose categories sit in no bucket, so Forecast is not 'no plan items' (#1380, #2569)", async () => {
      await seedRuleOnly();
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type) VALUES ('Zzz Unbucketed', -100, 'monthly', 'investment', 'transaction')",
      );

      const ratio = await home.getRatio(month);

      expect(ratio.forecast).to.equal(null);
      expect(ratio.planItemsOutsideBuckets).to.equal(true);
    });

    it("does not flag a month with no plan items at all (#1380)", async () => {
      await seedRuleOnly();
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, account_type, forecast_type, target_month) VALUES ('Zzz Later', -100, 'once', 'cash', 'transaction', '2031-01')",
      );

      const ratio = await home.getRatio(month);

      expect(ratio.forecast).to.equal(null);
      expect(ratio.planItemsOutsideBuckets).to.equal(false);
    });

    it("says when there is no forecast", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");

      const ratio = await home.getRatio(month);

      expect(ratio.hasForecast).to.equal(false);
    });
  });

  describe("getNeedsYou (#2381)", () => {
    const today = new Date(2026, 11, 13, 12, 0, 0);
    const december = "2026-12";
    const bankSite = { today, bankSite: true };

    async function seedNeeds() {
      await dbManager.runAsync(`INSERT INTO banks (id, name, url) VALUES (1, 'Ally Bank', 'https://ally.example/login'), (2, 'Chase', NULL)`);
      await dbManager.runAsync(`
        INSERT INTO accounts (id, name, account_type, last_imported_at, bank_id, closed_on) VALUES
        (1, 'Everyday Checking', 'cash', '2026-12-13 08:00:00', 2, NULL),
        (2, 'Rainy Day Savings', 'cash', '2026-12-07 10:00:00', 1, NULL),
        (3, 'Empty Savings', 'cash', NULL, 2, NULL),
        (4, 'Synced Card', 'credit', NULL, 2, NULL),
        (5, 'Old Closed', 'cash', '2026-01-01 10:00:00', NULL, '2026-02-01')
      `);
      await dbManager.runAsync(`
        INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES
        ('2026-12-12', 1, 'Pay', 100, 'Income', '2026-12-13 08:00:00'),
        ('2026-12-06', 2, 'Interest', 3, 'Income', '2026-12-07 10:00:00'),
        ('2026-12-01', 4, 'Lunch', -12, 'Food', '2026-11-20 10:00:00'),
        ('2026-01-01', 5, 'Old', -1, 'Food', '2026-01-01 10:00:00')
      `);
      await dbManager.runAsync(`
        INSERT INTO bank_live_connections (account_id, provider, external_account_id, last_synced_at)
        VALUES (4, 'simplefin', 'ext-4', '2026-11-20 09:00:00')
      `);
    }

    it("is empty when nothing needs you", async () => {
      expect(await home.getNeedsYou(december, bankSite)).to.deep.equal([]);
    });

    it("counts this month's Needs review, as the Days tab counts it", async () => {
      reviewCounts = { [december]: 7 };

      expect(await home.getNeedsYou(december, bankSite)).to.deep.equal([{ kind: "review", month: december, count: 7 }]);
    });

    it("adds every earlier month that new imports left to review, newest first", async () => {
      reviewCounts = { [december]: 2, "2026-11": 4, "2026-10": 1 };
      checkIn = { attentionMonths: ["2026-10", "2026-11", december] };

      const items = await home.getNeedsYou(december, bankSite);

      expect(items).to.deep.equal([
        { kind: "review", month: december, count: 2 },
        { kind: "review", month: "2026-11", count: 4 },
        { kind: "review", month: "2026-10", count: 1 },
      ]);
    });

    it("lists each stale, never-imported or reauth account with its source, bank and one action, closed accounts left out", async () => {
      await seedNeeds();
      await dbManager.runAsync("UPDATE bank_live_connections SET sync_status = 'needs_reauth' WHERE account_id = 4");

      const accounts = (await home.getNeedsYou(december, bankSite)).filter((item) => item.kind === "account");

      expect(accounts.map((item) => [item.name, item.attention.reason, item.source, item.bankName, item.action])).to.deep.equal([
        ["Synced Card", "reauth", "sync", "Chase", "reconnect"],
        ["Empty Savings", "never", "csv", "Chase", "import-csv"],
        ["Rainy Day Savings", "old", "bank-site", "Ally Bank", "bank-site"],
      ]);
      expect(accounts[2].attention.word).to.equal("Not updated in 6 days");
    });

    describe("loan accounts (#2754)", () => {
      async function seedLoan(id, name, lastImportedAt) {
        await dbManager.runAsync("INSERT INTO accounts (id, name, account_type, last_imported_at) VALUES (?, ?, 'credit', ?)", [id, name, lastImportedAt]);
        await dbManager.runAsync("DELETE FROM loans WHERE account_id = ?", [id]);
        await dbManager.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (?, 0.05)", [id]);
      }
      const accountNames = async () => (await home.getNeedsYou(december, bankSite)).filter((item) => item.kind === "account").map((item) => item.name);

      afterEach(async () => {
        await dbManager.runAsync("DELETE FROM loans");
      });

      it("leaves out a loan that was never imported", async () => {
        await seedLoan(10, "Mortgage", null);

        expect(await accountNames()).to.deep.equal([]);
      });

      it("still lists a loan that was imported once and went stale", async () => {
        await seedLoan(10, "Mortgage", "2026-11-01 10:00:00");

        expect(await accountNames()).to.deep.equal(["Mortgage"]);
      });

      it("still lists a never-imported credit card that is not a loan", async () => {
        await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (11, 'Visa', 'credit')");

        expect(await accountNames()).to.deep.equal(["Visa"]);
      });

      it("leaves out a closed loan", async () => {
        await seedLoan(10, "Old Loan", "2026-01-01 10:00:00");
        await dbManager.runAsync("UPDATE accounts SET closed_on = '2026-02-01' WHERE id = 10");

        expect(await accountNames()).to.deep.equal([]);
      });
    });

    it("a stale synced account offers Sync", async () => {
      await seedNeeds();

      const synced = (await home.getNeedsYou(december, bankSite)).find((item) => item.kind === "account" && item.accountId === 4);

      expect(synced).to.include({ source: "sync", action: "sync" });
    });

    it("offers Import CSV instead of the bank site where the bank browser can't open (server mode)", async () => {
      await seedNeeds();

      const rainy = (await home.getNeedsYou(december, { today, bankSite: false })).find((item) => item.kind === "account" && item.accountId === 2);

      expect(rainy.action).to.equal("import-csv");
    });

    it("offers Import CSV for an account whose last import was an uploaded file, though its bank has a website (#2397)", async () => {
      await seedNeeds();
      await dbManager.runAsync("UPDATE accounts SET last_import_route = 'upload' WHERE id = 2");

      const rainy = (await home.getNeedsYou(december, bankSite)).find((item) => item.kind === "account" && item.accountId === 2);

      expect(rainy).to.include({ source: "csv", bankName: "Ally Bank", action: "import-csv" });
    });

    it("offers to seed accounts when every account the household has is closed (#1724)", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type, closed_on) VALUES (1, 'Old Checking', 'cash', '2026-01-01')");
      const accounts = services.accountService;
      const linking = new HomeService({
        ...home.deps,
        accountService: {
          getAccountImportStatuses: () => accounts.getAccountImportStatuses(),
          getAllAccounts: () => accounts.getAllAccounts(),
          getUnlinkedAccountNames: async () => [{ name: "Old Visa", count: 3 }],
        },
      });

      const items = await linking.getNeedsYou(december, bankSite);

      expect(items).to.deep.include({ kind: "link-accounts", transactionCount: 3, accountCount: 1, hasAccounts: false });
    });

    it("names transactions whose account the household hasn't got, as the old next step did (#1724)", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type, last_imported_at) VALUES (1, 'Checking', 'cash', '2026-12-13 08:00:00')");
      await dbManager.runAsync("INSERT INTO transactions (date, account_id, description, amount, category, created_at) VALUES ('2026-12-12', 1, 'Pay', 100, 'Income', '2026-12-13 08:00:00')");
      const accounts = services.accountService;
      const linking = new HomeService({
        ...home.deps,
        accountService: {
          getAccountImportStatuses: () => accounts.getAccountImportStatuses(),
          getAllAccounts: () => accounts.getAllAccounts(),
          getUnlinkedAccountNames: async () => [{ name: "Old Visa", count: 3 }],
        },
      });

      const items = await linking.getNeedsYou(december, bankSite);

      expect(items).to.deep.include({ kind: "link-accounts", transactionCount: 3, accountCount: 1, hasAccounts: true });
    });
  });

  describe("getHeadline (#2381)", () => {
    it("judges the month from Days' cash status and the cushion, and hands the cash status on for the tiles", async () => {
      await dbManager.runAsync(`INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')`);
      await dbManager.runAsync(`INSERT INTO transactions (date, account_id, description, amount, category) VALUES ('${month}-02', 1, 'Pay', 1000, 'Income')`);

      const { headline, cashStatus } = await home.getHeadline(month);

      expect(cashStatus.currentMonth).to.equal(month);
      expect(headline.month).to.equal(month);
      expect(headline.kind).to.equal("no-plan");
    });

    it("hands on when the household last checked in, null before the first (J1.5, #2393)", async () => {
      checkIn = { attentionMonths: [], lastReconciledAt: null };
      expect((await home.getHeadline(month)).lastCheckInAt).to.equal(null);
      checkIn = { attentionMonths: [], lastReconciledAt: "2025-03-06 09:00:00" };
      expect((await home.getHeadline(month)).lastCheckInAt).to.equal("2025-03-06 09:00:00");
    });
  });
});
