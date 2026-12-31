/**
 * #378: Needs Review lists reviewed items behind "Show reviewed (N)", each
 * with one action that returns it to Needs Review.
 */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  generateNeedsReviewSection,
  generateReviewedList,
} = require("../../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-01";

const forecast = (id, category, amount, notes) => ({
  forecast_id: id,
  category,
  forecasted_amount: amount,
  frequency: "monthly",
  notes,
  is_matched: false,
  reviewed: true,
});

const transaction = (id, description, amount) => ({
  transaction_id: id,
  date: "2026-01-05",
  description,
  amount,
  category: "Dining",
  is_matched: false,
  reviewed: true,
});

function render(unmatchedForecasts, reviewed, options) {
  const html = generateNeedsReviewSection(unmatchedForecasts, [], MONTH, [], reviewed, options);
  return new JSDOM(html).window.document;
}

const renderRows = (reviewed) => new JSDOM(generateReviewedList(reviewed, MONTH)).window.document;

describe("Needs Review reviewed items (#378)", () => {
  const openForecast = { ...forecast(9, "Rent", -1000), reviewed: false };
  const reviewed = {
    forecasts: [forecast(3, "Gym", -50, "Monthly <fee>")],
    transactions: [transaction(7, "Coffee", -12)],
  };

  it("shows a collapsed 'Show reviewed (N)' list", () => {
    const doc = render([openForecast], reviewed);
    const list = doc.querySelector('[data-testid="reviewed-items"]');

    expect(list.tagName).to.equal("DETAILS");
    expect(list.hasAttribute("open")).to.equal(false);
    expect(list.querySelector("summary").textContent.trim()).to.equal("Show reviewed (2)");
  });

  it("defers its rows until it is opened (#1715)", () => {
    const doc = render([openForecast], reviewed);
    const list = doc.querySelector('[data-testid="reviewed-items"]');

    expect(list.querySelectorAll('[data-testid="txn-row"]')).to.have.lengthOf(0);
    expect(list.getAttribute("hx-get")).to.equal(`/api/needs-review/${MONTH}/reviewed`);
    expect(list.getAttribute("hx-trigger")).to.equal("toggle once");
    expect(list.getAttribute("hx-target")).to.equal("find .reviewed-items-body");
    expect(list.querySelector(".reviewed-items-body .loading-placeholder")).to.not.equal(null);
  });

  it("asks for the rows under the page's account filter (#1715)", () => {
    const doc = render([openForecast], reviewed, { accountTypes: ["cash", "credit"] });

    expect(doc.querySelector('[data-testid="reviewed-items"]').getAttribute("hx-get")).to.equal(
      `/api/needs-review/${MONTH}/reviewed?accountTypes=cash&accountTypes=credit`,
    );
  });

  it("offers one data-action per item to return it to Needs Review", () => {
    const doc = renderRows(reviewed);
    const buttons = [...doc.querySelectorAll('[data-testid="txn-row"] button[data-action="unmark-reviewed"]')];

    expect(buttons.map((b) => ({ ...b.dataset }))).to.deep.equal([
      { action: "unmark-reviewed", forecastId: "3", month: MONTH },
      { action: "unmark-reviewed", transactionId: "7", month: MONTH },
    ]);
    expect(buttons.every((b) => b.textContent.trim() === "Return to Needs Review")).to.equal(true);
    expect(buttons.some((b) => b.hasAttribute("onclick"))).to.equal(false);
  });

  it("escapes item text", () => {
    const list = renderRows(reviewed).querySelector('[data-testid="reviewed-rows"]');

    expect(list.textContent).to.include("Monthly <fee>");
    expect(list.querySelector("fee")).to.equal(null);
  });

  it("still lists reviewed items when nothing is left to review", () => {
    const doc = render([], reviewed);

    expect(doc.querySelector('[data-testid="reviewed-items"] summary').textContent.trim()).to.equal(
      "Show reviewed (2)",
    );
  });

  it("doesn't claim everything is matched when some items were only reviewed", () => {
    const doc = render([], reviewed);
    const message = doc.querySelector(".all-reconciled-message p").textContent.trim();

    expect(message).to.equal("Nothing left to review: every item is matched or reviewed.");
  });

  it("finishes in a success alert, not the yellow Needs Review box (#1054)", () => {
    const doc = render([], reviewed);

    expect(doc.querySelector(".alert.alert-success .all-reconciled-message, .alert.alert-success.all-reconciled-message")).to.not.equal(null);
    expect(doc.querySelector("#needs-review-section").classList.contains("is-done")).to.equal(true);
    expect(doc.querySelector("#needs-review-section").classList.contains("needs-review-section")).to.equal(true);
  });

  it("opens the month-over-month link at the top of the page (#1054)", () => {
    const doc = render([], reviewed);
    const link = doc.querySelector('[data-testid="empty-state-action"]');

    expect(link.getAttribute("hx-swap")).to.include("show:window:top");
  });

  it("has no reviewed list when nothing was reviewed", () => {
    const doc = render([openForecast], { forecasts: [], transactions: [] });

    expect(doc.querySelector('[data-testid="reviewed-items"]')).to.equal(null);
  });

  it("wires Mark as Reviewed through data-action, not an inline handler", () => {
    const doc = render([openForecast], reviewed);
    const button = doc.querySelector('[data-action="mark-reviewed"]');

    expect(button.dataset.month).to.equal(MONTH);
    expect(button.hasAttribute("onclick")).to.equal(false);
    expect(button.textContent).to.include("Mark as Reviewed");
  });
});
