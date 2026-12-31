const { expect } = require("chai");
const { getBaseStyles } = require("../../dist/views/SharedStyles");

describe("SharedStyles base styles (#327)", () => {
  it("lets the hidden attribute win over display rules like .btn's inline-flex", () => {
    expect(getBaseStyles()).to.match(/\[hidden\]\s*\{\s*display:\s*none\s*!important;?\s*\}/);
  });
});
