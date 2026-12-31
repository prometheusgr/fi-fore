const { expect } = require("chai");
const { getBaseStyles } = require("../../dist/views/SharedStyles");

describe("SharedStyles --target-min token (#1105)", () => {
  it("sets the minimum click target to 32px", () => {
    expect(getBaseStyles()).to.match(/:root\s*\{[^}]*--target-min:\s*32px;/);
  });

  it("raises it to 44px on a coarse pointer", () => {
    expect(getBaseStyles()).to.match(
      /@media \(pointer: coarse\)\s*\{\s*:root\s*\{\s*--target-min:\s*44px;\s*\}\s*\}/,
    );
  });
});
