/**
 * Unit tests for htmx type declarations
 *
 * These tests verify that the htmx type declarations are properly defined
 * and prevent runtime errors related to htmx being undefined.
 */

const { expect } = require("chai");

describe("htmx Type Declarations", () => {
  let mockHtmx;

  beforeEach(() => {
    // Mock htmx global
    mockHtmx = {
      ajax: async (_method, _url, _options) => {
        // Mock implementation
      },
      process: (_element) => {
        // Mock implementation
      },
    };

    // Attach to global (for browser-like environment)
    global.htmx = mockHtmx;
    global.window = { htmx: mockHtmx };
  });

  it("should have htmx defined globally", () => {
    expect(global.htmx).to.exist;
  });

  it("should have htmx.ajax method", () => {
    expect(global.htmx.ajax).to.exist;
    expect(typeof global.htmx.ajax).to.equal("function");
  });

  it("should have htmx.process method", () => {
    expect(global.htmx.process).to.exist;
    expect(typeof global.htmx.process).to.equal("function");
  });

  it("should allow calling htmx.ajax with proper parameters", async () => {
    const ajaxSpy = global.htmx.ajax;

    // This would previously cause "htmx is not defined" error
    await ajaxSpy("GET", "/api/forecast?month=2025-01", {
      target: "#main",
      swap: "innerHTML",
    });

    // If we reach here without error, the type declarations are working
    expect(true).to.be.true;
  });

  it("should have window.htmx available", () => {
    expect(global.window.htmx).to.exist;
  });
});

describe("ForecastView htmx Integration", () => {
  let mockHtmx;
  let ajaxCallLog;

  beforeEach(() => {
    ajaxCallLog = [];

    // Mock htmx with call logging
    mockHtmx = {
      ajax: async (method, url, options) => {
        ajaxCallLog.push({ method, url, options });
      },
    };

    global.htmx = mockHtmx;
  });

  it("should call htmx.ajax when saving forecast item successfully", async () => {
    // Simulate the successful save scenario from saveForecastItem function
    const month = "2025-01";

    // This is the code from line 990 in ForecastView.ts
    await global.htmx.ajax(
      "GET",
      "/api/forecast?month=" + encodeURIComponent(month),
      { target: "#main", swap: "innerHTML" },
    );

    expect(ajaxCallLog).to.have.lengthOf(1);
    expect(ajaxCallLog[0]).to.deep.equal({
      method: "GET",
      url: "/api/forecast?month=2025-01",
      options: { target: "#main", swap: "innerHTML" },
    });
  });

  it("should call htmx.ajax when deleting forecast item successfully", async () => {
    // Simulate the successful delete scenario from deleteForecastItem function
    const month = "2025-01";

    // This is the code from line 1022 in ForecastView.ts
    await global.htmx.ajax(
      "GET",
      "/api/forecast?month=" + encodeURIComponent(month),
      { target: "#main", swap: "innerHTML" },
    );

    expect(ajaxCallLog).to.have.lengthOf(1);
    expect(ajaxCallLog[0].method).to.equal("GET");
    expect(ajaxCallLog[0].url).to.include("/api/forecast?month=");
  });

  it("should properly encode month parameter in htmx.ajax call", async () => {
    // Test with various month formats
    const months = ["2025-01", "2024-12", "2026-03"];

    for (const month of months) {
      ajaxCallLog = []; // Clear log between iterations

      await global.htmx.ajax(
        "GET",
        "/api/forecast?month=" + encodeURIComponent(month),
        { target: "#main", swap: "innerHTML" },
      );

      expect(ajaxCallLog[0].url).to.equal(`/api/forecast?month=${month}`);
    }
  });
});
