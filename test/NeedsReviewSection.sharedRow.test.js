/**
 * #1300 / #2046: Days › Needs Review lists its plan lines and transactions on the shared row
 * (docs/TRANSACTION_ROW_SPEC.md, slice 2), one markup at every width.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateNeedsReviewSection } = require("../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-11";
const LONG = "AMAZON MKTPLACE PMTS AMZN.COM/BILL WA ORDER 112-5550199-7731122 HOUSEHOLD SUPPLIES";

const txn = (overrides = {}) => ({
  transaction_id: 11,
  date: "2026-11-05",
  account: "Visa <Gold>",
  account_type: "credit",
  description: LONG,
  amount: -42.5,
  category: "Shopping",
  is_matched: false,
  reviewed: false,
  ...overrides,
});

const forecast = (overrides = {}) => ({
  forecast_id: 7,
  category: "Rent",
  forecasted_amount: -1200,
  frequency: "monthly",
  account_type: "cash",
  is_matched: false,
  ...overrides,
});

const render = (forecasts, transactions, suggestions = [], pastCharges = new Map()) =>
  new JSDOM(generateNeedsReviewSection(forecasts, transactions, MONTH, suggestions, undefined, { pastCharges }))
    .window.document;

describe("NeedsReviewSection on the shared row (#1300, #2046)", () => {
  it("lists every unmatched transaction and plan line as a Needs Review row, no table", () => {
    const doc = render([forecast()], [txn(), txn({ transaction_id: 12, category: "Dining" })]);
    const rows = [...doc.querySelectorAll('[data-testid="txn-row"]')];

    expect(rows.map((r) => [r.dataset.kind, r.dataset.surface])).to.have.deep.members([
      ["plan", "needs-review"],
      ["bank", "needs-review"],
      ["bank", "needs-review"],
    ]);
    expect(doc.querySelectorAll("tr.unmatched-transaction-row, tr.unmatched-forecast-row")).to.have.length(0);
    rows.forEach((r) => expect(r.closest('[data-controller="transaction-row"]')).to.not.equal(null));
  });

  it("shows the whole description and the escaped account on a transaction row", () => {
    const row = render([], [txn()]).querySelector('[data-kind="bank"]');

    expect(row.querySelector(".txn-row-desc").textContent.trim()).to.equal(LONG);
    expect(row.querySelector('[data-fact="account"]').textContent).to.include("Visa <Gold> · Credit");
  });

  it("lists transactions with no plan item in one group, a list per category (#2338, #2557)", () => {
    const doc = render([], [txn(), txn({ transaction_id: 12, category: "Dining" })]);
    const group = doc.querySelector('[data-testid="review-group-no-plan"]');

    expect([...group.querySelectorAll('[data-testid="txn-row"]')].map((r) => r.dataset.transactionId)).to.have.members(["11", "12"]);
    expect([...group.querySelectorAll("ul")].map((ul) => ul.getAttribute("aria-label"))).to.have.members([txn().category, "Dining"]);
  });

  it("gives a plan line its top match and past charges", () => {
    const doc = render(
      [forecast()],
      [],
      [
        {
          forecast_item_id: 7,
          transaction_id: 90,
          confidence: 88,
          reason: "same amount",
          forecast_category: "Rent",
          forecast_amount: -1200,
          transaction_date: "2026-11-01",
          transaction_description: "LANDLORD LLC RENT NOVEMBER",
          transaction_amount: -1200,
          amount_difference: 0,
        },
      ],
      new Map([[7, [{ date: "2026-10-01", description: "LANDLORD LLC", amount: -1200 }]]]),
    );
    const row = doc.querySelector('[data-kind="plan"]');

    expect(row.querySelector('[data-testid="txn-row-match"]').textContent).to.include("LANDLORD LLC RENT NOVEMBER");
    expect(row.querySelector('[data-action="confirm-inline-match"]').dataset.transactionId).to.equal("90");
    expect(row.querySelector('[data-testid="past-charges"]')).to.not.equal(null);
  });
});
