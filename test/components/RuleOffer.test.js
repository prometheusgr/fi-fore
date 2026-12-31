const { expect } = require("chai");
const { JSDOM } = require("jsdom");
const {
  renderRuleOfferBar,
  renderRuleOfferPreview,
  getRuleOfferStyles,
  ruleOfferHeading,
  renderRuleSavedNotice,
  renderRuleUndoneNotice,
} = require("../../dist/views/components/RuleOffer");

function parse(html) {
  return JSDOM.fragment(html).firstElementChild;
}

const offer = {
  transactionId: 55,
  description: "VONS #2103 05/12",
  pattern: "VONS",
  categoryId: 7,
  categoryName: "Groceries",
  count: 41,
  handSetCount: 0,
  examples: [],
  coversEdited: true,
};

describe("RuleOffer component (#538)", () => {
  describe("renderRuleOfferBar", () => {
    it("asks to always categorize the description, with the count of other rows", () => {
      const bar = parse(renderRuleOfferBar(offer));

      expect(bar.dataset.testid).to.equal("rule-offer-bar");
      expect(bar.getAttribute("role")).to.equal("region");
      expect(bar.getAttribute("aria-live")).to.equal("polite");
      expect(bar.querySelector(".rule-offer-heading").textContent).to.equal(
        "Always categorize “VONS #2103 05/12” as Groceries?",
      );
      expect(bar.querySelector('[data-testid="rule-offer-count"]').textContent).to.equal(
        "41 other transactions will change.",
      );
      expect(bar.dataset.description).to.equal("VONS #2103 05/12");
      expect(bar.dataset.transactionId).to.equal("55");
      expect(bar.dataset.categoryId).to.equal("7");
    });

    it("holds the pattern in a labelled field, prefilled, with a way back to the full description (#767)", () => {
      const bar = parse(renderRuleOfferBar(offer));

      const input = bar.querySelector('[data-testid="rule-offer-pattern"]');
      expect(input.tagName).to.equal("INPUT");
      expect(input.value).to.equal("VONS");
      expect(bar.querySelector(`label[for="${input.id}"]`)).to.not.equal(null);
      const full = bar.querySelector('[data-testid="rule-offer-pattern-full"]');
      expect(full.textContent).to.equal("Use full description");
      expect(full.dataset.action).to.equal("rule-offer-pattern-full");
      expect(full.getAttribute("type")).to.equal("button");
      expect(bar.querySelector('[data-testid="rule-offer-count"]')).to.not.equal(null);
    });

    it("escapes the pattern in the field", () => {
      const bar = parse(renderRuleOfferBar({ ...offer, pattern: `"><img src=x>` }));

      expect(bar.querySelector("img")).to.equal(null);
      expect(bar.querySelector('[data-testid="rule-offer-pattern"]').value).to.equal(`"><img src=x>`);
    });

    it("offers Always do this as the one primary action and Just this one beside it", () => {
      const bar = parse(renderRuleOfferBar(offer));

      const always = bar.querySelector('[data-testid="rule-offer-always"]');
      const once = bar.querySelector('[data-testid="rule-offer-once"]');
      expect(always.textContent).to.equal("Always do this");
      expect(always.className).to.equal("btn btn-primary");
      expect(always.dataset.action).to.equal("rule-offer-always");
      expect(once.textContent).to.equal("Just this one");
      expect(once.className).to.equal("btn btn-secondary");
      expect(once.dataset.action).to.equal("rule-offer-once");
      expect(bar.querySelectorAll("[onclick]")).to.have.length(0);
    });

    it("says one in the singular", () => {
      const bar = parse(renderRuleOfferBar({ ...offer, count: 1, handSetCount: 1 }));

      expect(bar.querySelector('[data-testid="rule-offer-count"]').textContent).to.equal(
        "1 other transaction will change. 1 you set by hand stays as it is.",
      );
    });

    it("says hand-set rows stay as they are", () => {
      const bar = parse(renderRuleOfferBar({ ...offer, handSetCount: 3 }));

      expect(bar.querySelector('[data-testid="rule-offer-count"]').textContent).to.equal(
        "41 other transactions will change. 3 you set by hand stay as they are.",
      );
    });

    it("asks about future transactions and drops the count line when nothing else matches", () => {
      const bar = parse(renderRuleOfferBar({ ...offer, count: 0, handSetCount: 2 }));

      expect(bar.querySelector(".rule-offer-heading").textContent).to.equal(
        "Always categorize future “VONS #2103 05/12” as Groceries?",
      );
      expect(bar.querySelector('[data-testid="rule-offer-count"]')).to.equal(null);
    });

    it("escapes the description and category", () => {
      const bar = parse(
        renderRuleOfferBar({
          ...offer,
          description: `<img src=x onerror=alert(1)> "Joe's"`,
          categoryName: "<b>Food</b>",
        }),
      );

      expect(bar.querySelector("img, b")).to.equal(null);
      expect(bar.dataset.description).to.equal(`<img src=x onerror=alert(1)> "Joe's"`);
      expect(bar.querySelector(".rule-offer-heading").textContent).to.include("<b>Food</b>");
    });

    it("holds a hidden error slot for a failed save", () => {
      const error = parse(renderRuleOfferBar(offer)).querySelector(
        '[data-testid="rule-offer-error"]',
      );

      expect(error.className).to.equal("alert alert-error");
      expect(error.hidden).to.equal(true);
    });

    it("labels itself a rule suggestion so the cue is not colour alone (#940)", () => {
      for (const variant of [undefined, "change"]) {
        const bar = parse(renderRuleOfferBar({ ...offer, variant, ruleId: 3 }));
        const label = bar.querySelector('[data-testid="rule-offer-label"]');
        expect(label.textContent).to.equal("Rule suggestion");
      }
    });
  });

  describe("getRuleOfferStyles (#940)", () => {
    const css = getRuleOfferStyles();

    it("marks the bar with a thick accent edge and a tinted background", () => {
      const rule = css.match(/\.rule-offer-bar \{[^}]*\}/)[0];
      expect(rule).to.match(/border-left:\s*6px solid var\(--primary-color\)/);
      expect(rule).to.match(/background:\s*var\(--accent-bg\)/);
    });

    it("plays one entrance cue and drops it under reduced motion", () => {
      expect(css).to.match(/@keyframes rule-offer-arrive/);
      expect(css).to.match(/animation:\s*rule-offer-arrive [\d.]+s ease-out 1/);
      const reduced = css.match(
        /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\.rule-offer-bar \{\s*animation:\s*none;/,
      );
      expect(reduced).to.not.equal(null);
    });
  });

  describe("renderRuleOfferPreview (#767)", () => {
    const text = (html, testid) =>
      parse(`<div>${html}</div>`).querySelector(`[data-testid="${testid}"]`)?.textContent;

    it("lists the other descriptions the pattern matches", () => {
      const html = renderRuleOfferPreview({
        ...offer,
        examples: ["VONS #2104 05/19", "VONS EXPRESS"],
      });

      expect(text(html, "rule-offer-examples")).to.equal(
        "Also matches “VONS #2104 05/19”, “VONS EXPRESS”.",
      );
    });

    it("leaves the examples out when there are none", () => {
      expect(text(renderRuleOfferPreview(offer), "rule-offer-examples")).to.equal(undefined);
    });

    it("escapes the examples", () => {
      const html = renderRuleOfferPreview({ ...offer, examples: ["<b>x</b>"] });

      expect(parse(`<div>${html}</div>`).querySelector("b")).to.equal(null);
    });

    it("drops the count line when nothing else matches", () => {
      expect(text(renderRuleOfferPreview({ ...offer, count: 0 }), "rule-offer-count")).to.equal(undefined);
    });

    it("gives the reason, not a count, when the pattern misses the row just edited", () => {
      const html = renderRuleOfferPreview({ ...offer, coversEdited: false });

      expect(text(html, "rule-offer-disabled-reason")).to.equal(
        "This pattern doesn't match this transaction.",
      );
      expect(text(html, "rule-offer-count")).to.equal(undefined);
    });
  });

  describe("ruleOfferHeading (#767)", () => {
    it("names the description, and says future when nothing else matches", () => {
      expect(ruleOfferHeading(offer)).to.equal("Always categorize “VONS #2103 05/12” as Groceries?");
      expect(ruleOfferHeading({ ...offer, count: 0 })).to.equal(
        "Always categorize future “VONS #2103 05/12” as Groceries?",
      );
    });
  });

  describe("renderRuleSavedNotice", () => {
    it("says how many changed and offers Undo for the rule", () => {
      const notice = parse(renderRuleSavedNotice(12, 41));

      expect(notice.dataset.testid).to.equal("rule-notice");
      expect(notice.getAttribute("role")).to.equal("status");
      expect(notice.textContent.replace(/\s+/g, " ").trim()).to.equal(
        "Rule saved. 41 changed. Undo",
      );
      const undo = notice.querySelector('[data-testid="rule-notice-undo"]');
      expect(undo.dataset.action).to.equal("rule-undo");
      expect(undo.dataset.ruleId).to.equal("12");
    });

    it("leaves the count out when nothing changed", () => {
      const notice = parse(renderRuleSavedNotice(12, 0));

      expect(notice.textContent.replace(/\s+/g, " ").trim()).to.equal("Rule saved. Undo");
    });
  });

  describe("renderRuleUndoneNotice", () => {
    const text = (html) => parse(html).textContent.replace(/\s+/g, " ").trim();

    it("names the category the rows went back to", () => {
      const restored = [
        { id: 1, category: "Uncategorized" },
        { id: 2, category: "Uncategorized" },
      ];

      expect(text(renderRuleUndoneNotice(restored))).to.equal(
        "Rule undone. 2 back to Uncategorized.",
      );
      expect(parse(renderRuleUndoneNotice(restored)).querySelector("button")).to.equal(null);
    });

    it("counts rows that went back to different categories", () => {
      const restored = [
        { id: 1, category: "Uncategorized" },
        { id: 2, category: "Merchandise" },
      ];

      expect(text(renderRuleUndoneNotice(restored))).to.equal(
        "Rule undone. 2 changed back.",
      );
    });

    it("says only that the rule is undone when no rows moved", () => {
      expect(text(renderRuleUndoneNotice([]))).to.equal("Rule undone.");
    });
  });
});
