const { expect } = require("chai");
const { renderFolderCheck, folderResultLines } = require("../../../dist/views/import/FolderImportView");

const summary = (overrides = {}) => ({
  newCount: 0,
  duplicateCount: 0,
  invalidCount: 0,
  assignCount: 0,
  accounts: ["Checking"],
  newCategories: [],
  historyCount: 0,
  needsCategoryCount: 0,
  ...overrides,
});

const row = (n, status, description) => ({
  row: n,
  date: "2026-12-01",
  description,
  amount: -5,
  category: "Groceries",
  account: "Checking",
  issues: status === "duplicate" ? [{ type: "error", column: "database_duplicate", message: "dup", value: description }] : [],
  isDuplicate: status === "duplicate",
});

function checkedFile(index, filename, fileSummary, transactions) {
  return {
    filename,
    content: "x",
    state: "checked",
    check: {
      flow: { sessionId: `folder-1:${index}`, filename, asked: ["file", "rows"], folder: { id: "folder-1", index, count: 3 } },
      answered: ["file", "accounts", "columns"],
      summary: fileSummary,
      transactions,
      columnsLine: "Date · Description · Amount",
      accountIds: [1],
      standardCsv: "",
      route: "upload",
    },
  };
}

describe("FolderImportView: the folder's Rows step (#2476)", () => {
  it("lists one check per file under one heading and one Import", () => {
    const html = renderFolderCheck({
      folderId: "folder-1",
      folderName: "Downloads",
      files: [
        checkedFile(0, "a.csv", summary({ newCount: 2 }), [row(2, "new", "One"), row(3, "new", "Two")]),
        checkedFile(1, "b.csv", summary({ newCount: 1 }), [row(2, "new", "Three")]),
      ],
    });

    expect(html).to.match(/data-testid="import-check-heading">3 new across 2 files</);
    expect(html.split('data-testid="import-folder-file"').length - 1).to.equal(2);
    expect(html).to.match(/data-testid="import-folder-import"[^>]*>Import 3</);
    expect(html).to.contain('data-testid="import-folder-name"');
    expect(html).to.contain("Downloads");
    expect(html).to.contain("&quot;flowFolder&quot;:&quot;folder-1&quot;");
  });

  it("names each file's Import anyway boxes after the file, on the folder's form", () => {
    const html = renderFolderCheck({
      folderId: "folder-1",
      folderName: "Downloads",
      files: [checkedFile(2, "c.csv", summary({ duplicateCount: 1 }), [row(4, "duplicate", "Again")])],
    });

    expect(html).to.match(/name="importAnyway_2" value="4" form="import-folder-form"/);
    expect(html).to.match(/data-testid="import-folder-import"[^>]*data-done-label="Done">Done</);
    expect(html).to.match(/data-testid="import-check-heading">Nothing new in this file</);
  });

  it("names the skipped files, escaped, and says they stay in the folder", () => {
    const html = renderFolderCheck({
      folderId: "folder-1",
      folderName: "<Downloads>",
      files: [
        { filename: "<b>.csv", content: "", state: "skipped" },
        { filename: "locked.csv", content: null, state: "skipped" },
      ],
    });

    expect(html).to.contain("&lt;Downloads&gt;");
    expect(html).to.match(/data-testid="import-folder-skipped">Skipped: &lt;b&gt;\.csv, locked\.csv \(couldn't open it\)\. They stay in the folder\.</);
    expect(html).to.match(/data-testid="import-check-heading">Nothing to import</);
    expect(html).not.to.contain('data-testid="import-folder-import"');
  });

  it("says what became of the folder's files after Import", () => {
    expect(folderResultLines("Downloads", ["a.csv", "b.csv"], ["bad.csv"])).to.deep.equal([
      "Moved 2 files to the archive folder in Downloads.",
      "Couldn't import bad.csv. It stays in the folder.",
    ]);
  });
});
