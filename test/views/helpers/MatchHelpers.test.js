/**
 * Tests for Match Helper Functions
 *
 * These helpers are extracted from NeedsReviewSection to improve testability
 * and reduce complexity of view files.
 */

const { expect } = require("chai");
const {
  getConfidenceClass,
  getConfidenceStars,
} = require("../../../dist/views/helpers/MatchHelpers");

describe("MatchHelpers", () => {
  describe("getConfidenceClass", () => {
    it("returns high confidence class for 90% and above", () => {
      expect(getConfidenceClass(100)).to.equal("confidence-high");
      expect(getConfidenceClass(95)).to.equal("confidence-high");
      expect(getConfidenceClass(90)).to.equal("confidence-high");
    });

    it("returns medium confidence class for 70-89%", () => {
      expect(getConfidenceClass(89)).to.equal("confidence-medium");
      expect(getConfidenceClass(75)).to.equal("confidence-medium");
      expect(getConfidenceClass(70)).to.equal("confidence-medium");
    });

    it("returns low confidence class for below 70%", () => {
      expect(getConfidenceClass(69)).to.equal("confidence-low");
      expect(getConfidenceClass(50)).to.equal("confidence-low");
      expect(getConfidenceClass(0)).to.equal("confidence-low");
    });

    it("handles edge cases", () => {
      expect(getConfidenceClass(89.9)).to.equal("confidence-medium");
      expect(getConfidenceClass(90.1)).to.equal("confidence-high");
    });
  });

  describe("getConfidenceStars", () => {
    it("returns three stars for 90% and above", () => {
      expect(getConfidenceStars(100)).to.equal("★★★");
      expect(getConfidenceStars(95)).to.equal("★★★");
      expect(getConfidenceStars(90)).to.equal("★★★");
    });

    it("returns two stars for 70-89%", () => {
      expect(getConfidenceStars(89)).to.equal("★★");
      expect(getConfidenceStars(75)).to.equal("★★");
      expect(getConfidenceStars(70)).to.equal("★★");
    });

    it("returns one star for 50-69%", () => {
      expect(getConfidenceStars(69)).to.equal("★");
      expect(getConfidenceStars(55)).to.equal("★");
      expect(getConfidenceStars(50)).to.equal("★");
    });

    it("returns empty string for below 50%", () => {
      expect(getConfidenceStars(49)).to.equal("");
      expect(getConfidenceStars(25)).to.equal("");
      expect(getConfidenceStars(0)).to.equal("");
    });
  });
});
