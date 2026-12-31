const assert = require("assert");

describe("NODE_ENV probe", () => {
  it("sees NODE_ENV=test", () => {
    assert.strictEqual(process.env.NODE_ENV, "test");
  });
});
