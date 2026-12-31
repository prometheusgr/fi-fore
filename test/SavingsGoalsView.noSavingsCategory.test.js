// #2477: buckets are set only on Categories, so a household with no Savings category is sent there.
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderSavingsGoals } = require("../dist/views/SavingsGoalsView");

describe("Savings goals with no Savings category (#2477)", () => {
  it("links to Categories, where a category's bucket is set", () => {
    const html = renderSavingsGoals({ goals: [], categories: [], accounts: [], currentMonth: "2026-12" });
    const reason = new JSDOM(html).window.document.querySelector('[data-testid="goals-disabled-reason"]');
    expect(reason.textContent).to.equal("No category is in your Savings bucket yet. Set one on Categories.");
    expect(reason.querySelector("a").getAttribute("href")).to.equal("/api/categories");
  });
});
