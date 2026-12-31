/** Canvas charts can't read var(--…): DesignTokens resolves the color tokens in the browser (#268). */

const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const source = fs.readFileSync(path.join(__dirname, "../public/design-tokens.js"), "utf8");

function loadTokens(rootStyle) {
  const dom = new JSDOM(`<!DOCTYPE html><html style="${rootStyle}"><body></body></html>`, { runScripts: "outside-only" });
  dom.window.eval(source);
  return dom.window.DesignTokens;
}

describe("DesignTokens (browser)", () => {
  const tokens = () => loadTokens("--needs: #4caf50; --chart-grid: rgba(0, 0, 0, 0.05); --short: #fff");

  it("reads a token's value", () => {
    expect(tokens().color("--needs")).to.equal("#4caf50");
  });

  it("applies an alpha to hex and rgb values", () => {
    expect(tokens().color("--needs", 0.4)).to.equal("rgba(76, 175, 80, 0.4)");
    expect(tokens().color("--short", 0.5)).to.equal("rgba(255, 255, 255, 0.5)");
    expect(tokens().color("--chart-grid", 0.3)).to.equal("rgba(0, 0, 0, 0.3)");
  });

  it("resolves a var(--…) reference and passes other colors through", () => {
    expect(tokens().resolve("var(--needs)")).to.equal("#4caf50");
    expect(tokens().resolve("var(--needs)", 0.2)).to.equal("rgba(76, 175, 80, 0.2)");
    expect(tokens().resolve("#123456", 0.5)).to.equal("rgba(18, 52, 86, 0.5)");
    expect(tokens().resolve("hsl(10, 70%, 50%)")).to.equal("hsl(10, 70%, 50%)");
  });
});
