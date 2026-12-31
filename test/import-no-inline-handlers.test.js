const { expect } = require("chai");
const fs = require("node:fs");
const path = require("node:path");

// Import page markup comes from the view and from HTMX responses built in the route factory (#307).
const SOURCES = ["src/views/CsvMappingView.ts", "src/adapters/BankImportRouteFactory.ts"];

describe("Import page has no inline handlers (#307)", () => {
  for (const source of SOURCES) {
    it(`${source} emits no onclick/onchange`, () => {
      const text = fs.readFileSync(path.join(__dirname, "..", source), "utf8");
      expect(text).to.not.match(/\bon(click|change)=/);
    });
  }
});
