const { expect } = require("chai");
const { queryString, queryStrings, queryInt, queryOptionalInt, queryEnum } = require("../dist/utils/validation");

// #1637: Express 5 hands back an array for a repeated key, and qs can hand back an object.
describe("typed query helpers (#1637)", () => {
  describe("queryString", () => {
    it("returns a string, the first of a repeated key, or undefined", () => {
      expect(queryString("a")).to.equal("a");
      expect(queryString(["a", "b"])).to.equal("a");
      expect(queryString(undefined)).to.equal(undefined);
      expect(queryString({ nested: "x" })).to.equal(undefined);
      expect(queryString([{ nested: "x" }])).to.equal(undefined);
    });

    it("treats an empty string as absent", () => {
      expect(queryString("")).to.equal(undefined);
    });
  });

  describe("queryStrings", () => {
    it("returns every string value", () => {
      expect(queryStrings("a")).to.deep.equal(["a"]);
      expect(queryStrings(["a", "b", { x: 1 }, ""])).to.deep.equal(["a", "b"]);
      expect(queryStrings(undefined)).to.deep.equal([]);
    });
  });

  describe("queryInt", () => {
    it("parses, falls back and clamps", () => {
      expect(queryInt("7", 1)).to.equal(7);
      expect(queryInt(["7", "9"], 1)).to.equal(7);
      expect(queryInt("abc", 1)).to.equal(1);
      expect(queryInt(undefined, 50)).to.equal(50);
      expect(queryInt("10000000", 50, 1, 500)).to.equal(500);
      expect(queryInt("-3", 1, 1)).to.equal(1);
    });
  });

  describe("queryOptionalInt", () => {
    it("returns undefined when absent or not a number", () => {
      expect(queryOptionalInt("12")).to.equal(12);
      expect(queryOptionalInt(undefined)).to.equal(undefined);
      expect(queryOptionalInt("x")).to.equal(undefined);
    });
  });

  describe("queryEnum", () => {
    it("returns an allowed value or the fallback", () => {
      expect(queryEnum("ASC", ["ASC", "DESC"], "DESC")).to.equal("ASC");
      expect(queryEnum("drop table", ["ASC", "DESC"], "DESC")).to.equal("DESC");
      expect(queryEnum(undefined, ["ASC", "DESC"], "DESC")).to.equal("DESC");
    });
  });
});
