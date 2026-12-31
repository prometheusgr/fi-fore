const fs = require("fs");
const path = require("path");

// The controllers call window.LocalDate and window.fetchJson; same order as index.html.
const SCRIPTS = ["local-date.js", "fetch-json.js", "reconciliation-controller.js", "match-dialog-controller.js"];

function reconciliationClientScript() {
  return SCRIPTS.map((name) => fs.readFileSync(path.join(__dirname, "..", "..", "public", name), "utf8")).join("\n;\n");
}

module.exports = { reconciliationClientScript };
