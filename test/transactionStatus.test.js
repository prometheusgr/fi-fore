const { expect } = require("chai");
const { transactionStatuses } = require("../dist/services/transactionStatus");

const forecast = (id, extra = {}) => ({
  forecast_id: id, category: "Streaming", forecasted_amount: -22.99, frequency: "monthly", notes: `Plan ${id}`,
  is_matched: false, ...extra,
});
const txn = (id, extra = {}) => ({
  transaction_id: id, date: "2026-12-10", account: "Chase Sapphire", description: `T${id}`, amount: -22.99,
  category: "Streaming", is_matched: false, ...extra,
});
const suggestion = (forecastId, transactionId, confidence = 95) => ({
  forecast_item_id: forecastId, transaction_id: transactionId, confidence, reason: "match",
  forecast_category: "Streaming", forecast_amount: -22.99, transaction_date: "2026-12-10",
  transaction_description: `T${transactionId}`, transaction_amount: -22.99, amount_difference: 0,
});
const leg = (id, account, amount) => ({ transaction_id: id, date: "2026-12-08", account, description: `T${id}`, amount });

function statuses(reconciliation, suggestions = [], planNames = new Map()) {
  return transactionStatuses({
    reconciliation: {
      forecast_items: [], transactions: [], unmatched_forecasts: [], unmatched_transactions: [],
      reviewed_transactions: [], transfer_transactions: [], transfer_suggestions: [],
      category_forecast_aggregations: [], ...reconciliation,
    },
    suggestions,
    planNames,
  });
}

describe("transactionStatuses: a bank row's status in Days' terms (#2428)", () => {
  it("names the plan item a matched transaction is matched to, by its notes", () => {
    const matched = txn(1, { is_matched: true, match_id: 7, forecast_id: 3 });
    const s = statuses({ transactions: [matched], forecast_items: [forecast(3, { notes: "Home loan", is_matched: true })] });
    expect(s.get(1)).to.deep.equal({ kind: "matched", plan: "Home loan", matchId: 7 });
  });

  it("names another month's plan item from the names it is given, else its category", () => {
    const s = statuses(
      { transactions: [txn(1, { is_matched: true, match_id: 7, forecast_id: 9 }), txn(2, { is_matched: true, match_id: 8, forecast_id: 10 })] },
      [],
      new Map([[9, "Car insurance"]]),
    );
    expect(s.get(1).plan).to.equal("Car insurance");
    expect(s.get(2).plan).to.equal("Streaming");
  });

  it("says which budget covers a transaction a category budget counts", () => {
    const covered = txn(1, { is_matched: true, category: "Groceries" });
    const budget = forecast(4, { forecast_type: "category", category: "Groceries", notes: "" });
    const s = statuses({ transactions: [covered], category_forecast_aggregations: [{ forecast: budget, transactions: [covered] }] });
    expect(s.get(1)).to.deep.equal({ kind: "budget", budget: "Groceries" });
  });

  it("marks a transfer leg with the other account and its direction", () => {
    const s = statuses({
      transfer_transactions: [
        { transaction_id: 1, date: "2026-12-02", account: "Checking", description: "To savings", amount: -400, other_account: "Rainy Day", auto_paired: true },
        { transaction_id: 2, date: "2026-12-02", account: "Rainy Day", description: "From checking", amount: 400, other_account: "Checking" },
      ],
    });
    expect(s.get(1)).to.deep.equal({ kind: "transfer", direction: "to", otherAccount: "Rainy Day", autoPaired: true });
    expect(s.get(2)).to.deep.equal({ kind: "transfer", direction: "from", otherAccount: "Checking", autoPaired: false });
  });

  it("splits Needs review the way Days groups it: suggested match, looks like a transfer, no plan item", () => {
    const s = statuses(
      {
        unmatched_forecasts: [forecast(1, { notes: "Streaming" })],
        unmatched_transactions: [txn(11), txn(12, { account: "Checking", amount: -277.91 }), txn(13, { amount: 277.91 }), txn(14)],
        transfer_suggestions: [{ out: leg(12, "Checking", -277.91), into: leg(13, "Chase Sapphire", 277.91), unambiguous: true }],
      },
      [suggestion(1, 11)],
    );
    expect(s.get(11)).to.deep.equal({ kind: "suggested", plan: "Streaming", forecastId: 1, delayedFrom: undefined });
    expect(s.get(12)).to.deep.equal({ kind: "transfer-suggested", direction: "to", otherAccount: "Chase Sapphire", firstId: 12, secondId: 13 });
    expect(s.get(13)).to.deep.equal({ kind: "transfer-suggested", direction: "from", otherAccount: "Checking", firstId: 12, secondId: 13 });
    expect(s.get(14)).to.deep.equal({ kind: "needs-review" });
  });

  it("reads a reviewed transaction with no plan item, or one imported as history, as not in the plan", () => {
    const history = txn(2, { history: true });
    const s = statuses({ transactions: [txn(1, { reviewed: true }), history], reviewed_transactions: [txn(1, { reviewed: true })] });
    expect(s.get(1)).to.deep.equal({ kind: "not-in-plan", reviewed: true });
    expect(s.get(2)).to.deep.equal({ kind: "not-in-plan", reviewed: false });
  });

  it("reads a Skip Needs Review account's row as reviewed by its account (#2686)", () => {
    const skipped = txn(1, { account_auto_reconcile: true });
    const s = statuses({ transactions: [skipped], reviewed_transactions: [skipped] });
    expect(s.get(1)).to.deep.equal({ kind: "not-in-plan", reviewed: true, skipsReview: true });
  });
});
