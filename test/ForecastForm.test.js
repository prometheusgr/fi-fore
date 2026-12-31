// #1564: one forecast form for Add, Edit and Create-from-transaction.
const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { generateForecastForm } = require("../dist/views/components/ForecastForm");

const categories = [
  { id: 1, name: "Food", depth: 0, path: "Food", children: [] },
  { id: 2, name: "Groceries", depth: 1, path: "Food > Groceries", children: [] },
];
const scenarios = [{ id: 7, name: "Move", is_active: true }];

const render = (options = { categories, scenarios }) => generateForecastForm(options);

function section(html, legend) {
  const match = html.match(
    new RegExp(`<fieldset[^>]*>\\s*<legend[^>]*>${legend}</legend>([\\s\\S]*?)</fieldset>`),
  );
  return match ? match[1] : "";
}

describe("Shared forecast form (#1564)", () => {
  it("is the shared createModal dialog with one id set", () => {
    const html = render();
    expect(html).to.match(/<div id="forecast-modal" class="modal[^"]*"[^>]*data-testid="forecast-modal"/);
    expect(html).to.include('class="modal-content"');
    expect(html).to.include('aria-label="Close"');
    expect(html).to.match(/<button type="submit" class="btn btn-primary" form="forecast-form"/);
    expect(html.match(/\sid="forecast-modal"/g)).to.have.length(1);
  });

  it("groups every field of both old dialogs into named sections", () => {
    const html = render();
    expect(section(html, "Name and category")).to.include('id="forecast-category"');
    expect(section(html, "Amount and frequency")).to.include('id="forecast-amount"');
    expect(section(html, "Amount and frequency")).to.include('id="forecast-frequency"');
    expect(section(html, "Timing")).to.include('id="forecast-interval-months"');
    expect(section(html, "Timing")).to.include('id="forecast-target-month"');
    expect(section(html, "Timing")).to.include('id="forecast-end-month"');
    expect(section(html, "Matching")).to.include('id="forecast-type"');
    expect(section(html, "Matching")).to.include('id="forecast-account-type"');
    expect(section(html, "Matching")).to.include('id="forecast-scenario"');
    expect(section(html, "Matching")).to.include('id="forecast-notes"');
  });

  it("offers every frequency, Every few months included", () => {
    const frequency = section(render(), "Amount and frequency");
    for (const value of ["monthly", "quarterly", "yearly", "every_n_months", "once"]) {
      expect(frequency, value).to.include(`value="${value}"`);
    }
    expect(frequency).to.include("Every few months");
  });

  it("has a Repeats every field, hidden until chosen, with the shared bounds (#1533)", () => {
    const html = render();
    expect(html).to.match(/<div class="form-group" id="forecast-interval-group" hidden>/);
    expect(html).to.match(/<label class="form-label" for="forecast-interval-months">Repeats every \(months\) \*<\/label>/);
    expect(html).to.match(/id="forecast-interval-months" name="interval_months" min="2" max="24"/);
  });

  it("carries the item id and the source transaction id as hidden fields", () => {
    const html = render();
    expect(html).to.match(/<input type="hidden" id="forecast-item-id" name="id"/);
    expect(html).to.match(/<input type="hidden" id="forecast-transaction-id" name="transaction_id"/);
  });

  it("has hidden regions for the past charges, first seen and the amount helper", () => {
    const html = render();
    for (const id of ["forecast-start-evidence", "forecast-start-lifespan", "forecast-first-seen", "forecast-amount-helper"]) {
      expect(html, id).to.match(new RegExp(`data-testid="${id}"[^>]*\\shidden`));
    }
  });

  it("hides conditional fields with the hidden attribute, never inline style", () => {
    const html = render();
    expect(html).to.not.match(/\sstyle="/);
    expect(html).to.match(/id="forecast-interval-group"[^>]*\shidden/);
  });

  it("shows save errors inline in an alert, hidden until needed", () => {
    expect(render()).to.match(/id="forecast-error"[^>]*data-testid="forecast-error"[^>]*role="alert"[^>]*\shidden/);
  });

  it("closes through data-action on both the close button and Cancel, with no inline handlers or script", () => {
    const html = render();
    expect(html.match(/data-action="close-forecast-modal"/g)).to.have.length(2);
    expect(html).to.not.match(/\son(click|change|submit)=/);
    expect(html).to.not.include("<script");
  });

  it("keeps the inline new-category form, hidden until asked", () => {
    const html = render();
    for (const id of ["new-category-toggle", "new-category-form", "new-category-parent", "new-category-name", "new-category-error", "new-category-submit", "new-category-cancel"]) {
      expect(html, id).to.include(`data-testid="${id}"`);
    }
    expect(html).to.match(/id="new-category-form"[^>]*\shidden/);
    expect(html).to.match(/data-testid="new-category-parent"[\s\S]*?\(Top level\)[\s\S]*?<option value="1"[^>]*>Food<\/option>/);
  });

  it("hides the scenario field when the household has none", () => {
    expect(render({ categories, scenarios: [] })).to.match(/<div class="form-group" id="forecast-scenario-group" hidden>/);
    expect(render()).to.not.match(/id="forecast-scenario-group" hidden/);
  });

  it("has a Labels chip editor (#1141)", () => {
    const html = render();
    expect(html).to.include('<label class="form-label" for="forecast-labels-input">Labels</label>');
    expect(html).to.include("data-labels-editor");
  });

  it("asks for a Name first and the Transaction matching text under Matching, each with a hint (#2283)", () => {
    const html = render();
    const naming = section(html, "Name and category");
    expect(naming).to.include('<label class="form-label" for="forecast-title">Name</label>');
    expect(naming).to.match(/<input class="form-input" type="text" id="forecast-title" name="title"[^>]*>\s*<small class="form-help">[^<]+<\/small>/);
    expect(naming.indexOf("forecast-title")).to.be.lessThan(naming.indexOf("forecast-category"));
    const matching = section(html, "Matching");
    expect(matching).to.include('<label class="form-label" for="forecast-notes">Transaction matching text</label>');
    expect(matching).to.match(/<input class="form-input" type="text" id="forecast-notes" name="notes"[^>]*>\s*<small class="form-help">[^<]+<\/small>/);
    expect(html).to.not.match(/>Notes</);
    expect(html).to.not.match(/>Title</);
  });

  it("the app shell loads the labels editor controller once (#1141)", () => {
    const shell = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    expect(shell.match(/src="\/labels-editor-controller\.js"/g)).to.have.length(1);
  });

  it("renders without categories or scenarios", () => {
    expect(render({})).to.include('id="forecast-category"');
  });

  it("brings its own styles in a style element, with tokens and no hex colors", () => {
    const html = render();
    expect(html).to.match(/<style>[\s\S]*\.forecast-fields[\s\S]*<\/style>/);
    expect(html).to.not.match(/#[0-9a-fA-F]{3,8}\b/);
  });
});

describe("Shared forecast form: one dialog in every view (#1564)", () => {
  const src = (file) => path.join(__dirname, "..", "src", "views", file);

  it("the two old dialogs and their controller are gone", () => {
    expect(fs.existsSync(src("components/ForecastItemModal.ts"))).to.equal(false);
    expect(fs.existsSync(src("reconciliation/components/ForecastModal.ts"))).to.equal(false);
    expect(fs.existsSync(path.join(__dirname, "..", "public", "forecast-modal-controller.js"))).to.equal(false);
  });

  it("the app shell loads the shared controller once", () => {
    const shell = fs.readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");
    expect(shell.match(/src="\/forecast-form-controller\.js"/g)).to.have.length(1);
  });

  it("Transactions and the Forecast page render the same form", () => {
    const { generateTransactionsView } = require("../dist/views/TransactionsView");
    const { renderForecastsView } = require("../dist/views/ForecastsView");
    const transactions = generateTransactionsView(
      { transactions: [], total: 0, statistics: {}, page: 1, pages: 1 },
      {},
      1,
      "date",
      "DESC",
      { categories, scenarios },
    );
    const forecasts = renderForecastsView({
      month: "2026-03",
      today: "2026-03-10",
      grouping: "state",
      includeWhatIf: false,
      filters: {},
      lines: [],
      groups: [],
      history: [],
      counts: { "off-plan": 0, suggested: 0, "not-seen": 0, matched: 0, "not-due": 0, history: 0 },
      answer: { offPlan: 0, suggested: 0, moneyIn: 0, plannedOut: 0, leftOver: 0, yearlyBills: 0, split: null },
      planCount: 0,
      categories,
      scenarios,
    });
    for (const [name, html] of Object.entries({ transactions, forecasts })) {
      expect(html.match(/\sid="forecast-modal"/g), name).to.have.length(1);
      expect(html, name).to.include('value="every_n_months"');
      expect(html, name).to.include('id="forecast-scenario"');
      expect(html, name).to.include('<option value="7">');
    }
  });

  describe("Update plan (#2464)", () => {
    it("has a slot for the months on top, then All fields folding the whole form", () => {
      const html = render();
      const slot = html.indexOf('id="forecast-update"');
      const toggle = html.indexOf('data-action="toggle-all-fields"');
      const fields = html.indexOf('id="forecast-all-fields"');
      expect(slot).to.be.above(-1);
      expect(slot).to.be.below(toggle);
      expect(toggle).to.be.below(fields);
      expect(fields).to.be.below(html.indexOf("<legend>Name and category</legend>"));
      expect(html).to.match(/<div id="forecast-update"[^>]*hidden><\/div>/);
      expect(html).to.match(/<button type="button"[^>]*data-action="toggle-all-fields"[^>]*aria-expanded="true" aria-controls="forecast-all-fields" hidden>All fields<\/button>/);
    });

    it("opens as a sheet on a phone, the months section styled with it", () => {
      const html = render();
      expect(html).to.match(/@media \(max-width: 767\.98px\)[^@]*#forecast-modal\.modal:not\(\.is-in-place\)[^}]*align-items: flex-end/);
      expect(html).to.include(".update-plan-area");
    });
  });
});
