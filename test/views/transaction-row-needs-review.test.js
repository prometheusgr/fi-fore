/**
 * #1300 / #2046: Days › Needs Review on the shared transaction row (docs/TRANSACTION_ROW_SPEC.md, slice 2):
 * account and full description always visible, bucket editable, actions as text buttons at rest.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  renderBankRow,
  renderPlanRow,
  renderRowPicker,
} = require("../../dist/views/components/TransactionRow");

const MONTH = "2026-11";
const LONG = "WHOLE FOODS MARKET #1523 SAN DIEGO CA 92101 PURCHASE AUTHORIZED ON 11/03 CARD 4421";
const NEEDS_REVIEW = { surface: "needs-review", month: MONTH };

const bank = (overrides = {}) => ({
  transaction_id: 7,
  date: "2026-11-03",
  account: "Chase Checking",
  account_type: "cash",
  description: LONG,
  amount: -84.12,
  category: "Groceries",
  is_matched: false,
  reviewed: false,
  effective_rule_category_id: 2,
  effective_rule_category_name: "Needs",
  ...overrides,
});

const plan = (overrides = {}) => ({
  forecast_id: 3,
  category: "Gym",
  notes: "Monthly fee",
  forecasted_amount: -50,
  frequency: "monthly",
  account_type: "credit",
  is_matched: false,
  reviewed: false,
  ...overrides,
});

const suggestion = (overrides = {}) => ({
  forecast_item_id: 3,
  transaction_id: 41,
  confidence: 92,
  reason: "Same category and similar amount",
  forecast_category: "Gym",
  forecast_amount: -50,
  transaction_date: "2026-11-04",
  transaction_description: "PURE GYM MEMBERSHIP NOVEMBER DIRECT DEBIT REF 55120001",
  transaction_amount: -49.5,
  amount_difference: 0.5,
  ...overrides,
});

const row = (html) => new JSDOM(`<ul>${html}</ul>`).window.document.querySelector('[data-testid="txn-row"]');
const text = (el) => el.textContent.replace(/\s+/g, " ").trim();
const buttons = (el) => [...el.querySelectorAll(".txn-row-actions button, .txn-row-actions summary")];

describe("Shared transaction row on Needs Review (#1300, #2046)", () => {
  describe("bank row", () => {
    it("shows the full description, never cut, and the account with its type", () => {
      const el = row(renderBankRow(bank(), NEEDS_REVIEW));

      expect(text(el.querySelector(".txn-row-desc"))).to.equal(LONG);
      expect(el.textContent).to.not.include("...");
      expect(text(el.querySelector('[data-fact="account"]'))).to.equal("Account: Chase Checking · Cash");
      expect(el.dataset.surface).to.equal("needs-review");
    });

    it("has a selection checkbox in its gutter, named for the row", () => {
      const box = row(renderBankRow(bank({ description: "Corner Shop" }), NEEDS_REVIEW)).querySelector(
        ".txn-row-gutter input[type=checkbox]",
      );

      expect(box.classList.contains("transaction-checkbox")).to.equal(true);
      expect(box.dataset.transactionId).to.equal("7");
      expect(box.getAttribute("aria-label")).to.equal("Select Corner Shop");
    });

    it("puts date, account, category and bucket on the facts line", () => {
      const facts = row(renderBankRow(bank(), NEEDS_REVIEW)).querySelector('[data-testid="txn-row-facts"]');

      expect([...facts.querySelectorAll(".txn-row-chip")].map((c) => c.dataset.fact)).to.deep.equal([
        "date",
        "account",
        "category",
        "bucket",
      ]);
    });

    it("ends the facts line with the charge's note, escaped, once it has one (#2689)", () => {
      const facts = row(renderBankRow(bank({ notes: "Asked <pat>@example.com on 2026-12-22" }), NEEDS_REVIEW)).querySelector('[data-testid="txn-row-facts"]');
      const note = facts.querySelector('[data-fact="note"]');

      expect([...facts.querySelectorAll(".txn-row-chip")].pop()).to.equal(note);
      expect(note.textContent).to.equal("Note: Asked <pat>@example.com on 2026-12-22");
      expect(note.querySelector("script, pat")).to.equal(null);
    });

    it("offers Find Match as its one primary button, then Create plan item, Mark as transfer, Ask about it and Mark as reviewed under Other (#2338, #2689)", () => {
      const el = row(renderBankRow(bank(), NEEDS_REVIEW));
      const names = buttons(el).map(text);

      expect(names).to.deep.equal(["Find Match", "Other ▾", "Create plan item", "Mark as transfer", "Ask about it", "Mark as reviewed"]);
      expect([...el.querySelectorAll('[role="menu"] [role="menuitem"]')].map(text)).to.deep.equal(names.slice(2));
      expect(el.querySelectorAll(".btn-primary")).to.have.length(1);
      expect(el.querySelector(".btn-primary").dataset.action).to.equal("open-match-modal");
      expect(el.querySelector('[data-action="mark-row-reviewed"]').dataset.transactionId).to.equal("7");
      expect(el.querySelector('[data-action="mark-row-reviewed"]').dataset.month).to.equal(MONTH);
    });

    it("has no Return button and no reviewed-how words", () => {
      const el = row(renderBankRow(bank(), NEEDS_REVIEW));

      expect(el.querySelector('[data-action="unmark-reviewed"]')).to.equal(null);
      expect(el.querySelector('[data-testid="txn-row-reviewed-how"]')).to.equal(null);
    });

    it("has no inline handlers", () => {
      expect(renderBankRow(bank(), NEEDS_REVIEW)).to.not.match(/\son[a-z]+=/);
    });
  });

  describe("bucket chip", () => {
    const bucketChip = (overrides) =>
      row(renderBankRow(bank(overrides), NEEDS_REVIEW)).querySelector('[data-fact="bucket"]');

    it("shows the effective bucket with a pencil named for the row", () => {
      const chip = bucketChip({ description: "Corner Shop" });
      const pencil = chip.querySelector('[data-testid="transaction-bucket-button"]');

      expect(text(chip.querySelector(".txn-row-value"))).to.equal("Needs");
      expect(pencil.dataset.action).to.equal("txn-row-edit");
      expect(pencil.dataset.field).to.equal("bucket");
      expect(pencil.getAttribute("aria-label")).to.equal("Change bucket of Corner Shop");
    });

    it("says Override, in words, when the transaction overrides its bucket", () => {
      const chip = bucketChip({ rule_category_override_id: 4, effective_rule_category_id: 4, effective_rule_category_name: "Wants" });

      expect(text(chip.querySelector(".txn-row-value"))).to.equal("Wants");
      expect(text(chip.querySelector(".txn-row-override"))).to.equal("Override");
    });

    it("carries its category, so a category-wide bucket edit can refresh every row of it (#2424)", () => {
      const el = row(renderBankRow(bank({ category: "Kids & <Toys>" }), NEEDS_REVIEW));

      expect(el.dataset.category).to.equal("Kids & <Toys>");
    });

    it("says assumed when fi-fore guessed the category's bucket (#2424)", () => {
      const chip = bucketChip({ effective_rule_category_source: "category", effective_rule_category_assumed: true });

      expect(text(chip.querySelector(".txn-row-value"))).to.equal("Needs");
      expect(text(chip.querySelector(".txn-row-bucket-source"))).to.equal("· assumed");
      expect(chip.querySelector(".txn-row-bucket-source").getAttribute("title")).to.include("fi-fore's default");
    });

    it("says from account when the account's default supplies the bucket (#2424)", () => {
      const chip = bucketChip({ effective_rule_category_source: "account", effective_rule_category_name: "Savings" });

      expect(text(chip.querySelector(".txn-row-bucket-source"))).to.equal("· from account");
    });

    it("adds nothing when the user chose the category's bucket (#2424)", () => {
      const chip = bucketChip({ effective_rule_category_source: "category", effective_rule_category_assumed: false });

      expect(chip.querySelector(".txn-row-bucket-source")).to.equal(null);
    });

    it("reads a muted 'No bucket' when none applies", () => {
      const chip = bucketChip({ effective_rule_category_id: undefined, effective_rule_category_name: undefined });

      expect(text(chip.querySelector(".txn-row-value"))).to.equal("No bucket");
      expect(chip.querySelector(".txn-row-value").classList.contains("is-unset")).to.equal(true);
    });

    it("shows on a Reviewed row too", () => {
      const el = row(renderBankRow(bank({ reviewed: true }), { surface: "reviewed", month: MONTH }));

      expect(text(el.querySelector('[data-fact="bucket"] .txn-row-value'))).to.equal("Needs");
    });
  });

  describe("plan line", () => {
    const planRow = (f, extras) => row(renderPlanRow(plan(f), NEEDS_REVIEW, extras));

    it("has a selection checkbox for its occurrence", () => {
      const box = planRow({ delayed_from: "2026-10" }).querySelector(".txn-row-gutter input[type=checkbox]");

      expect(box.classList.contains("forecast-checkbox")).to.equal(true);
      expect(box.dataset.forecastId).to.equal("3");
      expect(box.dataset.occurrenceMonth).to.equal("2026-10");
    });

    it("shows its account type on the facts line", () => {
      expect(text(planRow().querySelector('[data-fact="account"]'))).to.equal("Account: Credit");
    });

    it("says 'No match yet' and makes Find Match its primary when nothing is suggested", () => {
      const el = planRow();

      expect(text(el.querySelector('[data-testid="txn-row-match"]'))).to.equal("No match yet");
      expect(el.querySelectorAll(".btn-primary")).to.have.length(1);
      expect(el.querySelector(".btn-primary").dataset.action).to.equal("open-match-modal");
    });

    it("shows its top match in full with confidence, and Confirm as its one primary", () => {
      const el = planRow({}, { suggestion: suggestion(), suggested: true });
      const match = el.querySelector('[data-testid="txn-row-match"]');
      const confirm = el.querySelector('[data-action="confirm-inline-match"]');

      expect(text(match)).to.include("PURE GYM MEMBERSHIP NOVEMBER DIRECT DEBIT REF 55120001");
      expect(text(match)).to.include("92%");
      expect(match.querySelector(".badge-suggested, .suggested-badge, [data-testid='suggested-badge']")).to.not.equal(null);
      expect(confirm.classList.contains("btn-primary")).to.equal(true);
      expect(confirm.dataset.transactionId).to.equal("41");
      expect(confirm.dataset.suggested).to.equal("true");
      expect(el.querySelectorAll(".btn-primary")).to.have.length(1);
    });

    it("keeps Delay, Cancel and Mark as reviewed in the Other menu, words only", () => {
      const el = planRow();
      const items = [...el.querySelectorAll('.row-menu [role="menuitem"]')];

      expect(text(el.querySelector('[data-testid="row-other"]'))).to.equal("Other ▾");
      expect(items.map(text)).to.deep.equal(["Delay", "Cancel", "Mark as reviewed"]);
      expect(items[0].dataset.action).to.equal("show-delay-options");
      expect(items[1].dataset.action).to.equal("show-cancel-options");
      expect(items[2].dataset.action).to.equal("mark-row-reviewed");
      expect(el.querySelector("details")).to.equal(null);
      expect(el.outerHTML).to.not.match(/[⏰🚫]/u);
    });

    it("puts Find Match in the menu when Confirm is the primary", () => {
      const el = planRow({}, { suggestion: suggestion(), suggested: true });
      const items = [...el.querySelectorAll('.row-menu [role="menuitem"]')].map(text);

      expect(items).to.deep.equal(["Find Match", "Delay", "Cancel", "Mark as reviewed"]);
    });

    it("lists its past charges under the row, closed", () => {
      const el = planRow({}, { pastCharges: [{ date: "2026-10-04", description: "PURE GYM", amount: -50 }] });
      const details = el.querySelector('[data-testid="past-charges"]');

      expect(details.open).to.equal(false);
      expect(text(details.querySelector("summary"))).to.equal("Past charges · 1");
    });

    it("has no inline handlers", () => {
      expect(renderPlanRow(plan(), NEEDS_REVIEW, { suggestion: suggestion() })).to.not.match(/\son[a-z]+=/);
    });
  });

  describe("pickers", () => {
    const doc = (html) => new JSDOM(html).window.document;

    it("offers Use default and every bucket, the override chosen", () => {
      const picker = doc(
        renderRowPicker({
          field: "bucket",
          transactionId: 7,
          current: "4",
          buckets: [
            { id: 2, name: "Needs" },
            { id: 4, name: "Wants" },
          ],
        }),
      ).querySelector('[data-testid="txn-row-picker"]');
      const select = picker.querySelector("select");

      expect(picker.dataset.field).to.equal("bucket");
      expect(picker.querySelector(`label[for="${select.id}"]`).textContent.trim()).to.equal("Bucket");
      expect([...select.options].map((o) => [o.value, o.textContent.trim()])).to.deep.equal([
        ["", "Use default"],
        ["2", "Needs"],
        ["4", "Wants"],
      ]);
      expect(select.value).to.equal("4");
    });

    it("offers + New Category on the category picker, with its form closed", () => {
      const picker = doc(
        renderRowPicker({
          field: "category",
          transactionId: 7,
          current: "Groceries",
          categories: [{ id: 1, name: "Groceries", path: "Groceries", depth: 0, children: [] }],
        }),
      ).querySelector('[data-testid="txn-row-picker"]');
      const form = picker.querySelector('[data-testid="txn-row-new-form"]');

      expect(text(picker.querySelector('[data-action="txn-row-new-category"]'))).to.equal("+ New Category");
      expect(form.hidden).to.equal(true);
      expect(form.querySelector('[data-testid="txn-row-new-name"]').getAttribute("aria-label")).to.equal(
        "New category name",
      );
      expect([...form.querySelector('[data-testid="txn-row-new-parent"]').options].map((o) => o.value)).to.deep.equal([
        "",
        "1",
      ]);
    });

    describe("bucket scope (#2424)", () => {
      const BUCKETS = [
        { id: 2, name: "Needs" },
        { id: 4, name: "Wants" },
      ];
      const scoped = (overrides = {}) =>
        doc(
          renderRowPicker({
            field: "bucket",
            transactionId: 7,
            current: "2",
            buckets: BUCKETS,
            defaultBucket: "Needs",
            scope: { category: "Groceries", categoryBucket: { id: 2, name: "Needs", assumed: true } },
            ...overrides,
          }),
        ).querySelector('[data-testid="txn-row-picker"]');

      it("offers every charge of the category, chosen, or this charge only", () => {
        const picker = scoped();
        const radios = [...picker.querySelectorAll('[data-testid="txn-row-scope"] input[type="radio"]')];

        expect(radios.map((r) => [r.value, text(r.closest("label")), r.checked])).to.deep.equal([
          ["category", "Every Groceries charge", true],
          ["charge", "This charge only", false],
        ]);
        expect(new Set(radios.map((r) => r.name)).size).to.equal(1);
        expect(text(picker.querySelector('[data-testid="txn-row-scope"] legend'))).to.equal("Change");
      });

      it("names the category's bucket and the default", () => {
        const picker = scoped();

        expect(text(picker.querySelector('[data-testid="txn-row-bucket-default"]'))).to.equal("Groceries' bucket: Needs · assumed");
        expect(picker.querySelector("select").options[0].textContent.trim()).to.equal("Use default (Needs)");
        expect(picker.querySelector("select").value).to.equal("2");
      });

      it("says when the category has no bucket yet", () => {
        const picker = scoped({ scope: { category: "Groceries", categoryBucket: null }, defaultBucket: undefined, current: "" });

        expect(text(picker.querySelector('[data-testid="txn-row-bucket-default"]'))).to.equal("Groceries has no bucket yet");
        expect(picker.querySelector("select").options[0].textContent.trim()).to.equal("Use default");
      });

      it("says the charge stays on its account's bucket, with a link to the setting", () => {
        const picker = scoped({ accountBucket: "Savings", defaultBucket: "Savings" });
        const note = picker.querySelector('[data-testid="txn-row-bucket-account"]');

        expect(text(note)).to.include("This charge stays in Savings: its account sets its bucket.");
        expect(note.querySelector("a").getAttribute("href")).to.equal("/budget-rules/config#account-defaults");
      });

      it("offers no scope without a category to map, as on an uncategorized or income row", () => {
        const html = renderRowPicker({ field: "bucket", transactionId: 7, current: "", buckets: BUCKETS });

        expect(html).to.not.include("txn-row-scope");
        expect(html).to.not.include("txn-row-bucket-default");
      });
    });

    it("gives + New Category a Bucket select that names its default, with each parent's bucket for the controller (#2424)", () => {
      const form = doc(
        renderRowPicker({
          field: "category",
          transactionId: 7,
          current: "Groceries",
          categories: [{ id: 1, name: "Groceries", path: "Groceries", depth: 0, children: [] }],
          buckets: [
            { id: 2, name: "Needs" },
            { id: 4, name: "Wants" },
          ],
          parentBuckets: { 1: "Needs" },
        }),
      ).querySelector('[data-testid="txn-row-new-form"]');
      const select = form.querySelector('[data-testid="txn-row-new-bucket"]');

      expect(select.getAttribute("aria-label")).to.equal("Bucket for the new category");
      expect([...select.options].map((o) => [o.value, o.textContent.trim()])).to.deep.equal([
        ["", "Let fi-fore pick (assumed)"],
        ["2", "Needs"],
        ["4", "Wants"],
      ]);
      expect(JSON.parse(form.dataset.parentBuckets)).to.deep.equal({ 1: "Needs" });
    });

    it("has no + New Category on the bucket picker", () => {
      const html = renderRowPicker({ field: "bucket", transactionId: 7, current: "", buckets: [] });

      expect(html).to.not.include("txn-row-new-category");
    });
  });
});
