const { expect } = require("chai");
const { getAppVersion } = require("../dist/utils/appVersion");
const pkg = require("../package.json");

describe("getAppVersion", () => {
  it("returns the version declared in package.json", () => {
    expect(getAppVersion()).to.equal(pkg.version);
  });

  it("returns the same value on later calls", () => {
    expect(getAppVersion()).to.equal(getAppVersion());
  });
});
