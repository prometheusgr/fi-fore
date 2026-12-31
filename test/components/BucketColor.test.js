/** One color per bucket everywhere: Needs, Wants and Savings come from their tokens, not stored color codes (#268). */

const { expect } = require("chai");
const { bucketColor } = require("../../dist/views/components/BucketColor");
const { renderRatioBar } = require("../../dist/views/components/RatioBar");

describe("bucketColor (#268)", () => {
  it("draws the three buckets from their tokens whatever color code is stored", () => {
    expect(bucketColor("Needs", "#dc3545")).to.equal("var(--needs)");
    expect(bucketColor("wants", "#ffc107")).to.equal("var(--wants)");
    expect(bucketColor("Savings", "#28a745")).to.equal("var(--savings)");
  });

  it("treats a bucket still named Invest, as an older backup has it, as Savings", () => {
    expect(bucketColor("Invest", "#1565c0")).to.equal("var(--savings)");
  });

  it("keeps a custom rule bucket's own color, else the neutral bucket token", () => {
    expect(bucketColor("Fun money", "#123456")).to.equal("#123456");
    expect(bucketColor("Fun money", undefined)).to.equal("var(--bucket-other)");
    expect(bucketColor("Fun money", "red;x")).to.equal("var(--bucket-other)");
  });

  it("colors the ratio bar segments with the bucket tokens", () => {
    const html = renderRatioBar([
      { categoryName: "Needs", targetPercentage: 50, actualPercentage: 50, colorCode: "#2e7d32" },
      { categoryName: "Wants", targetPercentage: 30, actualPercentage: 30, colorCode: "#ef6c00" },
      { categoryName: "Savings", targetPercentage: 20, actualPercentage: 20, colorCode: "#1565c0" },
    ]);
    expect(html).to.include("background: var(--needs)");
    expect(html).to.include("background: var(--wants)");
    expect(html).to.include("background: var(--savings)");
    expect(html).to.not.match(/#2e7d32|#ef6c00|#1565c0/);
  });
});
