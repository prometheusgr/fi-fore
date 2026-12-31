const { expect } = require("chai");
const path = require("path");

const pkg = require(path.join(__dirname, "..", "package.json"));

describe("npm test script (#621)", () => {
  it("quotes the spec glob so mocha expands it, not a shell without globstar", () => {
    expect(pkg.scripts.test).to.include('mocha "test/**/*.js"');
  });
});
