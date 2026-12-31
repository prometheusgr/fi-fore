/** #2479: a rule's evidence before Save, in words: what it matches now, and what moves from where */

const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const { renderRuleEvidence } = require("../dist/views/components/RuleEvidence");

const words = (preview) => new JSDOM(`<p>${renderRuleEvidence(preview)}</p>`).window.document.querySelector("p").textContent;

const preview = (overrides = {}) => ({
  matches: 7,
  descriptions: ["Corner Bistro"],
  otherDescriptions: 0,
  firstDate: "2026-09-05",
  lastDate: "2026-12-05",
  alreadyHere: 7,
  moves: [],
  handSet: 0,
  categoryName: "Restaurants",
  ...overrides,
});

describe("Rule evidence (#2479)", () => {
  it("says nothing moves when every match is already here", () => {
    expect(words(preview())).to.equal(
      "Matches 7 charges now, all Corner Bistro, Sep 5 to Dec 5. All 7 are already Restaurants, so nothing moves. New imports file here.",
    );
  });

  it("lists where the charges would move from", () => {
    const text = words(preview({
      matches: 9,
      descriptions: ["Corner Bistro", "Bistro Bar", "Bistro Cart"],
      otherDescriptions: 2,
      alreadyHere: 2,
      moves: [{ from: "Uncategorized", count: 5 }, { from: "Dining", count: 2 }],
    }));
    expect(text).to.equal(
      "Matches 9 charges now: Corner Bistro, Bistro Bar, Bistro Cart and 2 more, Sep 5 to Dec 5. Save moves 7 here: 5 from Uncategorized, 2 from Dining. 2 are already Restaurants. New imports file here.",
    );
  });

  it("says one charge on one day, and the ones set by hand that stay", () => {
    const text = words(preview({ matches: 1, firstDate: "2026-12-05", lastDate: "2026-12-05", alreadyHere: 0, moves: [{ from: "Uncategorized", count: 1 }], handSet: 2 }));
    expect(text).to.equal(
      "Matches 1 charge now, Corner Bistro, on Dec 5. Save moves 1 here: 1 from Uncategorized. 2 you set by hand stay as they are. New imports file here.",
    );
  });

  it("says matches elsewhere stay put when nothing moves", () => {
    expect(words(preview({ matches: 3, alreadyHere: 1 }))).to.equal(
      "Matches 3 charges now, all Corner Bistro, Sep 5 to Dec 5. 1 is already Restaurants; the other 2 stay where they are. New imports file here.",
    );
  });

  it("says when it matches nothing yet", () => {
    expect(words(preview({ matches: 0, descriptions: [], firstDate: null, lastDate: null, alreadyHere: 0 }))).to.equal(
      "Matches no charges now. New imports that match file here.",
    );
  });

  it("escapes a description", () => {
    expect(renderRuleEvidence(preview({ descriptions: ["<b>"] }))).to.include("&lt;b&gt;");
  });
});
