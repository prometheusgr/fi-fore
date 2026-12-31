/**
 * #578: a Categories row action re-renders the section plus its siblings out
 * of band, from one monthly reconciliation instead of one per section.
 * #590: the full GET /days page does the same.
 * #606: so do GET /api/reconciliation and /api/reconciliation/:month.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const sinon = require("sinon");

describe("Category view refresh (#578)", function () {
  this.timeout(15000);

  const sandbox = path.join(
    process.cwd(),
    "test",
    "data",
    `category-view-refresh-${process.pid}-${Date.now()}`,
  );
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, dbManager, previousTestDbPath, execute;

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");

    // Parallel mocha workers reuse processes; drop any server.ts graph bound to another file's DB.
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();
    const {
      GetMonthlyReconciliationUseCase,
    } = require("../dist/application/usecases/GetMonthlyReconciliationUseCase");
    execute = sinon.spy(GetMonthlyReconciliationUseCase.prototype, "execute");
  });

  beforeEach(() => execute.resetHistory());

  after(async function () {
    sinon.restore();
    const { DatabaseManager } = require("../dist/database/DatabaseManager");
    await DatabaseManager.closeAll();
    if (previousTestDbPath === undefined) delete process.env.TEST_DB_PATH;
    else process.env.TEST_DB_PATH = previousTestDbPath;
    try {
      fs.rmSync(sandbox, { recursive: true, force: true });
    } catch {
      // Windows may still hold a handle; the directory is disposable.
    }
  });

  it("computes the monthly reconciliation once on Reconciliation", async function () {
    await request(app).get("/api/category-view/2026-01?view=reconciliation").expect(200);

    expect(execute.callCount).to.equal(1);
  });

  it("computes the monthly reconciliation once on GET /api/reconciliation/:month (#606)", async function () {
    await request(app).get("/api/reconciliation/2026-01").expect(200);

    expect(execute.callCount).to.equal(1);
  });

  it("computes the monthly reconciliation once on GET /api/reconciliation (#606)", async function () {
    await request(app).get("/api/reconciliation").expect(200);

    expect(execute.callCount).to.equal(1);
  });

  it("computes the monthly reconciliation once on Days", async function () {
    // Days shows the current month, whose reconciliation the cash position also needs.
    const { getCurrentMonth } = require("../dist/utils/dateUtils");
    await request(app).get(`/api/category-view/${getCurrentMonth()}?view=days`).expect(200);

    expect(execute.callCount).to.equal(1);
  });

  it("returns Needs Review and the summary cards out of band on Reconciliation", async function () {
    const res = await request(app)
      .get("/api/category-view/2026-01?view=reconciliation")
      .expect(200);

    expect(res.text).to.match(/<div id="needs-review-section"[^>]*hx-swap-oob="true"/);
    expect(res.text).to.match(/<div id="summary-section"[^>]*hx-swap-oob="true"/);
    expect(res.text).to.not.include('id="cash-position"');
  });

  it("returns only the Needs review tab count out of band on Days, where Categories is a tab alone (#2336)", async function () {
    const res = await request(app).get("/api/category-view/2026-01?view=days").expect(200);

    expect(res.text).to.match(/<span id="days-review-count-slot"[^>]*hx-swap-oob="true"/);
    expect(res.text).to.not.include('id="needs-review-section"');
    expect(res.text).to.not.include('id="cash-position"');
    expect(res.text).to.not.include('id="summary-section"');
  });

  it("returns the Categories section alone when only it changed (#2127)", async function () {
    const res = await request(app).get("/api/category-view/2026-01?view=days&only=categories").expect(200);

    expect(res.text).to.include('data-testid="category-view"');
    expect(res.text).to.not.include('id="needs-review-section"');
    expect(res.text).to.not.include('id="cash-position"');
    expect(execute.callCount).to.equal(1);
  });

  it("re-renders Days' Needs review alone, with its tab count out of band (#2336)", async function () {
    const res = await request(app).get("/api/needs-review/2026-01?accountTypes=cash").expect(200);

    expect(res.text).to.match(/<div id="needs-review-section" class="[^"]*needs-review-section/);
    expect(res.text).to.not.match(/<div id="needs-review-section"[^>]*hx-swap-oob/);
    expect(res.text).to.match(/<span id="days-review-count-slot"[^>]*hx-swap-oob="true"/);
    expect(res.text).to.not.include('data-testid="category-view"');
    expect(execute.callCount).to.equal(1);
  });

  describe("GET /days (#590)", function () {
    before(async function () {
      await dbManager.runAsync(
        "UPDATE user_preferences SET preference_value = 'true' WHERE preference_key = 'onboarding_completed'",
      );
    });

    it("computes the monthly reconciliation once for the current month", async function () {
      await request(app).get("/days").expect(200);

      expect(execute.callCount).to.equal(1);
    });

    it("computes the viewed month once", async function () {
      await request(app).get("/days?month=2026-01").expect(200);

      expect(execute.callCount).to.equal(1);
    });

    it("renders the tab the URL names and falls back to the default rule for an unknown one (#2336)", async function () {
      const categories = await request(app).get("/days?month=2026-01&tab=categories").expect(200);
      expect(categories.text).to.match(/data-testid="days-tab-categories"[^>]*aria-current="page"/);
      expect(categories.text).to.include('data-testid="category-view"');
      expect(categories.text).to.not.include('data-testid="cash-position-section"');

      const unknown = await request(app).get("/days?month=2026-01&tab=bogus").expect(200);
      expect(unknown.text).to.match(/data-testid="days-panel-(cash|review)"/);
    });
  });

  describe("income in the Days Categories section (#1354)", function () {
    before(async function () {
      await dbManager.runAsync(
        "UPDATE user_preferences SET preference_value = 'true' WHERE preference_key = 'onboarding_completed'",
      );
      await dbManager.runAsync(
        "INSERT INTO categories (name, parent_id) SELECT 'Income', NULL WHERE NOT EXISTS (SELECT 1 FROM categories WHERE name = 'Income' AND parent_id IS NULL)",
      );
      await dbManager.runAsync(
        "INSERT INTO categories (name, parent_id) SELECT 'Rent in 1354', id FROM categories WHERE name = 'Income' AND parent_id IS NULL",
      );
      await dbManager.runAsync(
        "INSERT INTO forecasts (category, amount, frequency, target_month, forecast_type, notes) VALUES ('Rent in 1354', 900, 'once', '2026-01', 'transaction', 'Tenant 1354')",
      );
    });

    after(async function () {
      await dbManager.runAsync("DELETE FROM forecasts WHERE notes = 'Tenant 1354'");
      await dbManager.runAsync("DELETE FROM categories WHERE name = 'Rent in 1354'");
    });

    it("shows the Income group on GET /days", async function () {
      const res = await request(app).get("/days?month=2026-01&tab=categories").expect(200);

      expect(res.text).to.include('data-testid="category-income"');
      expect(res.text).to.include("Rent in 1354");
    });

    it("keeps the Income group in the Days refresh", async function () {
      const res = await request(app).get("/api/category-view/2026-01?view=days").expect(200);

      expect(res.text).to.include('data-testid="category-income"');
    });

    it("leaves income off the Reconciliation page's Categories section", async function () {
      const res = await request(app).get("/api/category-view/2026-01?view=reconciliation").expect(200);

      expect(res.text).to.not.include('data-testid="category-income"');
    });
  });

  describe("cash position for the viewed month (#662)", function () {
    let summary;

    beforeEach(() => {
      const { MonthlySummaryService } = require("../dist/services/MonthlySummaryService");
      summary = sinon.spy(MonthlySummaryService.prototype, "getUnifiedMonthlySummary");
    });

    afterEach(() => summary.restore());

    it("builds GET /days balances around the viewed month", async function () {
      await request(app).get("/days?month=2026-01").expect(200);

      expect(summary.firstCall.args[0].focusMonth).to.equal("2026-01");
    });

    it("leaves the cash position out of the Days refresh, since Cash is its own tab (#2336)", async function () {
      await request(app).get("/api/category-view/2026-01?view=days").expect(200);

      expect(summary.called).to.equal(false);
    });
  });
});
