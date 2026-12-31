/** #1092: pace = linear by day of month, against plan. */

const { expect } = require("chai");
const { paceOf, PACE_BAND } = require("../../dist/utils/pace");

describe("paceOf (#1092)", () => {
  it("names the on-pace band as a fraction of plan", () => {
    expect(PACE_BAND).to.equal(0.05);
  });

  it("reports spent and elapsed as whole percents", () => {
    const pace = paceOf(600, 414, 16, 31);
    expect(pace.spentPercent).to.equal(69);
    expect(pace.elapsedPercent).to.equal(52);
  });

  it("is ahead of pace when spending outruns the month by more than the band", () => {
    const pace = paceOf(600, 414, 16, 31);
    expect(pace.state).to.equal("ahead");
    expect(pace.amount).to.be.closeTo(414 - (600 * 16) / 31, 1e-9);
  });

  it("is under pace when spending trails the month by more than the band", () => {
    const pace = paceOf(600, 100, 15, 30);
    expect(pace.state).to.equal("under");
    expect(pace.amount).to.equal(200);
  });

  it("is on pace within the band, edges included", () => {
    expect(paceOf(600, 330, 15, 30).state).to.equal("on");
    expect(paceOf(600, 270, 15, 30).state).to.equal("on");
    expect(paceOf(600, 300, 15, 30).state).to.equal("on");
  });

  it("reaches 100% through the month on the last day", () => {
    for (const [day, days] of [[30, 30], [31, 31], [28, 28], [29, 29]]) {
      expect(paceOf(100, 100, day, days).elapsedPercent).to.equal(100);
    }
  });

  it("counts February by its length, leap year included", () => {
    expect(paceOf(100, 0, 14, 28).elapsedPercent).to.equal(50);
    expect(paceOf(100, 0, 14, 29).elapsedPercent).to.equal(48);
  });

  it("is under pace with nothing spent ten days in", () => {
    expect(paceOf(310, 0, 10, 31).state).to.equal("under");
  });

  it("has no pace without a positive plan", () => {
    expect(paceOf(0, 50, 10, 30)).to.equal(null);
    expect(paceOf(-5, 50, 10, 30)).to.equal(null);
  });
});
