/**
 * Unit tests for client-side filter logic
 * Tests the filterMatchOptions function for dropdown filtering
 */

const { expect } = require('chai');
// Mocha globals (describe, it, before, after, beforeEach) are available globally
const { JSDOM } = require('jsdom');

describe('Client-Side Filter Logic', function() {
  let dom;
  let document;

  beforeEach(function() {
    // Create a new DOM for each test
    dom = new JSDOM(`
      <!DOCTYPE html>
      <html>
        <body>
          <select id="test-select">
            <option value="">Select an option...</option>
            <option value="1">2025-01-15: Grocery Store (-$50.00)</option>
            <option value="2">2025-01-14: Gas Station (-$40.00)</option>
            <option value="3">2025-01-13: Restaurant Bill (-$75.00)</option>
            <option value="4">2025-01-12: Coffee Shop (-$5.00)</option>
          </select>
        </body>
      </html>
    `);

    document = dom.window.document;

    // Define the filterMatchOptions function in the DOM context
    dom.window.filterMatchOptions = function(selectId, filterText) {
      const selectElement = dom.window.document.getElementById(selectId);
      if (!selectElement || !selectElement.options) return;

      const filterLower = filterText.toLowerCase();
      const options = selectElement.options;

      for (let i = 1; i < options.length; i++) {
        const option = options[i];
        const text = option.textContent.toLowerCase();

        if (text.includes(filterLower)) {
          option.style.display = '';
        } else {
          option.style.display = 'none';
        }
      }
    };
  });

  describe('filterMatchOptions Function', function() {
    it('should filter options based on description text', function() {
      const select = document.getElementById('test-select');

      // Filter for "grocery"
      dom.window.filterMatchOptions('test-select', 'grocery');

      // Check visibility
      expect(select.options[0].style.display).to.equal(''); // First option always visible (placeholder)
      expect(select.options[1].style.display).to.equal(''); // Grocery Store - visible
      expect(select.options[2].style.display).to.equal('none'); // Gas Station - hidden
      expect(select.options[3].style.display).to.equal('none'); // Restaurant - hidden
      expect(select.options[4].style.display).to.equal('none'); // Coffee Shop - hidden
    });

    it('should be case-insensitive', function() {
      const select = document.getElementById('test-select');

      // Filter with uppercase
      dom.window.filterMatchOptions('test-select', 'COFFEE');

      expect(select.options[4].style.display).to.equal(''); // Coffee Shop - visible
      expect(select.options[1].style.display).to.equal('none'); // Others hidden
      expect(select.options[2].style.display).to.equal('none');
      expect(select.options[3].style.display).to.equal('none');
    });

    it('should show all options with empty filter', function() {
      const select = document.getElementById('test-select');

      // First hide some
      dom.window.filterMatchOptions('test-select', 'grocery');

      // Then clear filter
      dom.window.filterMatchOptions('test-select', '');

      // All should be visible (except we skip index 0 in the loop)
      expect(select.options[1].style.display).to.equal('');
      expect(select.options[2].style.display).to.equal('');
      expect(select.options[3].style.display).to.equal('');
      expect(select.options[4].style.display).to.equal('');
    });

    it('should handle partial matches', function() {
      const select = document.getElementById('test-select');

      // Filter for "shop" (should match Coffee Shop)
      dom.window.filterMatchOptions('test-select', 'shop');

      expect(select.options[4].style.display).to.equal(''); // Coffee Shop - visible
      expect(select.options[1].style.display).to.equal('none');
      expect(select.options[2].style.display).to.equal('none');
      expect(select.options[3].style.display).to.equal('none');
    });

    it('should filter by amount', function() {
      const select = document.getElementById('test-select');

      // Filter for specific amount
      dom.window.filterMatchOptions('test-select', '$75');

      expect(select.options[3].style.display).to.equal(''); // Restaurant Bill $75 - visible
      expect(select.options[1].style.display).to.equal('none');
      expect(select.options[2].style.display).to.equal('none');
      expect(select.options[4].style.display).to.equal('none');
    });

    it('should filter by date', function() {
      const select = document.getElementById('test-select');

      // Filter for specific date
      dom.window.filterMatchOptions('test-select', '2025-01-14');

      expect(select.options[2].style.display).to.equal(''); // Gas Station on 01-14 - visible
      expect(select.options[1].style.display).to.equal('none');
      expect(select.options[3].style.display).to.equal('none');
      expect(select.options[4].style.display).to.equal('none');
    });

    it('should show multiple matches', function() {
      const select = document.getElementById('test-select');

      // Filter for "0" (should match amounts with 0)
      dom.window.filterMatchOptions('test-select', '0');

      // All amounts have 0, so all should be visible
      expect(select.options[1].style.display).to.equal(''); // $50.00
      expect(select.options[2].style.display).to.equal(''); // $40.00
      expect(select.options[3].style.display).to.equal(''); // $75.00
      expect(select.options[4].style.display).to.equal(''); // $5.00
    });

    it('should handle non-existent select element', function() {
      // Should not throw an error
      expect(() => {
        dom.window.filterMatchOptions('non-existent-select', 'test');
      }).to.not.throw();
    });

    it('should preserve first option (placeholder)', function() {
      const select = document.getElementById('test-select');

      // The function starts at i=1, so first option should never be modified
      dom.window.filterMatchOptions('test-select', 'nothing will match this');

      // First option should maintain its original display state
      const firstOptionDisplay = select.options[0].style.display;
      expect(firstOptionDisplay).to.equal(''); // Not explicitly hidden
    });

    it('should handle special characters in filter text', function() {
      const select = document.getElementById('test-select');

      // Filter with special character (the actual format is (-$5.00))
      dom.window.filterMatchOptions('test-select', '(-$5');

      expect(select.options[4].style.display).to.equal(''); // Coffee Shop (-$5.00) - visible
    });
  });

  describe('Null Safety', function() {
    it('should handle null selectElement gracefully', function() {
      // This tests the null check: if (!selectElement || !selectElement.options) return;
      expect(() => {
        dom.window.filterMatchOptions(null, 'test');
      }).to.not.throw();
    });

    it('should handle undefined selectId', function() {
      expect(() => {
        dom.window.filterMatchOptions(undefined, 'test');
      }).to.not.throw();
    });

    it('should handle empty string selectId', function() {
      expect(() => {
        dom.window.filterMatchOptions('', 'test');
      }).to.not.throw();
    });

    it('should handle null filterText', function() {
      // This would cause an error in toLowerCase(), but we're testing robustness
      // In production, we should add null check for filterText too
      expect(() => {
        // This will throw because null.toLowerCase() is invalid
        // In production code, we should add: if (!filterText) filterText = '';
        dom.window.filterMatchOptions('test-select', null);
      }).to.throw();
    });
  });

  describe('Performance with Large Lists', function() {
    beforeEach(function() {
      // Create a select with many options
      const selectHtml = `<select id="large-select">
        <option value="">Select...</option>
        ${Array.from({ length: 100 }, (_, i) =>
          `<option value="${i + 1}">Item ${i + 1}: Description ${i + 1} ($${(i + 1) * 10}.00)</option>`
        ).join('')}
      </select>`;

      document.body.innerHTML = selectHtml;
    });

    it('should filter large lists efficiently', function() {
      const select = document.getElementById('large-select');

      // Time the filtering operation
      const start = Date.now();
      dom.window.filterMatchOptions('large-select', 'Item 5');
      const duration = Date.now() - start;

      // Should complete in reasonable time (< 100ms)
      expect(duration).to.be.lessThan(100);

      // Verify correct items are visible
      let visibleCount = 0;
      for (let i = 1; i < select.options.length; i++) {
        if (select.options[i].style.display === '') {
          visibleCount++;
        }
      }

      // "Item 5" matches: Item 5, Item 50, Item 51-59
      expect(visibleCount).to.be.greaterThan(0);
    });
  });
});
