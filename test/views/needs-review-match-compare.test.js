// #2383: a suggested row lines the charge over its plan item, field by field, with chips saying what matched.
const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { generateNeedsReviewSection } = require("../../dist/views/reconciliation/sections/NeedsReviewSection");

const MONTH = "2026-11";
const LONG = "POS DEBIT CITY OF SPRINGFIELD POWER & WATER UTILITIES ONLINE PAYMENT REF 99-1234-55 SPRINGFIELD IL 62701 <THANK YOU>";

const forecast = (extra = {}) => ({
  forecast_id: 1, category: "Utilities", forecasted_amount: -160, frequency: "monthly", notes: "Power and water",
  account_type: "credit", is_matched: false, ...extra,
});
const charge = (extra = {}) => ({
  transaction_id: 11, date: "2026-11-12", account: "Everyday Checking", account_type: "cash", description: LONG,
  amount: -168.31, category: "Utilities", effective_rule_category_name: "Needs", is_matched: false, ...extra,
});
// The runs matchEvidence gives: each [spelling, word] pair at its place in the text.
const runs = (text, ...pairs) =>
  pairs.map(([spelling, word]) => ({ word, start: text.indexOf(spelling), end: text.indexOf(spelling) + spelling.length }));
const nameEvidence = (chargeText, chargePairs, planText, planPairs, scored = true) => ({
  charge: [...new Set(chargePairs.map(([, w]) => w))], plan: [...new Set(planPairs.map(([, w]) => w))],
  chargeRuns: runs(chargeText, ...chargePairs), planRuns: runs(planText, ...planPairs), scored,
});
const evidence = (extra = {}) => ({
  name: nameEvidence(LONG, [["POWER", "power"], ["WATER", "water"]], "Power and water", [["Power", "power"], ["water", "water"]]),
  amountGap: 8.31, accountType: { plan: "credit", charge: "cash" }, ...extra,
});
const suggestion = (extra = {}) => ({
  forecast_item_id: 1, transaction_id: 11, confidence: 80, reason: "match", forecast_category: "Utilities",
  forecast_amount: -160, transaction_date: "2026-11-12", transaction_description: LONG, transaction_amount: -168.31,
  amount_difference: 8.31, evidence: evidence(), ...extra,
});

function suggestedRow({ f = forecast(), t = charge(), s = suggestion() } = {}) {
  const html = generateNeedsReviewSection([f], [t], MONTH, [s]);
  const doc = new JSDOM(html).window.document;
  return doc.querySelector('[data-testid="review-group-suggested"] [data-testid="txn-row"]');
}

const text = (el) => el.textContent.replace(/\s+/g, " ").trim();
const cells = (row) => [...row.querySelector(".match-cmp").children];
const line = (row, side) => cells(row).slice(side === "charge" ? 0 : 4, side === "charge" ? 4 : 8);
const chips = (row) => [...row.querySelectorAll(".match-verdict li")].map((li) => [li.className, text(li)]);

describe("Match suggested: charge over plan (#2383)", () => {
  it("lines the charge up over the plan item: label, name, date and account, amount", () => {
    const row = suggestedRow();

    expect(line(row, "charge").map(text)).to.deep.equal(["Charge", LONG, "Date and account: Nov 12 · Everyday Checking · Cash", "-$168.31"]);
    expect(line(row, "plan").map(text)).to.deep.equal(["Plan", "Power and water", "Account type: Credit", "-$160.00"]);
  });

  it("calls money coming in a deposit, not a charge", () => {
    const row = suggestedRow({ f: forecast({ forecasted_amount: 2000 }), t: charge({ amount: 2100 }) });
    expect(text(line(row, "charge")[0])).to.equal("Deposit");
  });

  it("drops the muted why after the description: the plan is a line of its own", () => {
    expect(suggestedRow().querySelector(".txn-row-why")).to.equal(null);
  });

  it("keeps category and bucket on the facts line, without repeating the charge's date and account", () => {
    const facts = [...suggestedRow().querySelectorAll('[data-testid="txn-row-facts"] [data-fact]')].map((c) => c.dataset.fact);
    expect(facts).to.deep.equal(["category", "bucket"]);
  });

  it("highlights the words both names share, on each side", () => {
    const row = suggestedRow();
    const marks = (side) => [...line(row, side)[1].querySelectorAll("mark")].map(text);
    expect(marks("charge")).to.deep.equal(["POWER", "WATER"]);
    expect(marks("plan")).to.deep.equal(["Power", "water"]);
  });

  it("says in words which fields matched and by how much the others differ", () => {
    expect(chips(suggestedRow())).to.deep.equal([
      ["is-ok", "name: Power water"],
      ["is-off", "$8.31 more than plan"],
      ["is-off", "Cash, plan says Credit"],
    ]);
  });

  it("reads green for the same amount and the planned account type", () => {
    const s = suggestion({ evidence: evidence({ amountGap: 0, accountType: { plan: "credit", charge: "credit" } }) });
    expect(chips(suggestedRow({ s })).slice(1)).to.deep.equal([
      ["is-ok", "same amount"],
      ["is-ok", "Credit, as planned"],
    ]);
  });

  it("says a charge under plan is less, and names that the names differ", () => {
    const s = suggestion({ evidence: { name: { charge: [], plan: [], chargeRuns: [], planRuns: [], scored: false }, amountGap: -10 } });
    expect(chips(suggestedRow({ s }))).to.deep.equal([
      ["is-off", "different name"],
      ["is-off", "$10.00 less than plan"],
    ]);
  });

  it("leaves out a field the plan doesn't store", () => {
    const row = suggestedRow({ f: forecast({ notes: "", account_type: undefined }), s: suggestion({ evidence: { amountGap: 0 } }) });
    expect(chips(row)).to.deep.equal([["is-ok", "same amount"]]);
    expect(line(row, "plan").map(text)).to.deep.equal(["Plan", "Utilities", "", "-$160.00"]);
  });

  it("never lets colour speak alone: a chip is its words, its icon drawn by the stylesheet", () => {
    const list = suggestedRow().querySelector(".match-verdict");
    expect(list.getAttribute("aria-label")).to.equal("Why it matches");
    for (const li of list.querySelectorAll("li")) expect(li.children).to.have.length(0);
  });

  it("keeps the Suggested tag for a row Accept all takes", () => {
    const row = suggestedRow({ s: suggestion({ bulk_acceptable: true }) });
    expect(row.querySelector(".match-verdict").textContent).to.match(/Suggested/i);
  });

  it("finds names the scorer joins across an apostrophe or ampersand", () => {
    const f = forecast({ notes: "AT&T" });
    const t = charge({ description: "AT&T WIRELESS 1234" });
    const s = suggestion({ evidence: evidence({ name: nameEvidence("AT&T WIRELESS 1234", [["AT&T", "att"]], "AT&T", [["AT&T", "att"]]) }) });
    const row = suggestedRow({ f, t, s });
    expect([...line(row, "plan")[1].querySelectorAll("mark")].map(text)).to.deep.equal(["AT&T"]);
    expect(chips(row)[0]).to.deep.equal(["is-ok", "name: AT&T"]);
  });

  it("names only the matched words on the chip, not the plan words between them", () => {
    const f = forecast({ notes: "Netflix family plan via Spotify" });
    const s = suggestion({ evidence: evidence({ name: nameEvidence(LONG, [], "Netflix family plan via Spotify", [["Netflix", "netflix"], ["Spotify", "spotify"]]) }) });
    expect(chips(suggestedRow({ f, s }))[0]).to.deep.equal(["is-ok", "name: Netflix Spotify"]);
  });

  it("reads amber when the names share words the scorer gave no points, and names each word once", () => {
    const f = forecast({ notes: "Water / water bill" });
    const s = suggestion({ evidence: evidence({ name: nameEvidence(LONG, [], "Water / water bill", [["Water", "water"], ["water", "water"]], false) }) });
    expect(chips(suggestedRow({ f, s }))[0]).to.deep.equal(["is-off", "name in part: Water"]);
  });

  it("names the date, account and type fields for a screen reader", () => {
    const row = suggestedRow();
    expect(line(row, "charge")[2].querySelector(".sr-only").textContent).to.equal("Date and account: ");
    expect(line(row, "plan")[2].querySelector(".sr-only").textContent).to.equal("Account type: ");
  });

  it("escapes the bank's text", () => {
    expect(line(suggestedRow(), "charge")[1].innerHTML).to.include("&lt;THANK YOU&gt;");
  });
});
