/** createFileInput emitted an inline onchange and <script>; it had no callers, so it is gone (#320). */

const { expect } = require("chai");
const BaseView = require("../dist/views/BaseView");
const { getAllSharedStyles } = require("../dist/views/SharedStyles");

describe("BaseView unused file input helper (#320)", () => {
  it("no longer exports createFileInput", () => {
    expect(BaseView.createFileInput).to.equal(undefined);
  });

  it("leaves no styles for its markup", () => {
    expect(getAllSharedStyles()).to.not.include(".file-input-container");
  });
});
