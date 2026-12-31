const { expect } = require("chai");
const {
  getExpandCollapseScripts,
} = require("../../dist/views/components/ExpandCollapseScripts");

describe("ExpandCollapseScripts Component", () => {
  describe("getExpandCollapseScripts - default config", () => {
    it("should return JavaScript containing toggleCategory function", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include("function toggleCategory(categoryId)");
    });

    it("should return JavaScript containing expandAllCategories function", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include("function expandAllCategories()");
    });

    it("should return JavaScript containing collapseAllCategories function", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include("function collapseAllCategories()");
    });

    it("should use default selector .category-parent", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include(".category-parent");
    });

    it("should handle expand icon manipulation by default", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include(".expand-icon");
    });

    it("should use data-category-id attribute", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include('data-category-id');
    });

    it("should use data-parent-id attribute", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include('data-parent-id');
    });

    it("should toggle collapsed class", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include('collapsed');
    });

    it("should toggle hidden class on children", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.include('hidden');
    });
  });

  describe("getExpandCollapseScripts - custom config", () => {
    it("should support custom parent selector", () => {
      const scripts = getExpandCollapseScripts({
        parentSelector: ".custom-parent",
      });
      expect(scripts).to.include(".custom-parent");
      expect(scripts).to.not.include(".category-parent");
    });

    it("should maintain parent selector even with custom config", () => {
      const scripts = getExpandCollapseScripts({
        parentSelector: ".row-parent",
      });
      expect(scripts).to.include(".row-parent");
      expect(scripts).to.not.include(".category-parent");
    });

    it("should support disabling icon manipulation", () => {
      const scripts = getExpandCollapseScripts({
        includeIcon: false,
      });
      expect(scripts).to.not.include(".expand-icon");
    });

    it("should support custom child selector attribute", () => {
      const scripts = getExpandCollapseScripts({
        childDataAttribute: "data-child-of",
      });
      expect(scripts).to.include('data-child-of');
      expect(scripts).to.not.include('data-parent-id');
    });

    it("should support custom category id attribute", () => {
      const scripts = getExpandCollapseScripts({
        categoryIdAttribute: "data-row-id",
      });
      expect(scripts).to.include('data-row-id');
      expect(scripts).to.not.include('data-category-id');
    });
  });

  describe("Function completeness", () => {
    it("should include complete toggleCategory function", () => {
      const scripts = getExpandCollapseScripts();

      // Check for key parts of toggleCategory
      expect(scripts).to.include("classList.toggle('collapsed')");
      expect(scripts).to.include("classList.contains('collapsed')");
    });

    it("should include complete expandAllCategories function", () => {
      const scripts = getExpandCollapseScripts();

      // Check for key parts of expandAllCategories
      expect(scripts).to.include("classList.remove('collapsed')");
      expect(scripts).to.include("classList.remove('hidden')");
    });

    it("should include complete collapseAllCategories function", () => {
      const scripts = getExpandCollapseScripts();

      // Check for key parts of collapseAllCategories
      expect(scripts).to.include("classList.add('collapsed')");
      expect(scripts).to.include("classList.add('hidden')");
    });
  });

  describe("Return format", () => {
    it("should return non-empty string", () => {
      const scripts = getExpandCollapseScripts();
      expect(scripts).to.be.a("string");
      expect(scripts.length).to.be.greaterThan(0);
    });

    it("should return valid JavaScript", () => {
      const scripts = getExpandCollapseScripts();

      // Basic syntax check - should not have unmatched braces
      const openBraces = (scripts.match(/{/g) || []).length;
      const closeBraces = (scripts.match(/}/g) || []).length;
      expect(openBraces).to.equal(closeBraces);
    });

    it("should be properly indented for readability", () => {
      const scripts = getExpandCollapseScripts();

      // Should contain indentation
      expect(scripts).to.match(/\n\s+/);
    });
  });

  describe("Edge cases", () => {
    it("should handle empty config object", () => {
      const scripts = getExpandCollapseScripts({});
      expect(scripts).to.include("function toggleCategory");
      expect(scripts).to.include("function expandAllCategories");
      expect(scripts).to.include("function collapseAllCategories");
    });

    it("should handle partial config", () => {
      const scripts = getExpandCollapseScripts({
        includeIcon: true,
      });
      expect(scripts).to.include(".expand-icon");
      expect(scripts).to.include(".category-parent"); // defaults should still apply
    });

    it("should handle config with custom selectors and attributes", () => {
      const scripts = getExpandCollapseScripts({
        parentSelector: ".row",
        categoryIdAttribute: "data-row-id",
      });
      expect(scripts).to.include(".row");
      expect(scripts).to.include("data-row-id");
    });
  });

  describe("Safety and escaping", () => {
    it("should not contain script injection vulnerabilities", () => {
      const scripts = getExpandCollapseScripts();

      // Should not have eval, innerHTML assignments, or other dangerous patterns
      expect(scripts).to.not.include("eval(");
      expect(scripts).to.not.include("innerHTML =");
    });

    it("should use safe DOM manipulation methods", () => {
      const scripts = getExpandCollapseScripts();

      // Should use classList, querySelectorAll, etc.
      expect(scripts).to.include("classList");
      expect(scripts).to.include("querySelectorAll");
    });
  });
});
