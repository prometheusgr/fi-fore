/**
 * #2429: the top of Transactions is a search box, a Filters panel and Show chips by what happened, each with its count,
 * then one line with the range, money in and money out. Filters live in the URL.
 */

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const request = require("supertest");
const { JSDOM } = require("jsdom");

describe("Transactions filter bar (#2429)", function () {
  this.timeout(30000);

  const JAN = "2025-01";
  const FEB = "2025-02";
  const RANGE = `dateFrom=${JAN}-01&dateTo=${FEB}-28`;
  const sandbox = path.join(process.cwd(), "test", "data", `transactions-filter-bar-${process.pid}-${Date.now()}`);
  const distRoot = path.resolve(__dirname, "../dist") + path.sep;
  let app, dbManager, previousTestDbPath;
  const ids = {};

  async function addTransaction(date, description, amount, account = "Checking", category = "Dining") {
    const res = await request(app).post("/api/transactions").send({ date, account, description, amount, category }).expect(201);
    return res.body.data.transaction.id;
  }

  async function page(query = "") {
    const res = await request(app).get(`/api/transactions?${RANGE}${query}`).expect(200);
    return new JSDOM(res.text).window.document;
  }

  const text = (el) => el.textContent.replace(/\s+/g, " ").trim();
  const rowIds = (doc) => [...doc.querySelectorAll('[data-testid="txn-row"]')].map((r) => Number(r.dataset.transactionId)).sort((a, b) => a - b);
  const chips = (doc) => [...doc.querySelectorAll('[data-testid="txn-show"] [data-action="txn-show"]')];
  const chip = (doc, show) => doc.querySelector(`[data-testid="txn-show"] [data-show="${show}"]`);
  const countOf = (doc, show) => Number(chip(doc, show).querySelector(".segment-count").textContent);

  before(async function () {
    fs.mkdirSync(sandbox, { recursive: true });
    previousTestDbPath = process.env.TEST_DB_PATH;
    process.env.TEST_DB_PATH = path.join(sandbox, "test.sqlite");
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(distRoot)) delete require.cache[key];
    }
    ({ app, dbManager } = require("../dist/server"));
    await dbManager.waitUntilReady();

    await request(app).get("/api/categories/list").expect(200);
    const [income] = await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Income'");
    await dbManager.runAsync("INSERT OR IGNORE INTO categories (name, parent_id) VALUES ('Paycheck', ?)", [income.id]);
    const [expense] = await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Expense'");
    await dbManager.runAsync("INSERT OR IGNORE INTO categories (name, parent_id) VALUES ('Dining', ?)", [expense.id]);
    const { ServiceContainer } = require("../dist/core/ServiceContainer");
    const budgetRules = ServiceContainer.forDatabase(dbManager).get("budgetRuleService");
    const wants = (await budgetRules.getActiveBudgetRule()).categories.find((bucket) => bucket.name === "Wants");
    const [dining] = await dbManager.allAsync("SELECT id FROM categories WHERE name = 'Dining'");
    await budgetRules.setCategoryRuleMapping(dining.id, wants.id);

    ids.open = await addTransaction(`${FEB}-20`, "Craft Supply Shop", -83.95);
    ids.reviewed = await addTransaction(`${FEB}-18`, "Hair Studio", -37.14);
    ids.matched = await addTransaction(`${FEB}-03`, "Home Loan Payment", -1650);
    ids.pay = await addTransaction(`${FEB}-01`, "Payroll", 3000, "Checking", "Paycheck");
    ids.out = await addTransaction(`${JAN}-12`, "Card payment", -277.91, "Checking", "Uncategorized");
    ids.into = await addTransaction(`${JAN}-13`, "Payment received", 277.91, "Rewards Card", "Uncategorized");
    ids.janDining = await addTransaction(`${JAN}-20`, "Taco Window", -28.87);

    await request(app)
      .post("/api/reconciliation/data/bulk-mark-reviewed")
      .send({ forecast_occurrences: [], transaction_ids: [ids.reviewed], month: FEB })
      .expect(200);
    await request(app)
      .post("/api/forecast/items")
      .send({ category: "Dining", amount: -1650, frequency: "once", target_month: FEB, notes: "Home loan", transaction_id: ids.matched })
      .expect(201);
    await request(app).post("/api/transfers/pair").send({ first_transaction_id: ids.out, second_transaction_id: ids.into }).expect(200);
  });

  after(async function () {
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

  it("opens on a search box, a Filters button and a closed Filters panel, with no intro line, filter card, tiles or List/Grouped toggle", async function () {
    const doc = await page();
    const search = doc.querySelector("#txn-search");
    expect(search.type).to.equal("search");
    expect(search.name).to.equal("description");
    expect(search.getAttribute("aria-label")).to.equal("Search transactions");
    const toggle = doc.querySelector('[data-action="toggle-filters"]');
    expect(text(toggle)).to.match(/^Filters/);
    expect(toggle.getAttribute("aria-expanded")).to.equal("false");
    const panel = doc.getElementById(toggle.getAttribute("aria-controls"));
    expect(panel.hidden).to.equal(true);
    const legends = [...panel.querySelectorAll("fieldset > legend")].map(text);
    expect(legends).to.include.members(["Period", "Account", "Category", "Amount"]);
    expect(panel.querySelector("#ruleCategory").labels[0].textContent).to.equal("Bucket");

    const body = text(doc.body);
    expect(body).not.to.include("View and filter all transaction data");
    expect(body).not.to.include("Filter Transactions");
    expect(body).not.to.include("Transaction Summary");
    expect(doc.querySelector(".stats-grid")).to.equal(null);
    expect(body).not.to.match(/List View|Grouped View/);
  });

  it("filters through htmx into the results, keeping the filters in the address", async function () {
    const form = (await page()).getElementById("txn-filter-form");
    expect(form.getAttribute("hx-get")).to.equal("/api/transactions");
    expect(form.getAttribute("hx-target")).to.equal("#txn-results");
    expect(form.getAttribute("hx-select")).to.equal("#txn-results");
    expect(form.getAttribute("hx-push-url")).to.equal("true");
  });

  it("names each Show chip with its count, All pressed when none is picked", async function () {
    const doc = await page();
    expect(doc.querySelector('[data-testid="txn-show"]').getAttribute("role")).to.equal("group");
    expect(chips(doc).map((c) => text(c))).to.deep.equal([
      "All 7",
      "Needs review 3",
      "Not in the plan 1",
      "Matched 1",
      "In a budget 0",
      "Transfers 2",
    ]);
    expect(chip(doc, "").getAttribute("aria-pressed")).to.equal("true");
    expect(chip(doc, "matched").getAttribute("aria-pressed")).to.equal("false");
  });

  it("lists exactly the rows each chip counts, each tagged as that chip says", async function () {
    const all = await page();
    const tags = { "needs-review": /^Needs review|^Match suggested/, "not-in-plan": /^Not in the plan/, matched: /^Matched/, transfer: /^Transfer/ };
    for (const [show, tag] of Object.entries(tags)) {
      const doc = await page(`&show=${show}`);
      const rows = [...doc.querySelectorAll('[data-testid="txn-row"]')];
      expect(rows, show).to.have.lengthOf(countOf(all, show));
      for (const row of rows) expect(text(row.querySelector('[data-testid="txn-row-status"]')), show).to.match(tag);
      expect(chip(doc, show).getAttribute("aria-pressed"), show).to.equal("true");
      expect(countOf(doc, show), "counts stay those of the whole range").to.equal(countOf(all, show));
    }
  });

  it("keeps the picked chip in the form, so another filter change keeps it", async function () {
    const doc = await page("&show=matched");
    expect(doc.querySelector('#txn-filter-form input[name="show"]').value).to.equal("matched");
    expect(rowIds(doc)).to.deep.equal([ids.matched]);
  });

  it("ignores a Show value it doesn't know", async function () {
    const doc = await page("&show=bogus");
    expect(rowIds(doc)).to.have.lengthOf(7);
    expect(chip(doc, "").getAttribute("aria-pressed")).to.equal("true");
  });

  it("gives the range, money in and money out on one line, transfers left out", async function () {
    const line = text((await page()).querySelector('[data-testid="txn-range"]'));
    expect(line).to.equal("7 transactions, Jan 1, 2025 to Feb 28, 2025 · money in +$3,000.00 · money out -$1,799.96 · transfers left out");
  });

  it("reads the range from the rows when no dates are set, and follows the picked chip", async function () {
    const res = await request(app).get("/api/transactions?show=matched").expect(200);
    const line = text(new JSDOM(res.text).window.document.querySelector('[data-testid="txn-range"]'));
    expect(line).to.equal("1 transaction, Feb 3, 2025 to Feb 3, 2025 · money in $0.00 · money out -$1,650.00 · transfers left out");
  });

  it("opens a month and a category from a link, the controls showing both (#2431)", async function () {
    const res = await request(app).get(`/api/transactions?dateFrom=${FEB}-01&dateTo=${FEB}-28&category=Dining`).expect(200);
    const doc = new JSDOM(res.text).window.document;
    expect(rowIds(doc)).to.deep.equal([ids.open, ids.reviewed, ids.matched].sort((a, b) => a - b));
    expect(doc.getElementById("dateFrom").value).to.equal(`${FEB}-01`);
    expect(doc.getElementById("dateTo").value).to.equal(`${FEB}-28`);
    expect(doc.getElementById("category").value).to.equal("Dining");
  });

  it("sorts from the bar's Sort select, which the form sends as one value", async function () {
    const doc = await page("&sort=amount:ASC");
    const amounts = [...doc.querySelectorAll('[data-testid="txn-row"] .txn-row-amount')].map(text);
    expect(amounts[0]).to.equal("-$1,650.00");
    const sort = doc.querySelector('#txn-filter-form select[name="sort"]');
    expect(sort.value).to.equal("amount:ASC");
  });

  it("searches % and _ as themselves, not as wildcards (#2483)", async function () {
    await addTransaction("2024-06-01", "Sale 100% off", -5);
    await addTransaction("2024-06-02", "Sale 1000 off", -6);
    await addTransaction("2024-06-03", "Fee_A", -7);
    await addTransaction("2024-06-04", "FeeXA", -8);
    const rowsFor = async (term) => {
      const res = await request(app).get(`/api/transactions?dateFrom=2024-06-01&dateTo=2024-06-30&description=${encodeURIComponent(term)}`).expect(200);
      return [...new JSDOM(res.text).window.document.querySelectorAll('[data-testid="txn-row"]')].length;
    };
    expect(await rowsFor("100%")).to.equal(1);
    expect(await rowsFor("Fee_A")).to.equal(1);
  });

  it("filters by an id list past SQLite's variable limit (#2483)", async function () {
    const { TransactionFilterBuilder } = require("../dist/repositories/TransactionFilterBuilder");
    const many = Array.from({ length: 40000 }, (_, i) => i + 1);
    const { whereClause, params } = (await new TransactionFilterBuilder().applyFilters({ transactionIds: many })).build();
    const rows = await dbManager.allAsync(`SELECT t.id FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id ${whereClause}`, params);
    expect(rows.length).to.be.greaterThan(0);
  });
});
