const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { reconciliationClientScript } = require("./helpers/reconciliationClientScript");

// #1643: the Find Match dialog is its own controller, out of reconciliation-controller.js.

const PUBLIC = path.join(__dirname, "..", "public");
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), "utf8");

const MATCH_DIALOG_FUNCTIONS = [
  "openMatchModal",
  "populateMatchModalForMonth",
  "updateMatchModalNotes",
  "navigateMatchModalMonth",
  "isMatchModalOpen",
  "closeMatchModal",
  "showMatchModalPicker",
  "alignmentChoices",
  "showAlignmentStep",
  "confirmModalMatch",
  "finishModalMatch",
  "confirmInlineMatch",
  "openAlignmentDialog",
];

describe("match dialog controller split (#1643)", () => {
  it("reconciliation-controller.js no longer defines the dialog's functions", () => {
    const source = read("reconciliation-controller.js");
    const left = MATCH_DIALOG_FUNCTIONS.filter((name) => new RegExp(`function ${name}\\s*\\(`).test(source));
    expect(left).to.deep.equal([]);
  });

  it("index.html loads match-dialog-controller.js after the reconciliation controller", () => {
    const html = read("index.html");
    const dialog = html.indexOf('src="/match-dialog-controller.js"');
    expect(dialog).to.be.above(html.indexOf('src="/reconciliation-controller.js"'));
  });

  it("handleRowAction dispatches through action maps, not a switch", () => {
    const source = read("reconciliation-controller.js");
    const body = source.slice(source.indexOf("function handleRowAction("), source.indexOf("function handleChangeAction("));
    expect(body).not.to.include("switch (");
  });

  it("exposes the controller with init and its row actions, and keeps the window wrappers", () => {
    const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>", { runScripts: "dangerously", url: "http://localhost/" });
    const script = dom.window.document.createElement("script");
    script.textContent = reconciliationClientScript();
    dom.window.document.body.appendChild(script);
    const { MatchDialogController } = dom.window;
    expect(MatchDialogController.init).to.be.a("function");
    expect(Object.keys(MatchDialogController.actions)).to.have.members([
      "open-match-modal",
      "close-match-modal",
      "match-modal-month",
      "confirm-modal-match",
      "confirm-inline-match",
    ]);
    for (const name of ["openMatchModal", "closeMatchModal", "navigateMatchModalMonth", "confirmModalMatch", "confirmInlineMatch"]) {
      expect(dom.window[name], name).to.be.a("function");
    }
  });
});
