/**
 * Modal Component Tests
 *
 * Tests the reusable modal component used across multiple views.
 */

const { expect } = require("chai");

// Try to load from dist first, fall back to src
let Modal;
try {
  Modal = require("../../dist/views/components/Modal");
} catch {
  Modal = require("../../src/views/components/Modal");
}

const { createModal, getModalStyles, getModalScripts } = Modal;

describe("Modal Component", function () {
  describe("createModal()", function () {
    it("should generate modal with basic config", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test Modal",
        content: "<p>Test Content</p>",
      });

      expect(html).to.include('id="test-modal"');
      expect(html).to.include("Test Modal");
      expect(html).to.include("<p>Test Content</p>");
      expect(html).to.include("class=\"modal");
    });

    it("should apply active class by default", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
      });

      // Modal should be hidden by default (no active class)
      expect(html).to.not.include('class="modal active"');
    });

    it("should include custom submit button text", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        submitButtonText: "Custom Save",
      });

      expect(html).to.include("Custom Save");
    });

    it("should include custom cancel button text", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        cancelButtonText: "Custom Cancel",
      });

      expect(html).to.include("Custom Cancel");
    });

    it("should include onSubmit function name", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        onSubmit: "handleSubmit",
      });

      expect(html).to.include("handleSubmit");
    });

    it("should apply custom className", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        className: "custom-modal-class",
      });

      expect(html).to.include("custom-modal-class");
    });

    it("should apply size variant classes", function () {
      const small = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        size: "small",
      });

      const large = createModal({
        id: "test-modal-large",
        title: "Test",
        content: "<p>Content</p>",
        size: "large",
      });

      expect(small).to.include("modal-small");
      expect(large).to.include("modal-large");
    });

    it("should escape HTML in title to prevent XSS", function () {
      const html = createModal({
        id: "test-modal",
        title: '<script>alert("xss")</script>',
        content: "<p>Content</p>",
      });

      expect(html).to.not.include("<script>");
      expect(html).to.include("&lt;script&gt;");
    });

    it("should not escape HTML in content (allows form HTML)", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<input type='text' name='test' />",
      });

      expect(html).to.include("<input type='text' name='test' />");
    });

    it("should wire the cancel button through closeModal()", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
      });

      expect(html).to.include('data-modal-close="test-modal"');
    });

    it("should carry submit and cancel attributes, escaped, with a plain submit button (#936)", function () {
      const html = createModal({
        id: "test-modal",
        title: "Test",
        content: "<p>Content</p>",
        showCloseButton: true,
        submitAttributes: { "data-action": "apply", "data-testid": 'a"b', disabled: "" },
        cancelAttributes: { "data-action": "close" },
        actionsNote: '<span id="note">why</span>',
      });

      expect(html).to.match(/<button type="button" class="btn btn-primary" data-action="apply" data-testid="a&quot;b" disabled="">/);
      expect(html).to.include('class="btn btn-secondary" data-action="close"');
      expect(html).to.include('class="modal-close" data-action="close"');
      expect(html).not.to.include("data-modal-close");
      expect(html).to.include('<span id="note">why</span>');
    });

    it("keeps Submit a submit button for its form when formId is given too (#1093)", () => {
      const html = createModal({
        id: "m",
        title: "Test",
        content: '<form id="f"></form>',
        formId: "f",
        submitAttributes: { "data-testid": "save" },
      });

      expect(html).to.match(/<button type="submit" class="btn btn-primary" form="f" data-testid="save">/);
    });
  });

  describe("getModalStyles()", function () {
    it("should return modal CSS as string", function () {
      const css = getModalStyles();

      expect(css).to.be.a("string");
      expect(css).to.include(".modal");
      expect(css).to.include(".modal-content");
      expect(css).to.include(".modal.active");
    });

    it("should include overlay background styles", function () {
      const css = getModalStyles();

      expect(css).to.include("position: fixed");
      expect(css).to.include("rgba(0,0,0,0.5)");
    });

    it("should include size variant styles", function () {
      const css = getModalStyles();

      expect(css).to.include(".modal-small");
      expect(css).to.include(".modal-large");
    });
  });

  describe("getModalScripts()", function () {
    it("should return JavaScript functions as string", function () {
      const js = getModalScripts();

      expect(js).to.be.a("string");
      expect(js).to.include("function openModal");
      expect(js).to.include("function closeModal");
    });

    it("should include outside click handler logic", function () {
      const js = getModalScripts();

      expect(js).to.include("addEventListener");
      expect(js).to.include("click");
    });

    it("should wrap in script tags", function () {
      const js = getModalScripts();

      expect(js).to.include("<script>");
      expect(js).to.include("</script>");
    });
  });
});
