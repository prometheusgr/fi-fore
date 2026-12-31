const { expect } = require("chai");
const fs = require("fs");
const path = require("path");
const { ESLint } = require("eslint");

// #1639: services, repositories and models never depend on views.

const ROOT = path.join(__dirname, "../..");

const RESTRICTED_IMPORT_RULES = ["no-restricted-imports", "@typescript-eslint/no-restricted-imports"];

async function layeringErrors(code, filePath) {
  const [result] = await new ESLint({ cwd: ROOT }).lintText(code, { filePath: path.join(ROOT, filePath) });
  return result.messages.filter((m) => RESTRICTED_IMPORT_RULES.includes(m.ruleId) && m.severity === 2);
}

describe("layering lint (#1639)", function () {
  this.timeout(60000);

  for (const file of ["src/services/probe.ts", "src/repositories/probe.ts", "src/models/probe.ts"]) {
    it(`${file} may not import from views`, async () => {
      const code = 'import type { BudgetRatioSummary } from "../views/BudgetRatioSummaryWidget";\nexport type X = BudgetRatioSummary;\n';
      expect(await layeringErrors(code, file)).to.have.length(1);
    });
  }

  it("a view may still import from models", async () => {
    const code = 'import type { BudgetRatioSummary } from "../models/BudgetRatio";\nexport type X = BudgetRatioSummary;\n';
    expect(await layeringErrors(code, "src/views/probe.ts")).to.deep.equal([]);
  });

  // #1723: views render data; business rules and shared constants come from services or models.
  it("a view may not import a value from services", async () => {
    const code = 'import { mixVerdict } from "../services/monthMixForecast";\nexport const x = mixVerdict;\n';
    expect(await layeringErrors(code, "src/views/probe.ts")).to.have.length(1);
  });

  it("a nested view component may not import a value from services", async () => {
    const code = 'import { bucketKey } from "../../services/defaultCategoryBuckets";\nexport const x = bucketKey;\n';
    expect(await layeringErrors(code, "src/views/components/probe.ts")).to.have.length(1);
  });

  it("a view may import a type from services", async () => {
    const code = 'import type { ComingUpItem } from "../services/comingUp";\nexport type X = ComingUpItem;\n';
    expect(await layeringErrors(code, "src/views/probe.ts")).to.deep.equal([]);
  });

  it("lists only views that still import a service value in the baseline (#1723)", async () => {
    const config = fs.readFileSync(path.join(ROOT, "eslint.config.mts"), "utf8");
    const list = /VIEW_SERVICE_IMPORT_BASELINE = \[([^\]]*)\]/.exec(config)[1];
    const files = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const results = await new ESLint({ cwd: ROOT }).lintFiles(files.map((file) => path.join(ROOT, file)));
    const clean = results
      .filter((r) => !r.messages.some((m) => m.ruleId === "@typescript-eslint/no-restricted-imports"))
      .map((r) => path.relative(ROOT, r.filePath));
    expect(clean, "drop these from VIEW_SERVICE_IMPORT_BASELINE").to.deep.equal([]);
  });
});
