// Escrow: the payoff calculation subtracts escrow from the payment, so only P&I counts (#2750).

const { expect } = require("chai");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { LoanRepository } = require("../dist/repositories/LoanRepository");
const { payoffMonth } = require("../dist/services/accountsPage");
const { loanMonths, projectLoan } = require("../dist/services/loanAmortization");
const { loanSinceStatement } = require("../dist/services/loanSinceStatement");

describe("loan escrow (#2750)", () => {
  describe("LoanTerms model and repository", () => {
    let dbManager;
    let repo;

    before(async () => {
      dbManager = DatabaseManager.getTestInstance(getTestDatabasePath("loan-escrow"));
      repo = new LoanRepository(dbManager);
      await new Promise((resolve) => setTimeout(resolve, 1000));
      await dbManager.runAsync("DELETE FROM loans");
      await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    });

    after(async () => {
      if (dbManager) await dbManager.close();
    });

    afterEach(async () => {
      await dbManager.runAsync("DELETE FROM loans");
      await dbManager.runAsync("DELETE FROM accounts WHERE id > 0");
    });

    it("stores and retrieves escrow_monthly", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Mortgage', 'credit')");
      await repo.upsert({ account_id: 1, annual_rate: 6, payment_forecast_id: null, maturity_month: null, escrow_monthly: 518.93 });
      const rows = await repo.getAll();
      const loan = rows.find((r) => r.account_id === 1);
      expect(loan.escrow_monthly).to.equal(518.93);
    });

    it("defaults escrow_monthly to null", async () => {
      await dbManager.runAsync("INSERT INTO accounts (id, name, account_type) VALUES (1, 'Car', 'credit')");
      await repo.upsert({ account_id: 1, annual_rate: 4, payment_forecast_id: null, maturity_month: null });
      const rows = await repo.getAll();
      expect(rows.find((r) => r.account_id === 1).escrow_monthly).to.be.null;
    });
  });

  describe("payoff with escrow", () => {
    function loanInput(overrides) {
      return {
        accountId: 1,
        name: "Mortgage",
        balance: -200000,
        annualRate: 6,
        payment: { label: "Mortgage", monthly: 1718.93 },
        escrowMonthly: 0,
        ...overrides,
      };
    }

    it("payoffMonth uses P&I portion when escrow is set", () => {
      const withEscrow = loanInput({ escrowMonthly: 518.93 });
      const noEscrow = loanInput({ escrowMonthly: 0 });
      const monthWith = payoffMonth(withEscrow, "2026-12-23");
      const monthWithout = payoffMonth(noEscrow, "2026-12-23");
      expect(monthWith).to.not.equal(monthWithout);
      // With escrow subtracted, payoff takes longer
      expect(monthWith > monthWithout).to.be.true;
    });

    it("payoffMonth with null escrow uses full payment (backward compatible)", () => {
      const loan = loanInput({ escrowMonthly: null });
      const loanZero = loanInput({ escrowMonthly: 0 });
      expect(payoffMonth(loan, "2026-12-23")).to.equal(payoffMonth(loanZero, "2026-12-23"));
    });

    it("loanMonths subtracts escrow from the payment", () => {
      const full = loanInput({ payment: { label: "M", monthly: 1200 }, balance: -100000, annualRate: 6, escrowMonthly: 0 });
      const withEscrow = { ...full, escrowMonthly: 200 };
      const stepsFull = loanMonths(full, 1);
      const stepsEscrow = loanMonths(withEscrow, 1);
      // Escrow reduces principal paid
      expect(stepsEscrow[0].principal).to.be.below(stepsFull[0].principal);
    });

    it("projectLoan subtracts escrow from the payment", () => {
      const loan = loanInput({ escrowMonthly: 518.93 });
      const noEscrow = loanInput({ escrowMonthly: 0 });
      const pathWith = projectLoan(loan, 10, "2026-12");
      const pathWithout = projectLoan(noEscrow, 10, "2026-12");
      // With escrow, still more owed at end of year 1
      expect(Math.abs(pathWith.yearEnd[1])).to.be.above(Math.abs(pathWithout.yearEnd[1]));
    });

    it("loanSinceStatement subtracts escrow from payment", () => {
      const account = {
        id: 1,
        name: "Mortgage",
        account_type: "credit",
        loan: { account_id: 1, annual_rate: 6, payment_forecast_id: 1 },
        latest_statement_date: "2026-11-15",
        latest_statement_balance: -200000,
      };
      const loanFull = loanInput({ payment: { label: "M", monthly: 1200 }, escrowMonthly: 0, paymentForecastId: 1 });
      const loanEscrow = { ...loanFull, escrowMonthly: 200 };
      const sinceFull = loanSinceStatement({ account, loan: loanFull, hasBankBalance: false, history: undefined, lastPaidDate: "2026-11-01", today: "2026-12-20" });
      const sinceEscrow = loanSinceStatement({ account, loan: loanEscrow, hasBankBalance: false, history: undefined, lastPaidDate: "2026-11-01", today: "2026-12-20" });
      expect(sinceEscrow.owed).to.be.above(sinceFull.owed);
    });
  });
});
