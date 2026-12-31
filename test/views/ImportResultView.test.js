const { expect } = require("chai");

let ImportResultView;
try {
  ImportResultView = require("../../dist/views/ImportResultView");
} catch {
  ImportResultView = require("../../src/views/ImportResultView");
}

const { generateImportResult, generateImportError, generateImportNextSteps } = ImportResultView;

const base = { added: 0, duplicates: 0, invalid: 0 };

describe("ImportResultView: one notice for a file import (#2473)", () => {
  const notice = (data) => {
    const m = generateImportResult({ ...base, ...data }).match(/data-testid="import-result-notice">([\s\S]*?)<\/div>/);
    return m && m[1].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  };

  it("reads N added to the account · N need a category · Needs review · Undo", () => {
    expect(notice({ added: 6, uncategorized: 3, accountNames: ["Rewards Card"], importBatchId: 9 })).to.equal(
      "6 added to Rewards Card · 3 need a category · Needs review Undo",
    );
  });

  it("uses the singular and names how many accounts a multi-account file reached", () => {
    expect(notice({ added: 2, uncategorized: 1, accountNames: ["A", "B"] })).to.equal("2 added across 2 accounts · 1 needs a category · Needs review");
  });

  it("escapes the account name", () => {
    expect(generateImportResult({ ...base, added: 1, accountNames: ["<b>Visa</b>"] })).to.include("1 added to &lt;b&gt;Visa&lt;/b&gt;");
  });

  it("says no new transactions when nothing was added, with no Needs review link", () => {
    expect(notice({ duplicates: 5 })).to.equal("No new transactions");
  });

  it("links N need a category to the repeat-merchant list over the imported days (#769)", () => {
    const html = generateImportResult({ ...base, added: 2, uncategorized: 2, importedFrom: "2025-10-02", importedTo: "2025-10-13" });
    expect(html).to.match(/data-testid="uncategorized-merchants-link"[^>]*>2 need a category</);
    expect(html).to.include("/api/categories?show=to-sort&amp;dateFrom=2025-10-02&amp;dateTo=2025-10-13");
  });

  it("links Needs review to Days › Needs review", () => {
    expect(generateImportResult({ ...base, added: 1 })).to.include('hx-get="/days?tab=review"');
  });

  it("offers Import another and the imported days in Transactions, without inline handlers", () => {
    const html = generateImportResult({ ...base, added: 2, importedFrom: "2026-10-01", importedTo: "2026-10-09" });
    expect(html).to.match(/data-action="import-another"/);
    expect(html).to.include('data-testid="import-result-transactions"');
    expect(html).to.include("dateFrom=2026-10-01");
    expect(html).to.not.match(/\son(click|change|submit)=/);
  });

  it("drops the new categories' bucket pickers (#2473)", () => {
    const html = generateImportResult({ ...base, added: 1, newCategories: [{ id: 1, name: "Pottery", isIncome: false }] });
    expect(html).to.not.include("import-new-categories");
    expect(html).to.not.include("<select");
  });

  it("says how many rows its category rules filed", () => {
    expect(generateImportResult({ ...base, added: 3, categorizedByRules: 2 })).to.include("2 filed by your category rules.");
  });

  it("says how many rows their account's default category filed (#2686)", () => {
    expect(generateImportResult({ ...base, added: 3, filedByAccountDefault: 1 })).to.include("1 filed under its account's default category.");
    expect(generateImportResult({ ...base, added: 3, filedByAccountDefault: 2 })).to.include("2 filed under their account's default category.");
    expect(generateImportResult({ ...base, added: 3 })).to.not.include("default category");
  });

  it("adds a folder's notes as plain, escaped lines (#2476)", () => {
    const html = generateImportResult({ ...base, added: 1, notes: ["Couldn't import <b>.csv. It stays in the folder."] });
    expect(html).to.include('data-testid="import-result-note">Couldn&#39;t import &lt;b&gt;.csv. It stays in the folder.</p>');
  });

  describe("result links (#509)", () => {
    it("leaves the failed hand-off alert to the Import window page, which holds one (#530, #2473)", () => {
      expect(generateImportResult({ ...base, added: 1, standalone: true })).not.to.contain("import-handoff-error");
    });

    it("in standalone mode keeps the other actions", () => {
      const html = generateImportResult({ ...base, added: 1, standalone: true });
      expect(html).to.contain('data-action="import-another"');
    });
  });
});

describe("ImportResultView: Undo for a file import (#1114)", () => {
  it("puts Undo in the notice, naming the import's batch", () => {
    const html = generateImportResult({ ...base, added: 6, importBatchId: 42 });
    expect(html).to.match(/data-action="import-undo" data-testid="import-undo"\s+data-import-batch-id="42">Undo</);
  });

  it("offers no Undo when the import added nothing", () => {
    expect(generateImportResult({ ...base, duplicates: 3, importBatchId: 42 })).not.to.contain("data-import-batch-id");
  });
});

describe("generateImportError", () => {
  it("renders an escaped error with its details", () => {
    const html = generateImportError("Import failed.", ["Row 2: <b>x</b> — bad date"]);
    expect(html).to.contain('data-testid="import-error"');
    expect(html).to.contain("alert-error");
    expect(html).to.contain("&lt;b&gt;x&lt;/b&gt;");
  });
});


describe("generateImportNextSteps (#338)", () => {
  it("offers import another, the weekly check-in and transactions", () => {
    const html = generateImportNextSteps(false);
    expect(html).to.contain('data-testid="import-another"');
    expect(html).to.contain('data-testid="import-result-checkin"');
    expect(html).to.contain('data-testid="import-result-transactions"');
  });

  it("hands off to the main window from the Import window", () => {
    const html = generateImportNextSteps(true);
    expect(html).to.contain('data-action="show-in-main-window"');
    expect(html).to.contain('data-testid="import-handoff-error"');
  });
});

