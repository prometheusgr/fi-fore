// #2431: Month's moved pieces get their new homes before the trends page replaces the old lenses.
const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { renderDaysView } = require("../dist/views/DaysView");
const { renderAccountsView: generateAccountsView } = require("./helpers/accountsView");
const { renderRoomToSpendCard } = require("../dist/views/MonthMixView");
const { renderCategoryNotesCard } = require("../dist/views/days/CategoryNotes");

const month = "2025-03";

function daysData(overrides = {}) {
  return {
    currentMonth: month,
    categories: [],
    accountTypes: ["cash", "credit", "investment"],
    reconciliation: {
      summary: { cross_month_matches: [] },
      unmatched_transactions: [],
      reviewed_forecasts: [],
      reviewed_transactions: [],
      unmatched_forecasts: [],
      forecast_items: [],
      transactions: [],
      transfer_transactions: [],
      matched_pairs: [],
    },
    offAmount: [],
    today: `${month}-15`,
    ...overrides,
  };
}

describe("Month's pieces in their new homes (#2431)", function () {
  this.timeout(20000);

  describe("Days › Ratio carries Room to spend and the category notes", () => {
    const html = renderDaysView(daysData({ tab: "ratio" }));

    it("loads the month's Room to spend", () => {
      expect(html).to.include('data-testid="days-room"');
      expect(html).to.include('hx-get="/api/month/room?month=2025-03"');
    });

    it("loads the month's category notes", () => {
      expect(html).to.include('data-testid="days-category-notes"');
      expect(html).to.include('hx-get="/api/reconciliation/2025-03/notes"');
    });

    it("shows Room to spend as a table of buckets", () => {
      const room = renderRoomToSpendCard([{ name: "Needs", target: 2000, spent: 1500, left: 500, isSavings: false }], false, month);
      expect(room).to.include('data-testid="room-to-spend"');
      expect(room).to.include("$500.00 left");
    });

    it("says when the month has no Room to spend", () => {
      expect(renderRoomToSpendCard([], false, month)).to.include("No room to spend to show for March 2025");
    });

    it("lists each note with its category and a way to edit it in Categories", () => {
      const notes = renderCategoryNotesCard([{ category: "Groceries", notes: "Party <food>" }, { category: "Rent", notes: "  " }], month);
      expect(notes).to.include("Groceries").and.include("Party &lt;food&gt;");
      expect(notes.match(/data-testid="category-note"/g)).to.have.length(1);
      expect(notes).to.include('href="/days?month=2025-03&amp;tab=categories"');
    });

    it("skips a note stored as NULL", () => {
      expect(renderCategoryNotesCard([{ category: "Rent", notes: null }], month)).to.include("No category notes for March 2025");
    });

    it("says when the month has no notes", () => {
      expect(renderCategoryNotesCard([], month)).to.include("No category notes for March 2025");
    });
  });

  describe("Credit View is the card's own page (#2471)", () => {
    const card = { id: 3, name: "Visa", account_type: "credit", transaction_count: 0, total_balance: -500 };
    const loan = { ...card, id: 4, name: "Mortgage", loan: { account_id: 4, annual_rate: 6, payment_forecast_id: null } };

    it("leaves no link to a separate Credit View on Accounts; the card's row opens its page", () => {
      const html = generateAccountsView({ accounts: [card, loan] });
      expect(html).not.to.include("/api/accounts/credit");
      expect(html).not.to.include("/api/credit-spending");
      expect(html).to.include('href="/api/accounts/3"');
    });
  });

  describe("routes", () => {
    let db;
    let app;

    before(async () => {
      db = DatabaseManager.getTestInstance(getTestDatabasePath("month-rehome-routes"));
      await db.waitUntilReady();
      const container = ServiceContainer.forDatabase(db);
      app = express();
      app.use((req, _res, next) => {
        req.services = container;
        next();
      });
      app.use("/api", require("../dist/routes/transactions").default);
      app.use("/api", require("../dist/routes/creditSpending").default);
      app.use("/api", require("../dist/routes/month").default);
      app.use(require("../dist/routes/reconciliationPages").default);
      await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Checking', 'cash')");
      await db.runAsync(
        "INSERT INTO category_reconciliation_notes (month, category, notes) VALUES (?, 'Groceries', 'Hosted the party')",
        [month],
      );
    });

    after(async () => {
      if (db) await db.close();
    });

    it("sends Monthly Detail to Transactions for the month and category", async () => {
      const res = await request(app).get(`/api/monthly-detail?month=${month}&category=Dining%20Out`).expect(302);
      expect(res.headers.location).to.equal("/api/transactions?dateFrom=2025-03-01&dateTo=2025-03-31&category=Dining+Out");
    });

    it("sends Monthly Detail with no month to this month's transactions", async () => {
      const res = await request(app).get("/api/monthly-detail").expect(302);
      expect(res.headers.location).to.match(/^\/api\/transactions\?dateFrom=\d{4}-\d{2}-01&dateTo=\d{4}-\d{2}-\d{2}$/);
    });

    it("sends Credit View to Accounts while there is no card (#2471)", async () => {
      expect((await request(app).get("/api/credit-spending").expect(302)).headers.location).to.equal("/api/accounts");
      expect((await request(app).get("/api/accounts/credit").expect(302)).headers.location).to.equal("/api/accounts");
    });

    it("sends Credit View to the card's own page: the card asked for, else the first card, never a loan (#2471, #2450)", async () => {
      await db.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (2, 'Home Loan', 'credit'), (5, 'Visa', 'credit'), (6, 'Amex', 'credit')");
      await db.runAsync("INSERT INTO loans (account_id, annual_rate) VALUES (2, 6.25)");
      expect((await request(app).get("/api/credit-spending?card=5&months=12").expect(302)).headers.location).to.equal("/api/accounts/5");
      expect((await request(app).get("/api/accounts/credit?card=5").expect(302)).headers.location).to.equal("/api/accounts/5");
      expect((await request(app).get("/api/credit-spending").expect(302)).headers.location).to.equal("/api/accounts/6");
      expect((await request(app).get("/api/credit-spending?card=2").expect(302)).headers.location).to.equal("/api/accounts/6");
      expect((await request(app).get("/api/credit-spending?card=1").expect(302)).headers.location).to.equal("/api/accounts/6");
      await db.runAsync("UPDATE accounts SET closed_on = '2026-01-01' WHERE id = 6");
      expect((await request(app).get("/api/credit-spending").expect(302)).headers.location).to.equal("/api/accounts/5");
    });

    it("serves the month's Room to spend as a fragment", async () => {
      const res = await request(app).get(`/api/month/room?month=${month}`).expect(200);
      expect(res.text).to.include("No room to spend to show for March 2025");
    });

    it("serves the month's category notes as a fragment", async () => {
      const res = await request(app).get(`/api/reconciliation/${month}/notes`).expect(200);
      expect(res.text).to.include("Hosted the party");
    });
  });
});
