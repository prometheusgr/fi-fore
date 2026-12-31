const { expect } = require("chai");
const { renderLabelSetupPage } = require("../../dist/views/LabelSetupView");

describe("LabelSetupView (#2139)", () => {
  it("escapes names and shows singular and plural use", () => {
    const html = renderLabelSetupPage([
      { id: 1, name: "<b>Reno</b>", transactionCount: 1, forecastCount: 2 },
    ]);
    expect(html).to.not.include("<b>Reno</b>");
    expect(html).to.include("1 transaction · 2 plan items");
  });

  it("says so when there are no labels", () => {
    expect(renderLabelSetupPage([])).to.include("No labels yet");
  });
});
