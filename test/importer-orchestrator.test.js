const { expect } = require("chai");
const { ImporterOrchestrator } = require("../dist/importer");

describe("ImporterOrchestrator (src/importer)", () => {
  const account = { id: 1, name: "Checking" };

  function buildAdapters(overrides = {}) {
    return {
      mappingEngine: {
        detectMapping: () => ({
          hasHeaders: true,
          dateFormat: "MM/DD/YYYY",
          dateFormatConfidence: 1,
          invertSign: false,
          columns: [],
          sampleRows: [],
          headerRow: null,
        }),
        applyMapping: (csvContent) => `standardized:${csvContent}`,
      },
      transactionImporter: {
        previewImport: async (standardizedCsv) => ({
          totalRows: 1,
          validRows: 1,
          invalidRows: 0,
          duplicateRows: 0,
          sample: [],
          _input: standardizedCsv,
        }),
        importTransactions: async (standardizedCsv) => ({
          success: true,
          message: "ok",
          importedCount: 1,
          duplicateCount: 0,
          invalidCount: 0,
          _input: standardizedCsv,
        }),
      },
      ...overrides,
    };
  }

  const mapping = {
    dateFormat: "MM/DD/YYYY",
    dateColumn: 0,
    descriptionColumns: [1],
    amountColumn: 2,
    debitColumn: null,
    creditColumn: null,
    typeIndicatorColumn: null,
    categoryColumn: null,
    balanceColumn: null,
    invertSign: false,
    skipHeaderRows: 0,
  };

  it("detects mapping via the injected mapping engine", () => {
    const orchestrator = new ImporterOrchestrator(buildAdapters());

    const result = orchestrator.detectMapping(account, "raw,csv");

    expect(result.account).to.equal(account);
    expect(result.detection.dateFormat).to.equal("MM/DD/YYYY");
  });

  it("previews a mapped import using the standardized CSV", async () => {
    const orchestrator = new ImporterOrchestrator(buildAdapters());

    const result = await orchestrator.previewMappedImport({
      account,
      csvContent: "raw,csv",
      mapping,
    });

    expect(result.standardizedCsv).to.equal("standardized:raw,csv");
    expect(result.preview.totalRows).to.equal(1);
  });

  it("commits a mapped import using the standardized CSV", async () => {
    const orchestrator = new ImporterOrchestrator(buildAdapters());

    const result = await orchestrator.commitMappedImport({
      account,
      csvContent: "raw,csv",
      mapping,
    });

    expect(result.standardizedCsv).to.equal("standardized:raw,csv");
    expect(result.result.importedCount).to.equal(1);
  });

  it("returns null from pullFromHostSource when no source adapter is configured", async () => {
    const orchestrator = new ImporterOrchestrator(buildAdapters());

    const result = await orchestrator.pullFromHostSource({
      accounts: [{ accountId: 1, externalAccountId: "ACT-1" }],
      fromDate: "2026-07-21",
      toDate: "2026-10-19",
    });

    expect(result).to.equal(null);
  });

  it("delegates to the transaction source adapter when configured", async () => {
    const pullResult = {
      sourceName: "test-source",
      accounts: [{ accountId: 1, transactions: [] }],
    };
    const orchestrator = new ImporterOrchestrator(
      buildAdapters({
        transactionSourceAdapter: {
          pullTransactions: async () => pullResult,
        },
      }),
    );

    const result = await orchestrator.pullFromHostSource({
      accounts: [{ accountId: 1, externalAccountId: "ACT-1" }],
      fromDate: "2026-07-21",
      toDate: "2026-10-19",
    });

    expect(result).to.equal(pullResult);
  });
});
