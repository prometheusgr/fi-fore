const { expect } = require("chai");
const { filterLintable, baseFromArgs } = require("../scripts/lint-changed");

describe("lint-changed", () => {
  it("keeps first-party JS and TS files", () => {
    const files = [
      "src/services/Foo.ts",
      "public/app.js",
      "scripts/tool.mjs",
      "test/thing.test.js",
      "eslint.config.mts",
    ];

    expect(filterLintable(files)).to.deep.equal(files);
  });

  it("drops files ESLint does not lint", () => {
    expect(
      filterLintable(["AGENTS.md", "docs/x.md", "data/budget.sql", "package.json"]),
    ).to.deep.equal([]);
  });

  it("drops compiled output, dependencies and vendored libraries", () => {
    const files = [
      "dist/main.js",
      "node_modules/foo/index.js",
      "public/chart.js",
      "public/htmx.min.js",
      "src/server.ts",
    ];

    expect(filterLintable(files)).to.deep.equal(["src/server.ts"]);
  });

  it("normalizes Windows separators and dedupes", () => {
    const files = [
      "src\\routes\\things.ts",
      "src/routes/things.ts",
      "src\\views\\ThingView.ts",
    ];

    expect(filterLintable(files)).to.deep.equal([
      "src/routes/things.ts",
      "src/views/ThingView.ts",
    ]);
  });

  it("ignores blank entries", () => {
    expect(filterLintable(["", "  ", "src/index.ts"])).to.deep.equal([
      "src/index.ts",
    ]);
  });

  describe("baseFromArgs", () => {
    it("reads --base <ref>", () => {
      expect(baseFromArgs(["--base", "v0.8.1"], {})).to.equal("v0.8.1");
    });

    it("reads --base=<ref>", () => {
      expect(baseFromArgs(["--base=v0.8.1"], {})).to.equal("v0.8.1");
    });

    it("falls back to LINT_BASE", () => {
      expect(baseFromArgs([], { LINT_BASE: "v0.8.0" })).to.equal("v0.8.0");
    });

    it("prefers --base over LINT_BASE", () => {
      expect(baseFromArgs(["--base", "v0.8.1"], { LINT_BASE: "v0.8.0" })).to.equal(
        "v0.8.1",
      );
    });

    it("returns null when nothing sets a base", () => {
      expect(baseFromArgs([], {})).to.equal(null);
    });

    it("rejects --base with no ref", () => {
      expect(() => baseFromArgs(["--base"], {})).to.throw("--base");
    });
  });
});
