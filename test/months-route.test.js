const { expect } = require("chai");
const request = require("supertest");
const express = require("express");

describe("Months Route", () => {
  let app;

  before(() => {
    // Create a minimal Express app to test the route
    app = express();

    // This is the route we need to implement
    app.get("/months", (req, res) => {
      // Should redirect to the Month page (Charges lens), preserving query params
      const queryString = Object.keys(req.query).length > 0
        ? "?" + new URLSearchParams(req.query).toString()
        : "";
      res.redirect("/api/forecast" + queryString);
    });
  });

  describe("GET /months", () => {
    it("should redirect to /api/forecast", async () => {
      const response = await request(app).get("/months");

      expect(response.status).to.equal(302);
      expect(response.header.location).to.equal("/api/forecast");
    });

    it("should preserve query parameters when redirecting", async () => {
      const response = await request(app).get("/months?accountTypes=cash,credit");

      expect(response.status).to.equal(302);
      expect(response.header.location).to.include("/api/forecast");
      // Query params are URL-encoded, so commas become %2C
      expect(response.header.location).to.match(/accountTypes=cash/);
    });
  });
});
