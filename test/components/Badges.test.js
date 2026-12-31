const { expect } = require("chai");
const {
  getAccountTypeBadge,
  getFrequencyBadge,
  getScenarioBadge,
  getStatusBadge,
  getSourceBadge,
  getRuleBadge,
} = require("../../dist/views/components/Badges");

describe("Badges Component", () => {
  describe("getAccountTypeBadge", () => {
    it("should return Cash badge for cash account type", () => {
      const badge = getAccountTypeBadge("cash");
      expect(badge).to.include('class="account-type-badge badge-cash"');
      expect(badge).to.include(">Cash</span>");
    });

    it("should return Credit badge for credit account type", () => {
      const badge = getAccountTypeBadge("credit");
      expect(badge).to.include('class="account-type-badge badge-credit"');
      expect(badge).to.include(">Credit</span>");
    });

    it("should return Investment badge for investment account type", () => {
      const badge = getAccountTypeBadge("investment");
      expect(badge).to.include('class="account-type-badge badge-investment"');
      expect(badge).to.include(">Investment</span>");
    });

    it("should handle uppercase account type", () => {
      const badge = getAccountTypeBadge("CASH");
      expect(badge).to.include('class="account-type-badge badge-cash"');
      expect(badge).to.include(">Cash</span>");
    });

    it("should handle mixed case account type", () => {
      const badge = getAccountTypeBadge("CrEdIt");
      expect(badge).to.include('class="account-type-badge badge-credit"');
      expect(badge).to.include(">Credit</span>");
    });

    it("should return empty string for undefined account type", () => {
      const badge = getAccountTypeBadge(undefined);
      expect(badge).to.equal("");
    });

    it("should return empty string for null account type", () => {
      const badge = getAccountTypeBadge(null);
      expect(badge).to.equal("");
    });

    it("should return empty string for unknown account type", () => {
      const badge = getAccountTypeBadge("unknown");
      expect(badge).to.equal("");
    });

    it("should return empty string for empty string", () => {
      const badge = getAccountTypeBadge("");
      expect(badge).to.equal("");
    });
  });

  describe("getFrequencyBadge", () => {
    it("names the frequency the way the Forecast page does, styled by its frequency", () => {
      expect(getFrequencyBadge({ frequency: "monthly" })).to.equal('<span class="frequency-badge monthly">monthly</span>');
      expect(getFrequencyBadge({ frequency: "yearly" })).to.equal('<span class="frequency-badge yearly">yearly</span>');
      expect(getFrequencyBadge({ frequency: "once" })).to.equal('<span class="frequency-badge once">once</span>');
    });

    it("names an every-few-months item by its interval", () => {
      expect(getFrequencyBadge({ frequency: "monthly", interval_months: 2 })).to.equal(
        '<span class="frequency-badge monthly">every 2 months</span>',
      );
    });

    it("escapes the frequency", () => {
      expect(getFrequencyBadge({ frequency: '"><b>' })).not.to.include("<b>");
    });

    it("returns empty string without a frequency", () => {
      expect(getFrequencyBadge({ frequency: "" })).to.equal("");
    });
  });

  describe("getScenarioBadge", () => {
    it("should return active badge for active scenario", () => {
      const badge = getScenarioBadge("Test Scenario", true);
      expect(badge).to.include('class="scenario-badge badge-active"');
      expect(badge).to.include(">Test Scenario</span>");
    });

    it("should return inactive badge for inactive scenario", () => {
      const badge = getScenarioBadge("Test Scenario", false);
      expect(badge).to.include('class="scenario-badge badge-inactive"');
      expect(badge).to.include(">Test Scenario</span>");
    });

    it("should escape HTML in scenario name", () => {
      const badge = getScenarioBadge("<script>alert('xss')</script>", true);
      expect(badge).to.not.include("<script>");
      expect(badge).to.include("&lt;script&gt;");
    });

    it("should handle empty scenario name", () => {
      const badge = getScenarioBadge("", true);
      expect(badge).to.include('class="scenario-badge badge-active"');
      expect(badge).to.include("></span>");
    });

    it("should handle special characters in scenario name", () => {
      const badge = getScenarioBadge("Test & 'Scenario' \"Name\"", true);
      expect(badge).to.include("&amp;");
      expect(badge).to.include("&#39;");
      expect(badge).to.include("&quot;");
    });
  });

  describe("getStatusBadge", () => {
    it("should return active status badge", () => {
      const badge = getStatusBadge("active");
      expect(badge).to.include('class="status-badge badge-active"');
      expect(badge).to.include(">Active</span>");
    });

    it("should return inactive status badge", () => {
      const badge = getStatusBadge("inactive");
      expect(badge).to.include('class="status-badge badge-inactive"');
      expect(badge).to.include(">Inactive</span>");
    });

    it("should return pending status badge", () => {
      const badge = getStatusBadge("pending");
      expect(badge).to.include('class="status-badge badge-pending"');
      expect(badge).to.include(">Pending</span>");
    });

    it("should return completed status badge", () => {
      const badge = getStatusBadge("completed");
      expect(badge).to.include('class="status-badge badge-completed"');
      expect(badge).to.include(">Completed</span>");
    });

    it("should handle uppercase status", () => {
      const badge = getStatusBadge("ACTIVE");
      expect(badge).to.include('class="status-badge badge-active"');
      expect(badge).to.include(">Active</span>");
    });

    it("should return empty string for undefined status", () => {
      const badge = getStatusBadge(undefined);
      expect(badge).to.equal("");
    });

    it("should return empty string for unknown status", () => {
      const badge = getStatusBadge("unknown");
      expect(badge).to.equal("");
    });
  });

  describe("HTML Safety", () => {
    it("should escape HTML in account type badge content", () => {
      // This tests implementation detail - badges should not allow XSS
      const badge = getAccountTypeBadge("cash");
      expect(badge).to.match(/<span class="account-type-badge badge-cash">Cash<\/span>/);
    });

    it("should not execute scripts in scenario names", () => {
      const maliciousName = '"><script>alert("xss")</script><span class="';
      const badge = getScenarioBadge(maliciousName, true);
      expect(badge).to.not.include("<script>");
      expect(badge).to.include("&quot;&gt;&lt;script&gt;");
    });
  });

  describe("Edge Cases", () => {
    it("should handle whitespace-only strings", () => {
      expect(getAccountTypeBadge("   ")).to.equal("");
    });

    it("should handle numeric values passed as account type", () => {
      const badge = getAccountTypeBadge(123);
      expect(badge).to.equal("");
    });

    it("should handle boolean false as isActive parameter", () => {
      const badge = getScenarioBadge("Test", false);
      expect(badge).to.include("badge-inactive");
    });

    it("should handle boolean true as isActive parameter", () => {
      const badge = getScenarioBadge("Test", true);
      expect(badge).to.include("badge-active");
    });
  });

  describe("getSourceBadge (#699)", () => {
    it("labels a known live provider", () => {
      const badge = getSourceBadge("simplefin");
      expect(badge).to.include('class="badge badge-source"');
      expect(badge).to.include(">SimpleFIN<");
    });

    it("returns empty for no source", () => {
      expect(getSourceBadge(null)).to.equal("");
      expect(getSourceBadge(undefined)).to.equal("");
    });

    it("escapes an unknown provider id", () => {
      expect(getSourceBadge("<b>")).to.include("&lt;b&gt;");
    });
  });

  describe("getRuleBadge (#538)", () => {
    it("names the rule in words, not color alone", () => {
      const badge = getRuleBadge();
      expect(badge).to.include('data-testid="rule-badge"');
      expect(badge).to.include('title="Set by a rule"');
      expect(badge).to.match(/>Rule<\/span>$/);
    });
  });
});
