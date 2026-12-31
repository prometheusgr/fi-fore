const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateBudgetRuleConfigView } = require("../../dist/views/BudgetRuleConfigView");

describe("Budget rule config: the account defaults a row's bucket picker links to (#2424)", () => {
  it("has the account-defaults anchor on its Account Defaults section", () => {
    const html = generateBudgetRuleConfigView({
      budgetRules: [],
      activeRule: { id: 1, name: "50/30/20", categories: [{ id: 2, name: "Needs", percentage: 50 }] },
      categories: [],
      accounts: [{ id: 1, name: "Checking", account_type: "cash" }],
      mappings: [],
      offAmountPercent: 10,
    });
    const section = new JSDOM(html).window.document.getElementById("account-defaults");

    expect(section.querySelector("h2").textContent.trim()).to.equal("Account Defaults");
  });
});
