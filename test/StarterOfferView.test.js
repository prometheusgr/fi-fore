const { expect } = require("chai");
const { generateStarterOffer } = require("../dist/views/StarterOfferView");
const { generateCategoryEditView } = require("../dist/views/CategoryEditView");

const categoriesPage = (starterOffer) =>
  generateCategoryEditView({
    answer: { inUse: 0, unused: 0, rules: 0, ruleCharges: 0, merchants: 0 },
    show: "in-use",
    q: "",
    counts: { "to-sort": 0, "in-use": 0, "with-rules": 0, assumed: 0, unused: 0, all: 0 },
    groups: [],
    buckets: [],
    categories: [],
    tree: [],
    toSort: { groups: [], scope: null },
    fileTargets: [],
    starterOffer,
  });

// #936: the Categories notice and the preview modal are pure HTML from the #933 plan.
const noFollows = { transactions: 0, forecasts: 0, rules: 0, notes: 0 };
const line = (overrides) => ({
  key: "home mortgage",
  kind: "rename",
  from: "Mortgages",
  to: "Home Mortgage",
  parent: "Home",
  createsParent: true,
  bucket: "Needs",
  follows: { ...noFollows, transactions: 212, forecasts: 3, rules: 1 },
  coveredByBudgetOf: null,
  ...overrides,
});
const move = (overrides) =>
  line({ key: "rent", kind: "move", from: "Rent", to: "Rent", createsParent: false, follows: noFollows, ...overrides });
const add = (overrides) =>
  line({ key: "hoa", kind: "add", from: null, to: "HOA", createsParent: false, follows: noFollows, ...overrides });
const offer = (lines, extra = {}) => ({
  version: 2,
  lines,
  skipped: [],
  noticeCount: lines.filter((l) => l.kind !== "add").length,
  ...extra,
});

describe("Starter offer view (#936)", () => {
  describe("notice", () => {
    it("announces the rename and move count and the additions, and promises nothing changes yet", () => {
      const html = generateStarterOffer(offer([line(), move(), add(), add({ key: "meal delivery", to: "Meal Delivery" })]));

      expect(html).to.contain('data-testid="starter-offer-notice"');
      expect(html).to.contain("alert alert-info");
      expect(html).to.contain("Starter categories have a new layout.");
      expect(html).to.contain(
        "2 of your categories can move under Home, Food, Medical and more, and 2 new ones are available. Nothing changes until you choose.",
      );
      expect(html).to.contain('data-testid="starter-offer-review"');
      expect(html).to.contain('data-testid="starter-offer-keep"');
      expect(html).to.contain("Review changes");
      expect(html).to.contain("Keep my categories");
    });

    it("drops the additions clause when there are none and singularises one", () => {
      expect(generateStarterOffer(offer([line()]))).to.contain(
        "1 of your categories can move under Home, Food, Medical and more. Nothing changes until you choose.",
      );
      expect(generateStarterOffer(offer([line(), add()]))).to.contain("and 1 new one is available.");
    });

    it("renders nothing when no rename or move is left, even with additions", () => {
      expect(generateStarterOffer(offer([add()]))).to.equal("");
      expect(generateStarterOffer(undefined)).to.equal("");
    });

    it("binds through data-action only, with no inline handlers", () => {
      const html = generateStarterOffer(offer([line(), add()]));

      expect(html).to.contain('data-action="starter-offer-review"');
      expect(html).to.contain('data-action="starter-offer-keep"');
      expect(html).not.to.match(/\son(click|change)=/i);
    });

    it("leads the Categories page, above the answer card (#2477)", () => {
      const html = categoriesPage(offer([line()]));

      expect(html.indexOf('data-testid="starter-offer-notice"')).to.be.greaterThan(-1);
      expect(html.indexOf('data-testid="starter-offer-notice"')).to.be.lessThan(html.indexOf('data-testid="categories-answer"'));
      expect(categoriesPage(undefined)).not.to.contain('data-testid="starter-offer-notice"');
    });
  });

  describe("preview modal", () => {
    const html = () =>
      generateStarterOffer(
        offer([line(), move({ coveredByBudgetOf: "Entertainment" }), add(), add({ key: "meal delivery", to: "Meal Delivery", bucket: "Wants" })], {
          skipped: [{ name: "Child/Dependent", reason: "Childcare already exists" }],
        }),
      );

    it("uses createModal with the stated promises", () => {
      const out = html();

      expect(out).to.contain('id="starter-offer-modal"');
      expect(out).to.contain('data-testid="starter-offer-modal"');
      expect(out).to.contain("Update your starter categories");
      expect(out).to.contain("Nothing changes until you press Apply.");
      expect(out).to.contain("Lines you leave unchecked are not offered again.");
    });

    it("groups lines by type with a group checkbox, rename and move checked, additions not", () => {
      const out = html();

      expect(out).to.match(/<input[^>]*data-testid="starter-offer-group-rename"[^>]*checked/);
      expect(out).to.contain("Rename and move (2)");
      expect(out).not.to.match(/<input[^>]*data-testid="starter-offer-group-add"[^>]*checked/);
      expect(out).to.contain("Add new categories (2)");
      expect((out.match(/data-testid="starter-offer-line"/g) || []).length).to.equal(4);
      expect(out).to.match(/data-line-key="home mortgage"[^>]*>[\s\S]*?type="checkbox"[^>]*checked/);
      expect(out).not.to.match(/data-line-key="hoa"[\s\S]{0,300}?type="checkbox"[^>]*checked/);
    });

    it("states the change, the unchanged bucket, and what follows", () => {
      const out = html();

      expect(out).to.contain("Mortgages → Home › Home Mortgage");
      expect(out).to.contain("adds Home");
      expect(out).to.contain("212 transactions, 3 forecasts, 1 rule follow it");
      expect(out).to.contain("stays filed the same; only its place moves");
      expect(out).to.contain('data-testid="starter-offer-follows"');
    });

    it("shows the plain bucket on rename and move, and the assumed badge on additions", () => {
      const out = html();

      expect(out).to.contain("starter-offer-bucket");
      expect(out).to.contain("Assumed · Needs");
      expect(out).to.contain("Assumed · Wants");
      expect((out.match(/Assumed ·/g) || []).length).to.equal(2);
    });

    it("chips a parent budget that will now cover the line", () => {
      expect(html()).to.contain("also covered by Entertainment&#39;s budget");
    });

    it("lists skipped lines as muted text with no checkbox", () => {
      const out = html();

      expect(out).to.match(/data-testid="starter-offer-skipped"[\s\S]*Child\/Dependent[\s\S]*Childcare already exists/);
      expect(out).not.to.match(/data-line-key="child/);
    });

    it("renders Apply with the count, disabled when nothing is checked, and the reason in its place", () => {
      const out = html();

      expect(out).to.match(/<button[^>]*data-testid="starter-offer-apply"[^>]*data-action="starter-offer-apply"|<button[^>]*data-action="starter-offer-apply"[^>]*data-testid="starter-offer-apply"/);
      expect(out).to.contain("Apply 2 changes");
      expect(out).to.contain('data-testid="starter-offer-apply-disabled-reason"');
      expect(out).to.contain("Select at least one change");

      const addsOnly = generateStarterOffer(offer([add()], { noticeCount: 1 }));
      expect(addsOnly).to.match(/<button[^>]*disabled[^>]*data-testid="starter-offer-apply"|<button[^>]*data-testid="starter-offer-apply"[^>]*disabled/);
      expect(addsOnly).to.contain("Apply 0 changes");
    });

    it("escapes user text and keeps handlers out of the markup", () => {
      const out = generateStarterOffer(offer([line({ from: "<b>x</b>", to: "<i>y</i>", key: "<i>y</i>" })]));

      expect(out).not.to.contain("<b>x</b>");
      expect(out).to.contain("&lt;b&gt;x&lt;/b&gt;");
      expect(out).not.to.match(/\son(click|change)=/i);
    });
  });
});
