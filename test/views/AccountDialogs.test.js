const { expect } = require("chai");
const { renderAccountDialogs } = require("../../dist/views/accounts/AccountDialogs");

const category = (id, name, depth = 0, children = []) => ({ id, name, path: name, depth, parent_id: null, children });

describe("Account Create/Edit dialog's loan fields (#2729)", () => {
  const html = renderAccountDialogs({
    banks: [],
    loanPaymentChoices: [{ id: 10, label: "Mortgage", amount: -1650, frequency: "monthly" }],
    today: "2026-12-23",
    categories: [],
  });

  it("has a maturity-month input inside the loan fieldset", () => {
    expect(html).to.match(/<input[^>]*type="month"[^>]*name="maturity_month"/);
    expect(html).to.include('<label for="loanMaturity"');
  });

  it("has a term-years select with the standard choices and a custom option", () => {
    expect(html).to.match(/<select[^>]*name="term_years"/);
    expect(html).to.include('<label for="loanTermYears"');
    expect(html).to.include(">30 years<");
    expect(html).to.include(">25 years<");
    expect(html).to.include(">20 years<");
    expect(html).to.include(">15 years<");
  });

  it("shows the payment dropdown with the choices", () => {
    expect(html).to.include("Mortgage");
  });
});

describe("Account Create/Edit dialog's Pays for dropdown (#2737)", () => {
  const html = renderAccountDialogs({
    banks: [],
    loanPaymentChoices: [{ id: 10, label: "Mortgage", amount: -1650, frequency: "monthly" }],
    today: "2026-12-23",
    categories: [],
    ownedAssetChoices: [
      { id: 1, name: "123 Main St", kind: "home" },
      { id: 2, name: "2019 Civic", kind: "car" },
    ],
  });

  it("has a Pays for select inside the loan fieldset", () => {
    expect(html).to.match(/<select[^>]*name="pays_for_asset_id"/);
    expect(html).to.include('<label for="loanPaysFor"');
  });

  it("lists owned things as options", () => {
    expect(html).to.include("123 Main St");
    expect(html).to.include("2019 Civic");
  });

  it("has a — (none) default and a + Add option", () => {
    expect(html).to.match(/<option value=""[^>]*>—<\/option>/);
    expect(html).to.include("+ Add something you own");
  });

  it("omits the dropdown when no owned asset choices are provided", () => {
    const noOwned = renderAccountDialogs({
      banks: [],
      loanPaymentChoices: [],
      today: "2026-12-23",
      categories: [],
    });
    expect(noOwned).to.not.match(/<select[^>]*name="pays_for_asset_id"/);
  });
});

describe("Account Create/Edit dialog's import settings (#2686)", () => {
  const html = renderAccountDialogs({
    banks: [],
    loanPaymentChoices: [],
    today: "2026-12-23",
    categories: [category(1, "Savings", 0, [category(2, "Retirement Contributions", 1)])],
  });

  it("offers Skip Needs Review as a labelled checkbox, off unless Edit fills it", () => {
    expect(html).to.match(/<input type="checkbox" id="accountAutoReconcile" name="auto_reconcile" value="true"[^>]*>/);
    expect(html).to.not.match(/id="accountAutoReconcile"[^>]*checked/);
    expect(html).to.include('<label for="accountAutoReconcile"');
  });

  it("offers every category, by id, as the default, with none chosen first", () => {
    expect(html).to.match(/<select id="accountDefaultCategory" name="default_category_id"[^>]*>\s*<option value="">None<\/option>/);
    expect(html).to.match(/<option value="1"[^>]*>Savings<\/option>/);
    expect(html).to.match(/<option value="2"[^>]*>\u00a0\u00a0Retirement Contributions<\/option>/);
    expect(html).to.include('<label for="accountDefaultCategory"');
  });
});
