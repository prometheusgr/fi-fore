const { expect } = require("chai");
const { groupNeedsReview, countNeedsReviewGroups } = require("../dist/services/needsReviewGroups");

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
const pair = (outId, intoId) => ({ out: leg(outId, "Checking", -277.91), into: leg(intoId, "Chase Sapphire", 277.91), unambiguous: true });
const offAmount = (forecastId) => ({ kind: "off-amount", label: "Fuel", amount: -96.12, forecastId, difference: 36.12 });

function group(input) {
  return groupNeedsReview({
    forecasts: [], transactions: [], suggestions: [], transferSuggestions: [], offAmount: [], ...input,
  });
}

const ids = (rows) => rows.map((r) => r.transaction.transaction_id);

describe("groupNeedsReview: what fi-fore thinks happened (#2338)", () => {
  it("puts a listed transaction that is a plan item's top match under Match suggested, with that plan item", () => {
    const g = group({ forecasts: [forecast(1)], transactions: [txn(11)], suggestions: [suggestion(1, 11)] });
    expect(ids(g.suggested)).to.deep.equal([11]);
    expect(g.suggested[0].forecast.forecast_id).to.equal(1);
    expect(g.suggested[0].suggestion.transaction_id).to.equal(11);
    expect(g.planItems).to.deep.equal([]);
    expect(g.noPlan).to.deep.equal([]);
  });

  it("gives a transaction two plan items want to the more confident one; the other stays a plan item", () => {
    const g = group({
      forecasts: [forecast(1), forecast(2)],
      transactions: [txn(11)],
      suggestions: [suggestion(2, 11, 97), suggestion(1, 11, 80)],
    });
    expect(g.suggested.map((r) => r.forecast.forecast_id)).to.deep.equal([2]);
    expect(g.planItems.map((f) => f.forecast_id)).to.deep.equal([1]);
  });

  it("keeps a plan item whose top match is not listed, and ignores suggestions under the floor", () => {
    const g = group({
      forecasts: [forecast(1), forecast(2)],
      transactions: [txn(12)],
      suggestions: [suggestion(1, 99), suggestion(2, 12, 40)],
    });
    expect(g.suggested).to.deep.equal([]);
    expect(g.planItems.map((f) => f.forecast_id)).to.deep.equal([1, 2]);
    expect(g.noPlan.map((t) => t.transaction_id)).to.deep.equal([12]);
  });

  it("folds both listed legs of a suggested transfer into one row led by the outgoing leg", () => {
    const g = group({ transactions: [txn(21, { amount: 277.91 }), txn(20)], transferSuggestions: [pair(20, 21)] });
    expect(ids(g.transfers)).to.deep.equal([20]);
    expect(g.transfers[0].direction).to.equal("out");
    expect(g.transfers[0].pair.into.transaction_id).to.equal(21);
    expect(g.noPlan).to.deep.equal([]);
  });

  it("leads with the incoming leg when only it is listed, and drops a pair with no listed leg", () => {
    const g = group({ transactions: [txn(21)], transferSuggestions: [pair(20, 21), pair(30, 31)] });
    expect(ids(g.transfers)).to.deep.equal([21]);
    expect(g.transfers[0].direction).to.equal("into");
  });

  it("puts every other listed transaction under No plan item yet and keeps off-amount charges as given", () => {
    const g = group({ transactions: [txn(31), txn(32)], offAmount: [offAmount(5)] });
    expect(g.noPlan.map((t) => t.transaction_id)).to.deep.equal([31, 32]);
    expect(g.offAmount.map((s) => s.forecastId)).to.deep.equal([5]);
  });

  it("places each transaction in exactly one group, Match suggested first", () => {
    const g = group({
      forecasts: [forecast(1)],
      transactions: [txn(20), txn(21), txn(40)],
      suggestions: [suggestion(1, 20)],
      transferSuggestions: [pair(20, 21)],
    });
    expect(ids(g.suggested)).to.deep.equal([20]);
    expect(ids(g.transfers)).to.deep.equal([21]);
    expect(g.noPlan.map((t) => t.transaction_id)).to.deep.equal([40]);
  });

  it("counts one decision per row", () => {
    const g = group({
      forecasts: [forecast(1), forecast(2)],
      transactions: [txn(11), txn(20), txn(21), txn(40)],
      suggestions: [suggestion(1, 11)],
      transferSuggestions: [pair(20, 21)],
      offAmount: [offAmount(5)],
    });
    expect(countNeedsReviewGroups(g)).to.equal(5);
  });
});
