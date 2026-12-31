// A note for each month in its month in review (#2632): migration, repository, service, routes and card.

const fs = require("fs");
const path = require("path");
const { expect } = require("chai");
const express = require("express");
const request = require("supertest");
const BetterSqlite3 = require("better-sqlite3");
const { MigrationRunner } = require("../dist/database/MigrationRunner");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { errorHandler } = require("../dist/middleware/errorHandler");
const { MONTH_NOTE_MAX_LENGTH } = require("../dist/models/MonthNote");
const { renderMonthNote } = require("../dist/views/month/MonthNote");
const { getTestDatabasePath } = require("./helpers/testDatabase");

const MIGRATION_DIR = path.join(__dirname, "..", "src", "database", "migrations");

describe("Migration: month_notes (#2632)", function () {
  this.timeout(30000);

  it("stores one note per month", async function () {
    const db = new BetterSqlite3(":memory:");
    await new MigrationRunner(db, MIGRATION_DIR, true).runMigrations();
    db.prepare("INSERT INTO month_notes (month, note) VALUES ('2026-11', 'first')").run();
    expect(() => db.prepare("INSERT INTO month_notes (month, note) VALUES ('2026-11', 'second')").run()).to.throw();
    db.close();
  });
});

describe("Month note (#2632)", function () {
  this.timeout(30000);
  let db;
  let container;
  let app;

  before(async function () {
    db = DatabaseManager.getTestInstance(getTestDatabasePath("month-note"));
    await db.waitUntilReady();
    container = ServiceContainer.forDatabase(db);
    container.override("householdClockService", { today: async () => "2026-12-14", currentMonth: async () => "2026-12", getTimeZone: async () => null });
    app = express();
    app.use(express.json());
    app.use(express.urlencoded({ extended: true }));
    app.use((req, _res, next) => {
      req.services = container;
      next();
    });
    app.use("/api", require("../dist/routes/month").default);
    app.use(errorHandler);
  });

  after(async function () {
    await db.close();
    DatabaseManager.clearTestInstance(db.getDatabasePath());
    fs.rmSync(db.getDatabasePath(), { force: true });
  });

  describe("service", function () {
    it("has no note until one is saved", async function () {
      expect(await container.get("monthNoteService").noteOf("2026-09")).to.equal("");
    });

    it("saves, rewrites and clears a note, keeping each month's apart", async function () {
      const service = container.get("monthNoteService");
      await service.save("2026-10", "  Car repair  ");
      await service.save("2026-08", "Holiday");
      expect(await service.noteOf("2026-10")).to.equal("Car repair");
      await service.save("2026-10", "Car repair, then new tyres");
      expect(await service.noteOf("2026-10")).to.equal("Car repair, then new tyres");
      await service.save("2026-10", "   ");
      expect(await service.noteOf("2026-10")).to.equal("");
      expect(await service.noteOf("2026-08")).to.equal("Holiday");
    });

    it("refuses a note over the cap", async function () {
      let error;
      try {
        await container.get("monthNoteService").save("2026-07", "x".repeat(MONTH_NOTE_MAX_LENGTH + 1));
      } catch (e) {
        error = e;
      }
      expect(error && error.message).to.include(String(MONTH_NOTE_MAX_LENGTH));
      expect(await container.get("monthNoteService").noteOf("2026-07")).to.equal("");
    });
  });

  describe("card", function () {
    it("asks for a note when there is none, in one line", function () {
      const html = renderMonthNote({ month: "2026-11", note: "", editing: false });
      expect(html).to.include("Add a note about November");
      expect(html).to.not.include("<textarea");
    });

    it("escapes the note it shows", function () {
      const html = renderMonthNote({ month: "2026-11", note: "<script>alert(1)</script>", editing: false });
      expect(html).to.not.include("<script>");
      expect(html).to.include("&lt;script&gt;");
    });

    it("edits in a form with a counted limit and Save, Cancel and, for a kept note, Clear", function () {
      const html = renderMonthNote({ month: "2026-11", note: "Kept", editing: true });
      expect(html).to.include("<textarea");
      expect(html).to.include(`maxlength="${MONTH_NOTE_MAX_LENGTH}"`);
      expect(html).to.include('data-testid="month-note-save"');
      expect(html).to.include('data-testid="month-note-cancel"');
      expect(html).to.include('data-testid="month-note-clear"');
      expect(renderMonthNote({ month: "2026-11", note: "", editing: true })).to.not.include("month-note-clear");
    });
  });

  describe("routes", function () {
    it("opens the editor, saves, shows and clears the note", async function () {
      const edit = await request(app).get("/api/month/review/note?month=2026-11&edit=1").expect(200);
      expect(edit.text).to.include("<textarea");
      const saved = await request(app).post("/api/month/review/note").type("form").send({ month: "2026-11", note: "Roof <b>repair</b>" }).expect(200);
      expect(saved.text).to.include("Roof &lt;b&gt;repair&lt;/b&gt;");
      const shown = await request(app).get("/api/month/review/note?month=2026-11").expect(200);
      expect(shown.text).to.include("Roof &lt;b&gt;repair&lt;/b&gt;");
      const cleared = await request(app).post("/api/month/review/note").type("form").send({ month: "2026-11", note: "" }).expect(200);
      expect(cleared.text).to.include("Add a note about November");
    });

    it("refuses a bad month and a note over the cap", async function () {
      await request(app).post("/api/month/review/note").type("form").send({ month: "November", note: "x" }).expect(400);
      await request(app).post("/api/month/review/note").type("form").send({ month: "2026-11", note: "x".repeat(MONTH_NOTE_MAX_LENGTH + 1) }).expect(400);
    });
  });
});
