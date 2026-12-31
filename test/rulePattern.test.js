const { expect } = require("chai");
const { suggestRulePattern } = require("../dist/utils/rulePattern");

describe("suggestRulePattern (#767)", () => {
  const cases = [
    ["VONS #2103 05/12", "VONS"],
    ["PAYROLL ACME 0511", "PAYROLL ACME"],
    ["NETFLIX.COM", "NETFLIX.COM"],
    ["AMAZON MKTPLACE PNT*2K4", "AMAZON MKTPLACE PNT*2K4"],
    ["SHELL 1234 OIL 99", "SHELL 1234 OIL"],
    ["STORE 12 - 05/12 *", "STORE"],
    ["  VONS   #2103   05/12  ", "VONS"],
    ["  TRADER   JOES  ", "TRADER   JOES"],
    ["1234 05/12", "1234 05/12"],
    ["#12", "#12"],
    ["AB 12", "AB 12"],
    ["ABC 12", "ABC"],
    ["2103 VONS", "2103 VONS"],
  ];

  cases.forEach(([description, expected]) => {
    it(`${JSON.stringify(description)} -> ${JSON.stringify(expected)}`, () => {
      expect(suggestRulePattern(description)).to.equal(expected);
    });
  });
});
