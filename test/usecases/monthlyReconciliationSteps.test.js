const { expect } = require("chai");
const steps = require("../../dist/application/usecases/monthlyReconciliationSteps");
const { occurrenceKey } = require("../../dist/models/Reconciliation");

// #1644: the steps of GetMonthlyReconciliationUseCase.execute, tested on their own.

const MONTH = "2026-03";
const forecast = (overrides = {}) => ({ id: 1, category: "Groceries", amount: -100, frequency: "monthly", ...overrides });
const transaction = (overrides = {}) => ({ id: 10, date: `${MONTH}-05`, account: "Checking", description: "Shop", amount: -90, category: "Groceries", ...overrides });
const noStatus = { reviewedKeys: new Set(), delayedTo: new Map(), cancelledIds: new Set() };

describe("monthly reconciliation steps (#1644)", () => {
  describe("inAccountTypes", () => {
    it("treats a missing account type as cash", () => {
      expect(steps.inAccountTypes(["cash"], undefined)).to.be.true;
      expect(steps.inAccountTypes(["credit"], null)).to.be.false;
      expect(steps.inAccountTypes(["credit"], "credit")).to.be.true;
    });
  });

  describe("forecastsInScope", () => {
    it("keeps income then expenses in the chosen account types", () => {
      const monthly = {
        income: { items: [forecast({ id: 1, account_type: "cash" }), forecast({ id: 2, account_type: "investment" })] },
        expenses: { items: [forecast({ id: 3 }), forecast({ id: 4, account_type: "credit" })] },
      };
      expect(steps.forecastsInScope(monthly, ["cash", "credit"]).map((f) => f.id)).to.deep.equal([1, 3, 4]);
    });
  });

  describe("splitTransfers", () => {
    it("keeps transfer legs out of reconciliation and summarizes them", () => {
      const legs = steps.splitTransfers([
        transaction({ id: 1 }),
        transaction({ id: 2, transfer_id: 7, transfer_other_account: "Savings", transfer_auto_paired: 1 }),
      ]);
      expect(legs.transactions.map((t) => t.id)).to.deep.equal([1]);
      expect(legs.transferTransactions).to.deep.equal([
        { transaction_id: 2, date: `${MONTH}-05`, account: "Checking", description: "Shop", amount: -90, other_account: "Savings", auto_paired: true },
      ]);
    });
  });

  describe("forecastOccurrences", () => {
    it("lists the month's own occurrences, then ones delayed in", () => {
      const occurrences = steps.forecastOccurrences(MONTH, [forecast({ id: 1 })], [
        { item: forecast({ id: 2 }), delay: { from_month: "2026-02" } },
      ]);
      expect(occurrences.map((o) => [o.forecast.id, o.occurrenceMonth, o.delayedFrom])).to.deep.equal([
        [1, MONTH, undefined],
        [2, "2026-02", "2026-02"],
      ]);
    });
  });

  describe("withForecastMatch", () => {
    it("adds the match, its variance and the occurrence's status", () => {
      const own = { forecast: forecast(), occurrenceMonth: MONTH, delayedFrom: undefined };
      const row = steps.withForecastMatch(own, { transaction: transaction(), matchId: 5, matchType: "manual" }, {
        reviewedKeys: new Set([occurrenceKey(1, MONTH)]),
        delayedTo: new Map([[1, "2026-04"]]),
        cancelledIds: new Set([1]),
      });
      expect(row).to.include({ forecast_id: 1, match_id: 5, transaction_id: 10, actual_amount: -90, variance: 10, variance_percent: 10, is_matched: true, delayed_to: "2026-04", cancelled: true });
    });

    it("gives a delayed-in occurrence no delay or cancellation of its own", () => {
      const delayed = { forecast: forecast(), occurrenceMonth: "2026-02", delayedFrom: "2026-02" };
      const row = steps.withForecastMatch(delayed, undefined, { ...noStatus, delayedTo: new Map([[1, "2026-04"]]), cancelledIds: new Set([1]) });
      expect(row).to.include({ is_matched: false, delayed_from: "2026-02", delayed_to: undefined, cancelled: undefined, variance: undefined });
    });
  });

  describe("withTransactionMatch", () => {
    it("adds the matched forecast and its variance", () => {
      const row = steps.withTransactionMatch(transaction({ reviewed: 1 }), { forecast: forecast(), matchId: 5, matchType: "suggested", matchConfidence: 80, forecastMonth: "2026-02" });
      expect(row).to.include({ transaction_id: 10, forecast_id: 1, forecasted_amount: -100, match_type: "suggested", match_confidence: 80, matched_forecast_month: "2026-02", variance: 10, variance_percent: 10, is_matched: true, reviewed: true, history: false });
    });
  });

  describe("markCoveredByCategoryForecasts", () => {
    it("marks transactions a category forecast covers as matched, in place", () => {
      const rows = [steps.withTransactionMatch(transaction({ id: 1 })), steps.withTransactionMatch(transaction({ id: 2 }))];
      steps.markCoveredByCategoryForecasts(rows, [{ transactions: [{ transaction_id: 2 }] }]);
      expect(rows.map((r) => r.is_matched)).to.deep.equal([false, true]);
    });
  });

  describe("summarize", () => {
    it("totals plan and actuals by flow and counts matches", () => {
      const income = new Set(["Salary"]);
      const forecasts = [
        steps.withForecastMatch({ forecast: forecast({ id: 1, category: "Salary", amount: 1000 }), occurrenceMonth: MONTH }, undefined, noStatus),
        steps.withForecastMatch({ forecast: forecast({ id: 2 }), occurrenceMonth: MONTH }, { transaction: transaction(), matchId: 5, matchType: "manual" }, noStatus),
      ];
      const transactions = [
        steps.withTransactionMatch(transaction({ id: 10 }), { forecast: forecast({ id: 2 }), matchId: 5, matchType: "manual" }),
        steps.withTransactionMatch(transaction({ id: 11, category: "Salary", amount: 1200 })),
      ];
      const summary = steps.summarize(MONTH, forecasts, transactions, income);
      expect(summary).to.include({
        total_forecasted_income: 1000,
        total_actual_income: 1200,
        income_variance: 200,
        income_variance_percent: 20,
        total_forecasted_expenses: -100,
        total_actual_expenses: -90,
        expenses_variance: 10,
        expenses_variance_percent: 10,
        net_forecasted: 900,
        net_actual: 1110,
        net_variance: 210,
        matched_forecast_items: 1,
        total_forecast_items: 2,
        matched_transactions: 1,
        total_transactions: 2,
        match_rate: 50,
        uncategorized_income: 0,
      });
    });
  });

  describe("needsReview", () => {
    it("splits unmatched rows into open and reviewed, with category paths", () => {
      const forecasts = [
        steps.withForecastMatch({ forecast: forecast({ id: 1 }), occurrenceMonth: MONTH }, undefined, noStatus),
        steps.withForecastMatch({ forecast: forecast({ id: 2 }), occurrenceMonth: MONTH }, undefined, { ...noStatus, reviewedKeys: new Set([occurrenceKey(2, MONTH)]) }),
        steps.withForecastMatch({ forecast: forecast({ id: 3, forecast_type: "category" }), occurrenceMonth: MONTH }, undefined, noStatus),
      ];
      const transactions = [steps.withTransactionMatch(transaction({ id: 10 })), steps.withTransactionMatch(transaction({ id: 11, history: 1 }))];
      const review = steps.needsReview(forecasts, transactions, new Map([["Groceries", "Expenses > Groceries"]]));
      expect(review.unmatched_forecasts.map((f) => [f.forecast_id, f.category_path])).to.deep.equal([[1, "Expenses > Groceries"]]);
      expect(review.reviewed_forecasts.map((f) => f.forecast_id)).to.deep.equal([2]);
      expect(review.unmatched_transactions.map((t) => t.transaction_id)).to.deep.equal([10]);
      expect(review.reviewed_transactions).to.deep.equal([]);
    });

    it("counts an auto-reconcile account's open rows as reviewed, where plan payments and the plan gap read them (#2686)", () => {
      const transactions = [
        steps.withTransactionMatch(transaction({ id: 10 })),
        steps.withTransactionMatch(transaction({ id: 11, account: "401k", account_auto_reconcile: 1 })),
        steps.withTransactionMatch(transaction({ id: 12, account: "401k", account_auto_reconcile: 1, reviewed: true })),
        steps.withTransactionMatch(transaction({ id: 13, account: "401k", account_auto_reconcile: 1, history: 1 })),
      ];
      const review = steps.needsReview([], transactions, new Map());
      expect(review.unmatched_transactions.map((t) => t.transaction_id)).to.deep.equal([10]);
      expect(review.reviewed_transactions.map((t) => t.transaction_id)).to.deep.equal([11, 12]);
    });

    it("lists an accepted off-amount line under Reviewed with its match, so its review can be undone (#1481)", () => {
      const reviewed = { ...noStatus, reviewedKeys: new Set([occurrenceKey(4, MONTH)]) };
      const match = { transaction: transaction({ amount: -138 }), matchId: 6, matchType: "manual" };
      const forecasts = [
        steps.withForecastMatch({ forecast: forecast({ id: 4 }), occurrenceMonth: MONTH }, match, reviewed),
        steps.withForecastMatch({ forecast: forecast({ id: 5 }), occurrenceMonth: MONTH }, match, noStatus),
      ];
      const review = steps.needsReview(forecasts, [], new Map());
      expect(review.reviewed_forecasts.map((f) => [f.forecast_id, f.is_matched])).to.deep.equal([[4, true]]);
      expect(review.unmatched_forecasts).to.deep.equal([]);
    });

    it("keeps a delayed-out or cancelled occurrence off Reviewed even when reviewed", () => {
      const status = { ...noStatus, reviewedKeys: new Set([occurrenceKey(1, MONTH)]), cancelledIds: new Set([1]) };
      const forecasts = [steps.withForecastMatch({ forecast: forecast({ id: 1 }), occurrenceMonth: MONTH }, undefined, status)];
      expect(steps.needsReview(forecasts, [], new Map()).reviewed_forecasts).to.deep.equal([]);
    });
  });

  describe("row facts for the shared row (#1481)", () => {
    it("carries the matched transaction's account on the plan line", () => {
      const row = steps.withForecastMatch({ forecast: forecast(), occurrenceMonth: MONTH }, { transaction: transaction(), matchId: 5, matchType: "manual" }, noStatus);
      expect(row.transaction_account).to.equal("Checking");
    });

    it("carries who set the transaction's category", () => {
      expect(steps.withTransactionMatch(transaction({ category_source: "rule" })).category_source).to.equal("rule");
    });
  });
});
