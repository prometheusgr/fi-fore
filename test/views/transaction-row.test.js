/**
 * #1481: the shared transaction row (docs/TRANSACTION_ROW_SPEC.md), first used by Days › Show reviewed.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  renderBankRow,
  renderPlanRow,
  reviewedHowWords,
} = require("../../dist/views/components/TransactionRow");

const MONTH = "2026-11";
const LONG = "WHOLE FOODS MARKET #1523 SAN DIEGO CA 92101 PURCHASE AUTHORIZED ON 11/03 CARD 4421";

const bank = (overrides = {}) => ({
  transaction_id: 7,
  date: "2026-11-03",
  account: "Chase Checking",
  account_type: "cash",
  description: LONG,
  amount: -84.12,
  category: "Groceries",
  is_matched: false,
  reviewed: true,
  ...overrides,
});

const plan = (overrides = {}) => ({
  forecast_id: 3,
  category: "Gym",
  notes: "Monthly <fee>",
  forecasted_amount: -50,
  frequency: "monthly",
  account_type: "credit",
  is_matched: false,
  reviewed: true,
  ...overrides,
});

const row = (html) => new JSDOM(`<ul>${html}</ul>`).window.document.querySelector('[data-testid="txn-row"]');
const text = (el) => el.textContent.replace(/\s+/g, " ").trim();

describe("Shared transaction row (#1481)", () => {
  describe("bank row on Reviewed", () => {
    it("identifies itself as a bank row for its transaction", () => {
      const el = row(renderBankRow(bank(), { surface: "reviewed", month: MONTH }));

      expect(el.dataset.kind).to.equal("bank");
      expect(el.dataset.transactionId).to.equal("7");
      expect(el.dataset.surface).to.equal("reviewed");
      expect(el.dataset.month).to.equal(MONTH);
    });

    it("shows the full description, never cut, and the amount", () => {
      const el = row(renderBankRow(bank(), { surface: "reviewed", month: MONTH }));

      expect(text(el.querySelector(".txn-row-desc"))).to.equal(LONG);
      expect(text(el.querySelector(".txn-row-amount"))).to.equal("-$84.12");
    });

    it("puts date, account with its type, category and bucket on the facts line, each a labelled chip", () => {
      const facts = row(renderBankRow(bank(), { surface: "reviewed", month: MONTH })).querySelector(
        '[data-testid="txn-row-facts"]',
      );
      const chips = [...facts.querySelectorAll(".txn-row-chip")].map((chip) => chip.dataset.fact);

      expect(chips).to.deep.equal(["date", "account", "category", "bucket"]);
      expect(text(facts.querySelector('[data-fact="date"]'))).to.equal("Date: Nov 3");
      expect(text(facts.querySelector('[data-fact="account"]'))).to.equal("Account: Chase Checking · Cash");
      expect(text(facts.querySelector('[data-fact="category"] .txn-row-value'))).to.equal("Groceries");
    });

    it("keeps the category pencil inside its chip, named for the row", () => {
      const chip = row(renderBankRow(bank({ description: "Corner <Shop>" }), { surface: "reviewed", month: MONTH }))
        .querySelector('[data-fact="category"]');
      const pencil = chip.querySelector('[data-testid="transaction-category-button"]');

      expect(pencil.tagName).to.equal("BUTTON");
      expect(pencil.getAttribute("type")).to.equal("button");
      expect(pencil.dataset.action).to.equal("txn-row-edit");
      expect(pencil.dataset.field).to.equal("category");
      expect(pencil.getAttribute("aria-label")).to.equal("Change category of Corner <Shop>");
    });

    it("says what the import called it and when a rule set it", () => {
      const chip = row(
        renderBankRow(bank({ original_category: "Shopping", category_source: "rule" }), {
          surface: "reviewed",
          month: MONTH,
        }),
      ).querySelector('[data-fact="category"]');

      expect(chip.querySelector('[data-testid="rule-badge"]')).to.not.equal(null);
      expect(text(chip)).to.include("was: Shopping");
    });

    it("has no 'was' when the import left it Uncategorized", () => {
      const chip = row(renderBankRow(bank({ original_category: "Uncategorized" }), { surface: "reviewed", month: MONTH }))
        .querySelector('[data-fact="category"]');

      expect(text(chip)).to.not.include("was:");
    });

    it("has no 'was' when the category is the imported one", () => {
      const chip = row(renderBankRow(bank({ original_category: "Groceries" }), { surface: "reviewed", month: MONTH }))
        .querySelector('[data-fact="category"]');

      expect(text(chip)).to.not.include("was:");
    });

    it("says on the state line that it has no plan item and was marked reviewed", () => {
      const state = row(renderBankRow(bank(), { surface: "reviewed", month: MONTH })).querySelector(
        '[data-testid="txn-row-state"]',
      );

      expect(text(state.querySelector('[data-testid="txn-row-match"]'))).to.equal("No plan item");
      expect(text(state.querySelector('[data-testid="txn-row-reviewed-how"]'))).to.equal("Marked reviewed");
    });

    it("keeps Return to Needs Review as its one action, a quiet button, no inline handler", () => {
      const el = row(renderBankRow(bank(), { surface: "reviewed", month: MONTH }));
      const button = el.querySelector('[data-action="unmark-reviewed"]');

      expect(text(button)).to.equal("Return to Needs Review");
      expect(button.dataset.transactionId).to.equal("7");
      expect(button.dataset.month).to.equal(MONTH);
      expect(button.classList.contains("btn-secondary")).to.equal(true);
      expect(el.querySelector(".btn-primary")).to.equal(null);
      expect(el.outerHTML).to.not.match(/\son[a-z]+=/);
    });

    it("says a Skip Needs Review account's row is reviewed by its account, with nothing to return (#2686)", () => {
      for (const reviewed of [false, true]) {
        const el = row(renderBankRow(bank({ reviewed, account_auto_reconcile: true }), { surface: "reviewed", month: MONTH }));

        expect(text(el.querySelector('[data-testid="txn-row-reviewed-how"]'))).to.equal("Its account skips Needs Review");
        expect(el.querySelector('[data-action="unmark-reviewed"]')).to.equal(null);
      }
    });

    it("escapes the imported text", () => {
      const el = row(
        renderBankRow(bank({ description: "<b>Shop</b>", account: "<i>Acct</i>" }), { surface: "reviewed", month: MONTH }),
      );

      expect(el.querySelector("b, i")).to.equal(null);
      expect(text(el)).to.include("<b>Shop</b>");
    });

    it("omits the account chip when the row has no account", () => {
      const el = row(renderBankRow(bank({ account: "", account_type: undefined }), { surface: "reviewed", month: MONTH }));

      expect(el.querySelector('[data-fact="account"]') === null).to.equal(true);
    });
  });

  describe("plan line on Reviewed", () => {
    it("identifies itself as a plan line for its occurrence", () => {
      const el = row(renderPlanRow(plan({ delayed_from: "2026-10" }), { surface: "reviewed", month: MONTH }));

      expect(el.dataset.kind).to.equal("plan");
      expect(el.dataset.forecastId).to.equal("3");
      expect(el.dataset.occurrenceMonth).to.equal("2026-10");
    });

    it("labels itself with its notes, the category muted under them, and a planned amount", () => {
      const el = row(renderPlanRow(plan(), { surface: "reviewed", month: MONTH }));

      expect(text(el.querySelector(".txn-row-desc > .txn-row-name"))).to.equal("Monthly <fee>");
      expect(text(el.querySelector(".txn-row-desc .row-category"))).to.equal("Gym");
      const amount = el.querySelector(".txn-row-amount");
      expect(text(amount)).to.equal("-$50.00");
      expect(amount.classList.contains("is-forecast")).to.equal(true);
    });

    it("puts frequency and account type on the facts line", () => {
      const facts = row(renderPlanRow(plan(), { surface: "reviewed", month: MONTH })).querySelector(
        '[data-testid="txn-row-facts"]',
      );

      expect([...facts.querySelectorAll(".txn-row-chip")].map((c) => c.dataset.fact)).to.deep.equal([
        "frequency",
        "account",
      ]);
      expect(text(facts.querySelector('[data-fact="account"]'))).to.equal("Account: Credit");
    });

    it("says there is no match when it has none", () => {
      const el = row(renderPlanRow(plan(), { surface: "reviewed", month: MONTH }));

      expect(text(el.querySelector('[data-testid="txn-row-match"]'))).to.equal("No match");
      expect(text(el.querySelector('[data-testid="txn-row-reviewed-how"]'))).to.equal("Marked reviewed");
    });

    it("names its matched transaction: date, description, amount and account", () => {
      const el = row(
        renderPlanRow(
          plan({
            is_matched: true,
            transaction_id: 41,
            transaction_date: "2026-11-04",
            transaction_description: "CITY GYM <LLC>",
            transaction_account: "Visa",
            actual_amount: -88,
            variance: -38,
          }),
          { surface: "reviewed", month: MONTH },
        ),
      );

      expect(text(el.querySelector('[data-testid="txn-row-match"]'))).to.equal(
        "Matched to Nov 4 · CITY GYM <LLC> · -$88.00 · Visa",
      );
      expect(text(el.querySelector('[data-testid="txn-row-reviewed-how"]'))).to.equal(
        "Matched, accepted $38.00 above plan",
      );
    });

    it("keeps Return to Needs Review for its occurrence", () => {
      const button = row(renderPlanRow(plan({ delayed_from: "2026-10" }), { surface: "reviewed", month: MONTH }))
        .querySelector('[data-action="unmark-reviewed"]');

      expect({ ...button.dataset }).to.deep.equal({
        action: "unmark-reviewed",
        forecastId: "3",
        occurrenceMonth: "2026-10",
        month: MONTH,
      });
    });

    it("has no pencil yet: plan-line edits are #2049", () => {
      const el = row(renderPlanRow(plan(), { surface: "reviewed", month: MONTH }));

      expect(el.querySelector('[data-action="txn-row-edit"]')).to.equal(null);
    });
  });

  describe("reviewedHowWords", () => {
    it("reads 'Marked reviewed' for a reviewed row with no match", () => {
      expect(reviewedHowWords({ is_matched: false })).to.equal("Marked reviewed");
    });

    it("reads 'Matched' for a matched bank row", () => {
      expect(reviewedHowWords({ is_matched: true, amount: -10 })).to.equal("Matched");
    });

    it("reads an accepted plan line's gap above plan, by size", () => {
      expect(reviewedHowWords({ is_matched: true, forecasted_amount: -90, actual_amount: -128 })).to.equal(
        "Matched, accepted $38.00 above plan",
      );
    });

    it("reads an accepted plan line's gap below plan", () => {
      expect(reviewedHowWords({ is_matched: true, forecasted_amount: -90, actual_amount: -80.5 })).to.equal(
        "Matched, accepted $9.50 below plan",
      );
    });

    it("reads income above plan the same way", () => {
      expect(reviewedHowWords({ is_matched: true, forecasted_amount: 1000, actual_amount: 1100 })).to.equal(
        "Matched, accepted $100.00 above plan",
      );
    });

    it("reads 'Matched' for a plan line matched at its planned amount", () => {
      expect(reviewedHowWords({ is_matched: true, forecasted_amount: -90, actual_amount: -90 })).to.equal("Matched");
    });

    it("says a delayed-in line came from its month first", () => {
      expect(reviewedHowWords({ is_matched: false, delayed_from: "2026-10" })).to.equal(
        "Delayed in from Oct 2026 · Marked reviewed",
      );
    });
  });
});
