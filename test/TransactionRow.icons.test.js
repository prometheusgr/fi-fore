/** #2340: the shared row's category icon and the line icons on its facts line */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderBankRow, renderPlanRow, getTransactionRowStyles } = require("../dist/views/components/TransactionRow");

const options = { surface: "reviewed", month: "2026-11" };
const doc = (html) => new JSDOM(`<ul>${html}</ul>`).window.document;

const txn = (overrides = {}) => ({
  transaction_id: 11,
  date: "2026-11-05",
  account: "Checking",
  account_type: "cash",
  description: "Whole Foods",
  amount: -42.5,
  category: "Groceries",
  effective_rule_category_name: "Needs",
  is_matched: false,
  reviewed: true,
  ...overrides,
});

const plan = (overrides = {}) => ({
  forecast_id: 7,
  category: "Rent",
  forecasted_amount: -1200,
  frequency: "monthly",
  account_type: "cash",
  is_matched: false,
  ...overrides,
});

describe("plan row name (#2283)", () => {
  it("shows the title, else the matching text, else the category", () => {
    const name = (overrides) => doc(renderPlanRow(plan(overrides), options)).querySelector(".txn-row-name").textContent;
    expect(name({ title: "Rent", notes: "ACH OAK ST PROPERTY" })).to.equal("Rent");
    expect(name({ notes: "ACH OAK ST PROPERTY" })).to.equal("ACH OAK ST PROPERTY");
    expect(name({})).to.equal("Rent");
  });

  it("names the review checkbox by the title", () => {
    const box = doc(renderPlanRow(plan({ title: "Rent", notes: "ACH OAK" }), { ...options, surface: "needs-review" })).querySelector(
      ".forecast-checkbox",
    );
    expect(box.getAttribute("aria-label")).to.equal("Select Rent");
  });
});

describe("shared row icons (#2340)", () => {
  it("leads a bank row with an aria-hidden category icon tinted by its bucket token", () => {
    const row = doc(renderBankRow(txn(), options)).querySelector('[data-testid="txn-row"]');
    const icon = row.querySelector('[data-testid="txn-row-icon"]');

    expect(row.firstElementChild).to.equal(icon);
    expect(icon.querySelector("svg").getAttribute("aria-hidden")).to.equal("true");
    expect(row.getAttribute("style")).to.include("--row-bucket: var(--needs)");
    expect(row.outerHTML).to.not.match(/#[0-9a-f]{6}\b/i);
  });

  it("uses the neutral bucket token when the row has no bucket", () => {
    const row = doc(renderBankRow(txn({ effective_rule_category_name: undefined }), options)).querySelector(
      '[data-testid="txn-row"]',
    );

    expect(row.getAttribute("style")).to.include("--row-bucket: var(--bucket-other)");
  });

  it("puts a line icon before the date, account and category chips", () => {
    const row = doc(renderBankRow(txn(), options)).querySelector('[data-testid="txn-row"]');

    for (const fact of ["date", "account", "category"]) {
      const chip = row.querySelector(`[data-fact="${fact}"]`);
      expect(chip.firstElementChild.tagName.toLowerCase(), fact).to.equal("svg");
      expect(chip.firstElementChild.getAttribute("aria-hidden"), fact).to.equal("true");
    }
  });

  it("keeps the bucket's colored dot and its word", () => {
    const chip = doc(renderBankRow(txn(), options)).querySelector('[data-fact="bucket"]');
    const dot = chip.querySelector(".txn-row-bucket-dot");

    expect(dot.getAttribute("style")).to.equal(null);
    expect(getTransactionRowStyles()).to.match(/\.txn-row-bucket-dot \{[^}]*background: var\(--row-bucket/);
    expect(dot.getAttribute("aria-hidden")).to.equal("true");
    expect(chip.querySelector(".txn-row-value").textContent).to.equal("Needs");
  });

  it("falls back to the tag icon for a custom category and keeps its words and pencil", () => {
    const row = doc(renderBankRow(txn({ category: "Pottery Club" }), options)).querySelector('[data-testid="txn-row"]');
    const known = doc(renderBankRow(txn(), options)).querySelector('[data-testid="txn-row-icon"]').innerHTML;

    expect(row.querySelector('[data-testid="txn-row-icon"]').innerHTML).to.not.equal(known);
    expect(row.querySelector('[data-fact="category"] .txn-row-value').textContent).to.equal("Pottery Club");
    expect(row.querySelector('[data-testid="transaction-category-button"]')).to.not.equal(null);
  });

  it("leads a plan row with its category icon and puts an account line icon on its facts", () => {
    const row = doc(renderPlanRow(plan(), options)).querySelector('[data-testid="txn-row"]');

    expect(row.firstElementChild.getAttribute("data-testid")).to.equal("txn-row-icon");
    expect(row.querySelector('[data-fact="account"]').firstElementChild.tagName.toLowerCase()).to.equal("svg");
    expect(row.getAttribute("style")).to.include("--row-bucket: var(--bucket-other)");
  });

  it("keeps the checkbox gutter first, then the icon", () => {
    const row = doc(renderBankRow(txn(), { ...options, surface: "needs-review" })).querySelector(
      '[data-testid="txn-row"]',
    );
    const kids = [...row.children].map((c) => c.className.split(" ")[0]);

    expect(kids).to.deep.equal(["txn-row-gutter", "txn-row-icon", "txn-row-body"]);
  });

  describe("custom bucket color (#2364)", () => {
    const custom = { effective_rule_category_name: "Hobbies fund", effective_rule_category_color: "#112233" };
    const style = (html) => doc(html).querySelector('[data-testid="txn-row"]').getAttribute("style");

    it("tints a bank row and a plan line with the custom bucket's stored color", () => {
      expect(style(renderBankRow(txn(custom), options))).to.include("--row-bucket: #112233");
      expect(style(renderPlanRow(plan(custom), options))).to.include("--row-bucket: #112233");
    });

    it("keeps the token for Needs, Wants and Savings whatever color is stored", () => {
      const row = txn({ effective_rule_category_name: "Needs", effective_rule_category_color: "#112233" });

      expect(style(renderBankRow(row, options))).to.include("--row-bucket: var(--needs)");
    });

    it("falls back to the neutral token for a custom bucket with no valid color", () => {
      const row = txn({ effective_rule_category_name: "Hobbies fund", effective_rule_category_color: "red;x" });

      expect(style(renderBankRow(row, options))).to.include("--row-bucket: var(--bucket-other)");
    });
  });

  describe("plan line bucket (#2353)", () => {
    const style = (html) => doc(html).querySelector('[data-testid="txn-row"]').getAttribute("style");

    it("tints a plan line with the same bucket token as a bank row of that category", () => {
      for (const bucket of ["Needs", "Wants", "Savings"]) {
        const bank = style(renderBankRow(txn({ effective_rule_category_name: bucket }), options));
        const planned = style(renderPlanRow(plan({ effective_rule_category_name: bucket }), options));

        expect(planned, bucket).to.equal(bank);
        expect(planned, bucket).to.not.include("--bucket-other");
      }
    });

    it("shows the bucket dot and word on the plan line's facts", () => {
      const chip = doc(renderPlanRow(plan({ effective_rule_category_name: "Wants" }), options)).querySelector(
        '[data-fact="bucket"]',
      );

      expect(chip.querySelector(".txn-row-bucket-dot")).to.not.equal(null);
      expect(chip.querySelector(".txn-row-value").textContent).to.equal("Wants");
      expect(chip.querySelector("button")).to.equal(null);
    });

    it("keeps --bucket-other and no bucket chip for a plan item without a bucket", () => {
      const html = renderPlanRow(plan(), options);

      expect(style(html)).to.include("--row-bucket: var(--bucket-other)");
      expect(doc(html).querySelector('[data-fact="bucket"]')).to.equal(null);
    });
  });
});

describe("Other's row-icon glyph (#2380)", () => {
  const rowOf = (html) => doc(html).querySelector('[data-testid="txn-row"]');

  it("draws the glyph in --text-muted for a row with no bucket, so it reads on its tint", () => {
    const row = rowOf(renderBankRow(txn({ effective_rule_category_name: undefined }), options));

    expect(row.getAttribute("style")).to.include("--row-glyph: var(--text-muted)");
    expect(getTransactionRowStyles()).to.match(/\.txn-row-icon \{[^}]*color: var\(--row-glyph, var\(--row-bucket/);
  });

  it("keeps a bucket row's glyph in its bucket colour", () => {
    expect(rowOf(renderBankRow(txn(), options)).getAttribute("style")).to.not.include("--row-glyph");
  });
});
