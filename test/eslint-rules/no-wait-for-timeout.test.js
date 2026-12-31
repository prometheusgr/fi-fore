const { expect } = require("chai");
const path = require("path");
const { ESLint } = require("eslint");

// #1722: e2e specs wait on a real signal, never a fixed sleep.

const ROOT = path.join(__dirname, "../..");

async function sleepErrors(code, filePath) {
  const [result] = await new ESLint({ cwd: ROOT }).lintText(code, { filePath: path.join(ROOT, filePath) });
  return result.messages.filter((m) => m.ruleId === "no-restricted-syntax" && m.severity === 2);
}

describe("no waitForTimeout in e2e specs (#1722)", function () {
  this.timeout(60000);

  it("errors on page.waitForTimeout in a spec", async () => {
    const code = "export async function probe(page: { waitForTimeout(ms: number): Promise<void> }) {\n  await page.waitForTimeout(500);\n}\n";
    expect(await sleepErrors(code, "test/e2e/probe.spec.ts")).to.have.length(1);
  });

  it("errors on waitForTimeout through any receiver, such as a second page", async () => {
    const code = "export async function probe(other: { waitForTimeout(ms: number): Promise<void> }) {\n  await other.waitForTimeout(100);\n}\n";
    expect(await sleepErrors(code, "test/e2e/helpers/probe.ts")).to.have.length(1);
  });

  it("allows auto-waiting assertions", async () => {
    const code = "export async function probe(page: { waitForResponse(p: string): Promise<void> }) {\n  await page.waitForResponse(\"/api\");\n}\n";
    expect(await sleepErrors(code, "test/e2e/probe.spec.ts")).to.deep.equal([]);
  });

  it("the e2e tree has no waitForTimeout left", async () => {
    const results = await new ESLint({ cwd: ROOT }).lintFiles([path.join(ROOT, "test/e2e")]);
    const offenders = results
      .filter((r) => r.messages.some((m) => m.ruleId === "no-restricted-syntax" && /waitForTimeout/.test(m.message)))
      .map((r) => path.relative(ROOT, r.filePath));
    expect(offenders).to.deep.equal([]);
  });
});
