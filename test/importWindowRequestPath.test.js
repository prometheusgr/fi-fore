const { expect } = require("chai");
const { importWindowRequestPath } = require("../dist/views/ImportHubView");

describe("importWindowRequestPath: which page the Import window opens (#2396)", () => {
  const hub = "/api/import?standalone=true";

  it("opens the hub when no page is named", () => {
    expect(importWindowRequestPath(undefined)).to.equal(hub);
    expect(importWindowRequestPath(42)).to.equal(hub);
  });

  it("opens the named page of the Import window, option and account included", () => {
    const page = "/api/import?standalone=true&option=csv&select=7";
    expect(importWindowRequestPath(page)).to.equal(page);
  });

  it("falls back to the hub for anything that is not an Import window page", () => {
    for (const bad of ["/api/import", "/api/transactions?standalone=true", "https://evil.example/api/import?standalone=true", "//evil.example/api/import?standalone=true", "api/import?standalone=true"]) {
      expect(importWindowRequestPath(bad), bad).to.equal(hub);
    }
  });
});
