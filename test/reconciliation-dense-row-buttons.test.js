const { expect } = require("chai");
const {
  generateForecastMatchControls,
  generateTransactionMatchControls,
  generateMissedForecastMatchControls,
} = require("../dist/views/reconciliation/shared/ManualMatchControls");
const {
  getMatchingStyles,
  getButtonStyles,
} = require("../dist/views/reconciliation/styles/ReconciliationStyles");

const ONE_OFF_CLASSES = [
  "btn-create-forecast-icon",
  "btn-show-match-options-icon",
  "btn-show-match-options",
  "btn-more-actions",
  "btn-delay",
  "btn-cancel",
  "btn-confirm-inline",
  "btn-find-match",
  "btn-create-forecast",
  "btn-match",
  "btn-confirm-match-icon",
  "btn-cancel-match-icon",
];

function buttonTags(html) {
  return html.match(/<(button|summary)\b[^>]*>/g) || [];
}

function classOf(tag) {
  const m = tag.match(/class="([^"]*)"/);
  return m ? m[1].split(/\s+/) : [];
}

describe("Reconciliation dense-row buttons", () => {
  const source = {
    transaction_id: 1,
    category: "Food",
    amount: -5,
    description: "x",
  };
  const renders = {
    forecast: generateForecastMatchControls(1, "2026-03", -5, "n"),
    transactionFull: generateTransactionMatchControls(1, "2026-03", source, false),
    transactionCompact: generateTransactionMatchControls(1, "2026-03", source, true),
    missed: generateMissedForecastMatchControls(1, "2026-03"),
  };

  Object.entries(renders).forEach(([name, html]) => {
    it(`${name}: every button renders from .btn + btn-sm + a variant`, () => {
      const tags = buttonTags(html);
      expect(tags.length).to.be.greaterThan(0);
      tags.forEach((tag) => {
        const classes = classOf(tag);
        expect(classes, tag).to.include("btn");
        expect(classes, tag).to.include("btn-sm");
        expect(
          classes.some((c) => c === "btn-primary" || c === "btn-secondary"),
          tag,
        ).to.equal(true);
      });
    });
  });

  it("ReconciliationStyles defines no one-off button classes", () => {
    const css = getMatchingStyles() + getButtonStyles();
    ONE_OFF_CLASSES.forEach((name) => {
      expect(css.split(/[^\w.-]+/), name).to.not.include(`.${name}`);
    });
  });
});
