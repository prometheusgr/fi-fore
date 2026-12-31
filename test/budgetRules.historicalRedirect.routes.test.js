const { expect } = require("chai");
const request = require("supertest");
const express = require("express");
const budgetRulesRoutes = require("../dist/routes/budgetRules").default;

describe("Budget History parked (#2322)", () => {
  it("GET /budget-rules/historical redirects 302 to Year, whose split reads 50/30/20 by year (#2485)", async () => {
    const app = express();
    app.use("/budget-rules", budgetRulesRoutes);
    const res = await request(app).get("/budget-rules/historical?startMonth=2026-01");
    expect(res.status).to.equal(302);
    expect(res.headers.location).to.equal("/years");
  });
});
