const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const errorHandlerModule = require("../dist/middleware/errorHandler");
const { errorHandler } = errorHandlerModule;
const { appShellForPageLoads } = require("../dist/middleware/appShellForPageLoads");
const { NotFoundError, ValidationError, ConflictError } = require("../dist/errors/AppError");

const UNEXPECTED_COPY = "Something went wrong. Try again.";

function appThrowing(err, { method = "get" } = {}) {
  const app = express();
  app.use(appShellForPageLoads());
  app[method]("/boom", async () => {
    await Promise.resolve();
    throw err;
  });
  app.use(errorHandler);
  return app;
}

const htmx = { "HX-Request": "true" };
const pageLoad = { Accept: "text/html,application/xhtml+xml,*/*;q=0.8", "Sec-Fetch-Dest": "document" };

describe("errorHandler (#1646)", () => {
  let originalConsoleError;
  let logged;

  beforeEach(() => {
    originalConsoleError = console.error;
    logged = [];
    console.error = (...args) => logged.push(args);
  });

  afterEach(() => {
    console.error = originalConsoleError;
  });

  it("drops asyncHandler: Express 5 forwards async throws itself", () => {
    expect(errorHandlerModule).to.not.have.property("asyncHandler");
  });

  it("logs the method, path and error of a throw from an async route", async () => {
    const err = new Error("Test error");
    await request(appThrowing(err)).get("/boom");
    const [message, actual] = logged[0];
    expect(message).to.include("[GET]");
    expect(message).to.include("/boom");
    expect(actual).to.equal(err);
  });

  describe("API calls get JSON", () => {
    it("answers an AppError with its status and code", async () => {
      const res = await request(appThrowing(new NotFoundError("Transaction", 123))).get("/boom");
      expect(res.status).to.equal(404);
      expect(res.body).to.deep.equal({
        success: false,
        error: { message: "Transaction not found: 123", code: "NOT_FOUND" },
      });
    });

    it("answers a ValidationError from a POST with 400", async () => {
      const res = await request(appThrowing(new ValidationError("Missing required field"), { method: "post" })).post(
        "/boom",
      );
      expect(res.status).to.equal(400);
      expect(res.body.error).to.deep.equal({ message: "Missing required field", code: "VALIDATION_ERROR" });
    });

    it("answers a plain Error with 500 INTERNAL_ERROR and the standard copy, never its message (#2687)", async () => {
      const res = await request(appThrowing(new Error("SQLITE_IOERR at C:/data/fi-fore.db"))).get("/boom");
      expect(res.status).to.equal(500);
      expect(res.body).to.deep.equal({
        success: false,
        error: { message: UNEXPECTED_COPY, code: "INTERNAL_ERROR" },
      });
    });

    it("answers a controller fetch (Sec-Fetch-Dest empty) with JSON", async () => {
      const res = await request(appThrowing(new ConflictError("Already matched")))
        .get("/boom")
        .set({ Accept: "*/*", "Sec-Fetch-Dest": "empty" });
      expect(res.status).to.equal(409);
      expect(res.type).to.equal("application/json");
    });
  });

  describe("htmx requests get the standard alert fragment", () => {
    it("shows an AppError's message, escaped, with its status", async () => {
      const res = await request(appThrowing(new ValidationError('Bad <script>alert("x")</script> month'), { method: "post" }))
        .post("/boom")
        .set(htmx);
      expect(res.status).to.equal(400);
      expect(res.type).to.equal("text/html");
      expect(res.text).to.equal(
        '<div class="alert alert-error" role="alert" data-testid="request-error">Bad &lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; month</div>',
      );
    });

    it("hides a plain Error's internal message behind the standard copy", async () => {
      const res = await request(appThrowing(new Error("SQLITE_CONSTRAINT: secret detail"))).get("/boom").set(htmx);
      expect(res.status).to.equal(500);
      expect(res.text).to.include(UNEXPECTED_COPY);
      expect(res.text).to.not.include("SQLITE");
      expect(res.text).to.not.include("at ");
    });

    it("sends a fragment, not the app shell", async () => {
      const res = await request(appThrowing(new Error("boom"))).get("/boom").set(htmx);
      expect(res.text).to.not.match(/<!doctype/i);
    });
  });

  describe("page navigations get a full error page", () => {
    it("wraps the alert in the app shell with the status kept", async () => {
      const res = await request(appThrowing(new Error("internal detail"))).get("/boom").set(pageLoad);
      expect(res.status).to.equal(500);
      expect(res.text).to.match(/^<!doctype html>/i);
      expect(res.text).to.include('class="alert alert-error" role="alert"');
      expect(res.text).to.include(UNEXPECTED_COPY);
      expect(res.text).to.not.include("internal detail");
    });

    it("shows a NotFoundError's message on the page with 404", async () => {
      const res = await request(appThrowing(new NotFoundError("Scenario", 7))).get("/boom").set(pageLoad);
      expect(res.status).to.equal(404);
      expect(res.type).to.equal("text/html");
      expect(res.text).to.include("Scenario not found: 7</div>");
    });
  });

  it("hands an error after headers were sent to the next error handler", async () => {
    const app = express();
    app.get("/late", (_req, res) => {
      res.write("partial");
      throw new Error("too late");
    });
    let forwarded;
    app.use(errorHandler);
    app.use((err, _req, res, _next) => {
      forwarded = err;
      res.end();
    });
    await request(app).get("/late");
    expect(forwarded).to.be.an("error");
    expect(forwarded.message).to.equal("too late");
  });
});
