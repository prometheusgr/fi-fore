/**
 * #2298: every Setup page and first-run screen opens with one purpose line
 * from the shared component: what the step does and what the household gets.
 */
const { expect } = require("chai");
const { SETUP_GROUPS } = require("../dist/views/NavigationView");
const { PURPOSE_LINES } = require("../dist/models/PurposeLines");
const { renderPurposeLine } = require("../dist/views/components/PurposeLine");
const { renderSetupHubView } = require("../dist/views/SetupHubView");
const { generateLiveConnectionsView } = require("../dist/views/LiveConnectionsView");
const { generateBankSetupView } = require("../dist/views/BankSetupView");
const { generateBudgetRuleConfigView } = require("../dist/views/BudgetRuleConfigView");
const { generateBackupView } = require("../dist/views/BackupView");
const { renderWhatLeavesView } = require("../dist/views/WhatLeavesView");
const { renderAboutView } = require("../dist/views/AboutView");
const { renderHowItWorksPage } = require("../dist/views/HowItWorksView");
const first = require("../dist/views/FirstRunView");
const { generateImportHubView } = require("../dist/views/ImportHubView");
const { renderPlanImportPage } = require("../dist/views/PlanImportView");
const { renderLabelReportPage } = require("../dist/views/LabelReportView");
const { renderLabelSetupPage } = require("../dist/views/LabelSetupView");

// Pages that open on an answer card, whose first line says what's true instead (#2477, #2469).
const ANSWER_FIRST_IDS = ["categories", "accounts"];

const FIRST_RUN_IDS = ["first-run-connect", "first-run-upload", "first-run-mapping", "first-run-ratio", "import", "plan-import"];

const detected = {
  columns: [{ index: 0, header: "Date", role: "date" }],
  sampleRows: [["2026-01-02"]],
  dateFormat: "YYYY-MM-DD",
  skipHeaderRows: 1,
};

const PAGES = {
  setup: () => renderSetupHubView({ inSample: false }),
  "bank-connections": () => generateLiveConnectionsView({ connected: false, connections: [] }),
  "bank-setup": () => generateBankSetupView({ banks: [], accounts: [] }),
  "budget-rules": () =>
    generateBudgetRuleConfigView({ budgetRules: [], activeRule: null, accounts: [], offAmountPercent: 10 }),
  backup: () =>
    generateBackupView({
      appVersion: "1.0.0",
      schemaVersion: 1,
      dbSizeMB: 1,
      dbPath: "x.sqlite",
      suggestedFilename: "x.sqlite",
      exportYears: [2026],
      exportYear: 2026,
    }),
  "labels": () => renderLabelSetupPage([]),
  "label-report": () =>
    renderLabelReportPage({ labels: [], range: { from: "2026-01-01", to: "2026-12-31" }, selected: null, report: null, rows: [] }),
  "what-leaves": () => renderWhatLeavesView({ desktop: true, simpleFinConnected: false }),
  "how-it-works": () => renderHowItWorksPage({ onboarded: true, inSample: false, hasAccounts: true, simpleFinConnected: false, onServer: false }),
  about: () => renderAboutView({ version: "1.0.0", system: "test" }),
  import: () => generateImportHubView({ accounts: [] }),
  "plan-import": () => renderPlanImportPage({ fromFirstRun: false }),
  "first-run-connect": () => first.generateFirstRunConnectPage(),
  "first-run-upload": () => first.generateFirstRunUploadPage(),
  "first-run-mapping": () =>
    first.generateFirstRunMappingPage({ detected, sessionId: "s", accountName: "Checking", accountType: "cash", rowCount: 3 }),
  "first-run-ratio": () =>
    first.generateFirstRunRatioPage({
      ratio: null,
      planMonth: "2026-01",
      source: { kind: "sync", transactions: 0, accounts: 0, failedAccounts: [], skipped: 0 },
    }),
};

function syllables(word) {
  const w = word.toLowerCase().replace(/[^a-z]/g, "");
  if (w.length <= 3) return 1;
  const groups = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "").replace(/^y/, "").match(/[aeiouy]{1,2}/g);
  return Math.max(1, groups ? groups.length : 1);
}

function gradeLevel(text) {
  const sentences = text.split(/[.!?]+\s/).filter(Boolean).length || 1;
  const words = text.split(/\s+/).filter(Boolean);
  const total = words.reduce((sum, word) => sum + syllables(word), 0);
  return 0.39 * (words.length / sentences) + 11.8 * (total / words.length) - 15.59;
}

describe("Setup purpose lines (#2298)", () => {
  const setupIds = ["setup", ...SETUP_GROUPS.flatMap((g) => g.items.map((i) => i.id))].filter((id) => !ANSWER_FIRST_IDS.includes(id));
  const expectedIds = [...setupIds, ...FIRST_RUN_IDS];

  it("has a line for every Setup page, the Setup hub and each first-run screen, and no other", () => {
    expect(Object.keys(PURPOSE_LINES).sort()).to.deep.equal([...expectedIds].sort());
  });

  it("has a renderer here for every expected page, so a new Setup page fails this file until it is covered", () => {
    expect(Object.keys(PAGES).sort()).to.deep.equal([...expectedIds].sort());
  });

  for (const id of expectedIds) {
    describe(id, () => {
      it("shows its purpose line once, from the shared component", () => {
        const html = PAGES[id]();
        const line = renderPurposeLine(id);
        expect(line).to.include('data-testid="purpose-line"');
        expect(html.split(line).length - 1).to.equal(1);
      });

      it("is one short sentence at about a 5th-grade level", () => {
        const text = PURPOSE_LINES[id];
        expect(text.split(/[.!?]+\s/).filter(Boolean)).to.have.length(1);
        expect(text.split(/\s+/).length).to.be.at.most(30);
        expect(gradeLevel(text)).to.be.at.most(6.5);
      });

      it("uses no app-only word", () => {
        expect(PURPOSE_LINES[id]).not.to.match(/cutover|reconcil|mapping|heuristic|schema|sync\b/i);
      });
    });
  }
});
