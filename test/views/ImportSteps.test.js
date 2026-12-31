const { expect } = require("chai");

const { renderImportStepBar, renderBackButton, previousStep, askedThrough } = require("../../dist/views/import/ImportSteps");
const { renderImportCheck } = require("../../dist/views/import/ImportRowsStep");
const { describeColumns, renderAccountStep, renderColumnsStep } = require("../../dist/views/CsvMappingView");

// #2473: four short steps for a file, File → Accounts → Columns → Rows.
const flow = { sessionId: "csv-1", filename: "rewards.csv", asked: ["file", "rows"] };

describe("Import step bar (#2473)", () => {
  it("ticks answered steps, marks the current one and leaves the rest numbered", () => {
    const html = renderImportStepBar("rows", ["file", "accounts", "columns"]);
    expect(html.match(/class="import-steps-item is-done"/g)).to.have.length(3);
    expect(html).to.match(/is-current" aria-current="step" data-step="rows"/);
    expect(html).to.include('<span class="sr-only">, done</span>');
  });

  it("carries the short phone line, N of 4 · step", () => {
    expect(renderImportStepBar("accounts", ["file"])).to.include('data-testid="import-steps-short">2 of 4 · Accounts</p>');
  });

  it("goes Back to the last step shown, skipping answered ones", () => {
    expect(previousStep({ ...flow, asked: ["file", "rows"] }, "rows")).to.equal("file");
    expect(previousStep({ ...flow, asked: ["file", "accounts", "columns", "rows"] }, "rows")).to.equal("columns");
    expect(renderBackButton({ ...flow, asked: ["file", "accounts"] }, "accounts")).to.include("&quot;to&quot;:&quot;file&quot;");
  });

  it("forgets steps shown after the one it returns to", () => {
    expect(askedThrough({ ...flow, asked: ["file", "accounts", "columns", "rows"] }, "accounts").asked).to.deep.equal(["file", "accounts"]);
  });
});

describe("Import Accounts step (#2473)", () => {
  const accounts = [
    { id: 1, name: "Rewards Card", account_type: "credit", closed_on: null },
    { id: 2, name: "Old Card", account_type: "credit", closed_on: "2026-01-01" },
  ];

  it("offers your open accounts and a new one, preselected when known", () => {
    const html = renderAccountStep({ flow, answered: ["file"], accounts, selectedId: 1 });
    expect(html).to.match(/<option value="1" selected>Rewards Card/);
    expect(html).to.match(/Rewards Card \(credit\)<\/option>\s*<option value="2">Old Card \(credit, closed\)<\/option>/);
    expect(html).to.include('<option value="new">');
    expect(html).to.match(/class="new-account-fields"[^>]*hidden/);
  });

  it("asks only for the new account's name and type when there are no accounts", () => {
    const html = renderAccountStep({ flow, answered: ["file"], accounts: [] });
    expect(html).to.not.include('id="account-select"');
    expect(html).to.include('data-testid="new-account-name"');
  });

  it("shows its error in the step", () => {
    const html = renderAccountStep({ flow, answered: ["file"], accounts, error: "Choose an account, or name a new one." });
    expect(html).to.match(/data-testid="import-account-error"[^>]*>Choose an account, or name a new one\./);
  });
});

describe("Import Columns step (#2473)", () => {
  const mapping = {
    date_column: 0, date_format: "MM/DD/YYYY", description_columns: [1], amount_column: 2,
    debit_column: null, credit_column: null, type_indicator_column: null, category_column: null,
    balance_column: null, account_column: null, invert_sign: false, skip_header_rows: 1,
  };

  it("folds the columns to one line with whose layout it is", () => {
    expect(describeColumns(mapping, ["Transaction Date", "Description", "Amount"], "Rewards Card")).to.equal(
      "Transaction Date (MM/DD/YYYY) · Description · Amount, saved for Rewards Card",
    );
  });

  it("offers Forget only for a saved layout, and right-aligns money columns for the controller", () => {
    const detected = {
      headerRow: ["Date", "Description", "Amount"],
      columns: [{ index: 0, role: "date" }, { index: 1, role: "description" }, { index: 2, role: "amount" }],
      sampleRows: [["01/02/2026", "Coffee", "-4.50"]],
      dateFormat: "MM/DD/YYYY", invertSign: false, skipHeaderRows: 1, confident: false,
    };
    const base = { flow, answered: ["file", "accounts"], detected, accountId: 1, accountName: "Rewards Card" };
    const saved = renderColumnsStep({ ...base, layout: mapping, savedMappingId: 7 });
    expect(saved).to.include('data-testid="forget-mapping"');
    expect(saved).to.include('data-money-roles="amount debit credit balance"');
    expect(renderColumnsStep(base)).to.not.include('data-testid="forget-mapping"');
  });
});

describe("Import Rows step (#2473)", () => {
  const summary = { newCount: 2, duplicateCount: 1, invalidCount: 1, assignCount: 0, historyCount: 0, needsCategoryCount: 1, accounts: ["Rewards Card"], newCategories: [] };
  const transactions = [
    { row: 2, date: "2026-12-12", description: "Corner Cafe", amount: -4.5, account: "Rewards Card", category: "Dining", issues: [] },
    { row: 3, date: "2026-12-14", description: "Fuel Stop", amount: -30, account: "Rewards Card", category: "Uncategorized", issues: [] },
    { row: 4, date: "2026-12-10", description: "BOOK SHOP #12", amount: -12, account: "Rewards Card", category: "Books", issues: [{ type: "error", column: "database_duplicate", value: "Book Shop", message: "Already imported" }] },
    { row: 5, date: "", description: "", amount: null, account: "Rewards Card", category: "", issues: [{ type: "error", column: "date", value: "x", message: "Invalid date" }] },
  ];
  const html = renderImportCheck({ flow, answered: ["file", "accounts", "columns"], summary, transactions, sessionId: "transformed-1", accountIds: [1], columnsLine: "Date · Description · Amount" });

  it("heads the check with the new rows' account and days", () => {
    expect(html).to.include('data-testid="import-check-heading">2 new for Rewards Card, Dec 12–14</h2>');
  });

  it("counts each Show chip", () => {
    for (const [value, count] of [["all", 4], ["new", 2], ["needs-category", 1], ["duplicate", 1], ["invalid", 1]]) {
      expect(html).to.match(new RegExp(`data-testid="import-show-${value}"[^>]*>[^<]*<span class="segment-count">${count}</span>`));
    }
  });

  it("names each row's account and category, or why it is left out", () => {
    expect(html).to.match(/data-row-status="new" data-needs-category="false"[\s\S]*Rewards Card[\s\S]*Dining/);
    expect(html).to.include("No category");
    expect(html).to.include("Already here as Book Shop");
    expect(html).to.include("Invalid date");
  });

  it("puts the rows on the shared Transactions row", () => {
    expect(html).to.include('class="txn-row-list import-rows-list"');
    expect(html).to.not.include("<table");
  });

  it("offers each already-here row an Import anyway checkbox on the import form (#2487)", () => {
    expect(html).to.match(/<input type="checkbox" name="importAnyway" value="4" form="import-rows-form"[^>]*data-change-action="import-anyway"/);
    expect(html).to.include('<form id="import-rows-form" class="import-action"');
    expect(html).to.not.match(/name="importAnyway" value="[235]"/);
    expect(html).to.include('data-new-count="2"');
  });

  it("keeps the import form, hidden, when only already-here rows are left (#2487)", () => {
    const only = renderImportCheck({
      flow, answered: ["file", "accounts", "columns"], sessionId: "t-1", accountIds: [1], columnsLine: "x",
      summary: { ...summary, newCount: 0, invalidCount: 0 }, transactions: [transactions[2]],
    });
    expect(only).to.include('data-testid="import-done-btn"');
    expect(only).to.match(/<form id="import-rows-form"[^>]*hidden/);
  });

  it("offers the columns line's Change, Import N, Back and Cancel", () => {
    expect(html).to.include('data-testid="change-mapping"');
    expect(html).to.match(/data-testid="import-btn">Import 2</);
    expect(html).to.include('data-testid="import-step-back"');
    expect(html).to.include('data-testid="import-cancel"');
  });
});

describe("Import Accounts step for a file that names its accounts (#2474)", () => {
  const { renderAccountMatchStep } = require("../../dist/views/CsvMappingView");
  const accounts = [
    { id: 1, name: "Everyday Checking", account_type: "cash", closed_on: null },
    { id: 2, name: "Rewards Card", account_type: "credit", closed_on: null },
    { id: 4, name: "Old Store Card", account_type: "credit", closed_on: "2025-03-01" },
  ];
  const values = [
    { value: "Everyday Checking - Ending in 4444", accountId: 1, reason: "same-name", type: "cash" },
    { value: "Rewards Visa - Ending in 9999", accountId: 2, reason: "only-of-type", type: "credit" },
    { value: "Old Credit Union Savings", reason: "none", type: "cash" },
  ];
  const base = { flow, answered: ["file", "columns"], values, accounts, mappingFields: { csvSessionId: "csv-1" } };
  const html = renderAccountMatchStep(base);

  function row(i) {
    return html.split('class="import-match-row"')[i + 1];
  }

  it("picks each suggestion and says why", () => {
    expect(row(0)).to.match(/<option value="1" selected>Everyday Checking<\/option>/);
    expect(row(0)).to.match(/txn-row-tag is-good[^>]*>Same name</);
    expect(row(1)).to.match(/<option value="2" selected>Rewards Card<\/option>/);
    expect(row(1)).to.match(/txn-row-tag is-info[^>]*>Your one credit card</);
    expect(row(2)).to.match(/<option value="new:cash" selected>New cash account “Old Credit Union Savings”<\/option>/);
    expect(row(2)).to.match(/txn-row-tag is-attention[^>]*>No match</);
  });

  it("lists your accounts before the new ones, and marks a closed one", () => {
    const yours = row(0).indexOf('label="Your accounts"');
    const create = row(0).indexOf('label="Create"');
    expect(yours).to.be.greaterThan(-1);
    expect(create).to.be.greaterThan(yours);
    expect(row(0)).to.include('<option value="4">Old Store Card (closed)</option>');
    expect(row(0).indexOf("Old Store Card")).to.be.greaterThan(row(0).indexOf(">Rewards Card<"));
  });

  it("ticks Remember these, and offers Forget only when matches are kept", () => {
    expect(html).to.match(/<input type="checkbox" name="rememberMatches" value="on" checked[^>]*data-testid="remember-matches"/);
    expect(html).to.include("Remember these for the next file with these accounts");
    expect(html).to.not.include('data-testid="forget-matches"');
    const kept = renderAccountMatchStep({ ...base, rememberedMappingId: 9 });
    expect(kept).to.match(/data-testid="forget-matches"[^>]*hx-post="\/api\/bank-import\/forget-matches"/);
    expect(kept).to.include("&quot;mappingId&quot;:&quot;9&quot;");
  });

  it("says how many fi-fore matched", () => {
    expect(html).to.include("fi-fore matched 2 of 3. Check them, then pick for the rest.");
  });
});
