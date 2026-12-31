/**
 * CategoryDropdown Component Tests
 *
 * Tests the reusable category dropdown generator used across multiple views.
 */

const { expect } = require("chai");

// Try to load from dist first, fall back to src
let CategoryDropdown;
try {
  CategoryDropdown = require("../../dist/views/components/CategoryDropdown");
} catch {
  CategoryDropdown = require("../../src/views/components/CategoryDropdown");
}

const { generateCategoryOptions } = CategoryDropdown;

describe("CategoryDropdown Component", function () {
  describe("generateCategoryOptions()", function () {
    it("should use category ids as values when valueBy is id (#558)", function () {
      const categories = [
        { id: 7, name: "Food", depth: 0, path: "Food" },
        { id: 9, name: "Groceries", depth: 1, path: "Food > Groceries" },
      ];

      const html = generateCategoryOptions({ categories, valueBy: "id" });

      expect(html).to.include('<option value="7" data-path="Food">Food</option>');
      expect(html).to.include('<option value="9" data-path="Food &gt; Groceries">\u00a0\u00a0Groceries</option>');
    });

    it("should generate options for flat category list", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
        { name: "Transport", depth: 0, path: "Transport" },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.include('<option value="Food" data-path="Food">Food</option>');
      expect(html).to.include('<option value="Transport" data-path="Transport">Transport</option>');
    });

    it("should generate options with indentation for nested categories", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food", children: [] },
        { name: "Groceries", depth: 1, path: "Food > Groceries", children: [] },
        { name: "Restaurants", depth: 1, path: "Food > Restaurants", children: [] },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.include(">Food</option>");
      // A select collapses plain spaces, so children indent with no-break spaces (#2284)
      expect(html).to.include(">\u00a0\u00a0Groceries</option>");
      expect(html).to.include(">\u00a0\u00a0Restaurants</option>");
    });

    it("should handle deeply nested categories", function () {
      const categories = [
        { name: "Root", depth: 0, path: "Root", children: [] },
        { name: "Level1", depth: 1, path: "Root > Level1", children: [] },
        { name: "Level2", depth: 2, path: "Root > Level1 > Level2", children: [] },
        { name: "Level3", depth: 3, path: "Root > Level1 > Level2 > Level3", children: [] },
      ];

      const html = generateCategoryOptions({ categories });

      const nbsp = "\u00a0";
      expect(html).to.include(">Root</option>");
      expect(html).to.include(`>${nbsp.repeat(2)}Level1</option>`);
      expect(html).to.include(`>${nbsp.repeat(4)}Level2</option>`);
      expect(html).to.include(`>${nbsp.repeat(6)}Level3</option>`);
    });

    it("should mark selected category with selected attribute", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
        { name: "Transport", depth: 0, path: "Transport" },
      ];

      const html = generateCategoryOptions({
        categories,
        selectedCategory: "Transport",
      });

      expect(html).to.include('<option value="Transport" data-path="Transport" selected>Transport</option>');
      expect(html).to.not.include('<option value="Food" data-path="Food" selected>');
    });

    it("should include 'All Categories' option when includeAll is true", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
      ];

      const html = generateCategoryOptions({
        categories,
        includeAll: true,
      });

      expect(html).to.include('<option value="">-- All Categories --</option>');
    });

    it("should not include 'All Categories' option when includeAll is false", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
      ];

      const html = generateCategoryOptions({
        categories,
        includeAll: false,
      });

      expect(html).to.not.include("-- All Categories --");
    });

    it("should filter categories by forecast items when provided", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
        { name: "Transport", depth: 0, path: "Transport" },
        { name: "Entertainment", depth: 0, path: "Entertainment" },
      ];

      const forecastItems = [
        { category: "Food", amount: -100 },
        { category: "Transport", amount: -50 },
      ];

      const html = generateCategoryOptions({
        categories,
        forecastItems,
      });

      // Should include categories that have forecast items
      expect(html).to.include("Food");
      expect(html).to.include("Transport");
      // Should not include categories without forecast items
      expect(html).to.not.include("Entertainment");
    });

    it("should use custom indent character", function () {
      const categories = [
        { name: "Root", depth: 0, path: "Root" },
        { name: "Child", depth: 1, path: "Root > Child" },
      ];

      const html = generateCategoryOptions({
        categories,
        indentChar: "    ", // 4 spaces instead of 2
      });

      expect(html).to.include('<option value="Child" data-path="Root &gt; Child">    Child</option>');
    });

    it("carries each option's path so a filter can match a parent's children (#2284)", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
        { name: "Groceries", depth: 1, path: "Food > Groceries" },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.include('data-path="Food &gt; Groceries"');
    });

    it("should escape HTML in category names to prevent XSS", function () {
      const categories = [
        { name: '<script>alert("xss")</script>', depth: 0, path: '<script>alert("xss")</script>' },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.not.include("<script>");
      expect(html).to.include("&lt;script&gt;");
    });

    it("should handle empty category list", function () {
      const html = generateCategoryOptions({ categories: [] });

      expect(html).to.be.a("string");
      expect(html.trim()).to.equal("");
    });

    it("should process categories with children property", function () {
      const categories = [
        {
          name: "Food",
          depth: 0,
          path: "Food",
          children: [
            { name: "Groceries", depth: 1, path: "Food > Groceries", children: [] },
          ],
        },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.include("Food");
      expect(html).to.include("Groceries");
    });

    it("should handle categories without children property", function () {
      const categories = [
        { name: "Food", depth: 0, path: "Food" },
        { name: "Transport", depth: 0, path: "Transport" },
      ];

      const html = generateCategoryOptions({ categories });

      expect(html).to.include("Food");
      expect(html).to.include("Transport");
    });
  });

  // Owner, 15 December 2026 (#2477): unused categories stay in every picker, in the one muted style, in place.
  describe("unused categories", function () {
    const categories = [
      { id: 1, name: "Food", depth: 0, path: "Food", charges: 2 },
      { id: 2, name: "Bakery", depth: 1, path: "Food > Bakery", charges: 0 },
      { id: 3, name: "Groceries", depth: 1, path: "Food > Groceries", charges: 5 },
      { id: 4, name: "Legacy", depth: 0, path: "Legacy" },
    ];

    it("marks a category with no charges with the shared muted class, where the tree puts it", function () {
      const html = generateCategoryOptions({ categories });
      const order = [...html.matchAll(/data-path="([^"]+)"/g)].map((m) => m[1]);

      expect(html).to.include('<option value="Bakery" data-path="Food &gt; Bakery" class="category-unused">');
      expect(order).to.deep.equal(["Food", "Food &gt; Bakery", "Food &gt; Groceries", "Legacy"]);
    });

    it("leaves used categories, and categories with no count, unmarked", function () {
      const html = generateCategoryOptions({ categories });

      expect(html).to.include('<option value="Groceries" data-path="Food &gt; Groceries">');
      expect(html).to.include('<option value="Legacy" data-path="Legacy">');
      expect(html.match(/category-unused/g)).to.have.length(1);
    });
  });
});
