const { expect } = require("chai");
const path = require("path");
const { ESLint, Linter } = require("eslint");
const rule = require("../../eslint-rules/max-lines-per-logic-function");
const baseline = require("../../eslint-rules/function-size-baseline.json");

const ROOT = path.join(__dirname, "../..");
const SIZE_RULES = new Set(["complexity", "size/max-lines-per-logic-function"]);

function longFunction(name, lines) {
  return [`function ${name}() {`, ...Array.from({ length: lines }, (_, i) => `  const v${i} = ${i};`), "}", ""].join("\n");
}

function lintWithRule(code) {
  return new Linter().verify(
    code,
    {
      plugins: { local: { rules: { "max-lines-per-logic-function": rule } } },
      rules: { "local/max-lines-per-logic-function": ["warn", { max: 5 }] },
    },
    "file.js",
  );
}

async function sizeWarnings(code, filePath) {
  const [result] = await new ESLint({ cwd: ROOT }).lintText(code, { filePath: path.join(ROOT, filePath) });
  return result.messages.filter((message) => SIZE_RULES.has(message.ruleId));
}

async function offendingFiles(files) {
  const results = await new ESLint({ cwd: ROOT }).lintFiles(files.map((file) => path.join(ROOT, file)));
  return results
    .filter((result) => result.messages.some((message) => SIZE_RULES.has(message.ruleId)))
    .map((result) => path.relative(ROOT, result.filePath).replace(/\\/g, "/"));
}

describe("local/max-lines-per-logic-function", () => {
  it("reports a long function", () => {
    expect(lintWithRule(longFunction("render", 10))).to.have.length(1);
  });

  it("skips CSS-string functions named get*Styles or generate*Styles", () => {
    expect(lintWithRule(longFunction("getYearsStyles", 10))).to.deep.equal([]);
    expect(lintWithRule(longFunction("generateNavigationStyles", 10))).to.deep.equal([]);
    expect(lintWithRule(`const getCardStyles = () => {\n${"  1;\n".repeat(10)}};\n`)).to.deep.equal([]);
  });
});

describe("function size lint (#1652)", function () {
  this.timeout(60000);

  it("warns, not errors, when a function in src/ crosses the complexity line", async () => {
    const branches = Array.from({ length: 31 }, (_, i) => `  if (x === ${i}) return ${i};`).join("\n");
    const warnings = await sizeWarnings(`export function pick(x: number): number {\n${branches}\n  return -1;\n}\n`, "src/services/probe.ts");
    expect(warnings.map((w) => [w.ruleId, w.severity])).to.deep.equal([["complexity", 1]]);
  });

  it("warns when a public/ function crosses the length line", async () => {
    const warnings = await sizeWarnings(longFunction("initProbe", 160), "public/probe.js");
    expect(warnings.map((w) => [w.ruleId, w.severity])).to.deep.equal([["size/max-lines-per-logic-function", 1]]);
  });

  it("lists only files that still have an oversized function, sorted", async () => {
    const stillOffending = await offendingFiles(baseline);
    expect(baseline.filter((file) => !stillOffending.includes(file)), "remove these from eslint-rules/function-size-baseline.json").to.deep.equal([]);
    expect(baseline).to.deep.equal([...baseline].sort());
  });
});
