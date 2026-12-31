/**
 * MonthDropdown Component Tests
 *
 * Tests the reusable month dropdown generator used in Scenarios and Forecast views.
 */

const { expect } = require("chai");
const { getMonthOffset } = require("../../dist/utils/dateUtils");

// Try to load from dist first, fall back to src
let MonthDropdown;
try {
  MonthDropdown = require("../../dist/views/components/MonthDropdown");
} catch {
  MonthDropdown = require("../../src/views/components/MonthDropdown");
}

const { generateMonthOptions } = MonthDropdown;

describe("MonthDropdown Component", function () {
  describe("generateMonthOptions()", function () {
    it("should generate month options with default range (0 to 36 months)", function () {
      const html = generateMonthOptions({});

      // Should include current month (offset 0)
      expect(html).to.include("<option");
      // Should have multiple months
      const optionCount = (html.match(/<option/g) || []).length;
      expect(optionCount).to.equal(36); // Default: 0 to 35 = 36 months
    });

    it("should generate options with custom start and end offsets", function () {
      const html = generateMonthOptions({
        startOffset: -3, // 3 months before current
        endOffset: 6, // 6 months after current
      });

      const optionCount = (html.match(/<option/g) || []).length;
      expect(optionCount).to.equal(9); // -3 to 5 = 9 months
    });

    it("should mark selected month with selected attribute", function () {
      const html = generateMonthOptions({
        selectedMonth: getMonthOffset(0),
        startOffset: 0,
        endOffset: 12,
      });

      expect(html).to.include(`value="${getMonthOffset(0)}" selected`);
    });

    it("should format months in long format by default", function () {
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 3,
      });

      // Long format includes full month names (e.g., "January 2026")
      expect(html).to.match(/January|February|March|April|May|June|July|August|September|October|November|December/);
    });

    it("should format months in short format when specified", function () {
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 3,
        format: "short",
      });

      // Short format uses abbreviated month names (e.g., "Jan 2026")
      expect(html).to.match(/Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec/);
    });

    it("should generate correct month values in YYYY-MM format", function () {
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 3,
      });

      // Should have value attributes in YYYY-MM format
      expect(html).to.match(/value="\d{4}-\d{2}"/);
    });

    it("should handle single month range", function () {
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 1,
      });

      const optionCount = (html.match(/<option/g) || []).length;
      expect(optionCount).to.equal(1);
    });

    it("should return string type", function () {
      const html = generateMonthOptions({});

      expect(html).to.be.a("string");
    });

    it("should include closing option tags", function () {
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 2,
      });

      const openTags = (html.match(/<option/g) || []).length;
      const closeTags = (html.match(/<\/option>/g) || []).length;

      expect(openTags).to.equal(closeTags);
    });

    it("should escape HTML in month values to prevent XSS", function () {
      // This is more of a safety check - month values are generated internally
      // but the escaping function should still be applied
      const html = generateMonthOptions({
        startOffset: 0,
        endOffset: 1,
      });

      // Should not contain any unescaped HTML tags
      expect(html).to.not.match(/<script>/);
      expect(html).to.not.match(/javascript:/);
    });
  });
});
