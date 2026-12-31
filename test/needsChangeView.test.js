// #2699: Needs card hides Try a change levers when Needs share is within the goal line.

const { expect } = require("chai");
const { renderNeedsCard } = require("../dist/views/month/NeedsChange");

describe("Month › Needs card view (#2699)", function () {
  it("shows levers when Needs share is over the line", () => {
    const html = renderNeedsCard({
      needs: { bucket: "Needs", share: 65, line: 50 },
      levers: [{ key: "roommate", name: "A roommate" }],
    });
    expect(html).to.include("Try a change");
    expect(html).to.include("A roommate");
  });

  it("hides levers when Needs share is within the line", () => {
    const html = renderNeedsCard({
      needs: { bucket: "Needs", share: 48, line: 50 },
      levers: [{ key: "roommate", name: "A roommate" }],
    });
    expect(html).to.not.include("Try a change");
    expect(html).to.not.include("A roommate");
  });

  it("hides levers when Needs share equals the line exactly", () => {
    const html = renderNeedsCard({
      needs: { bucket: "Needs", share: 50, line: 50 },
      levers: [{ key: "roommate", name: "A roommate" }],
    });
    expect(html).to.not.include("Try a change");
    expect(html).to.not.include("A roommate");
  });
});
