// The household's "today" comes from its stored time zone, or the process zone when unset (#1343, #290).

const { expect } = require("chai");
const sinon = require("sinon");
const { DatabaseManager } = require("../dist/database/DatabaseManager");
const { ServiceContainer } = require("../dist/core/ServiceContainer");
const { getTestDatabasePath } = require("./helpers/testDatabase");
const { pinTimezone } = require("./helpers/pinTimezone");
const { dateInTimeZone, isTimeZone } = require("../dist/utils/dateUtils");
const { householdToday, householdMonth } = require("../dist/core/householdToday");
const { ValidationError } = require("../dist/errors/AppError");
const { HOUSEHOLD_TIME_ZONE_KEY, DEFAULT_HOUSEHOLD_TIME_ZONE } = require("../dist/services/HouseholdClockService");

// 20:00 on Oct 4 in Los Angeles is already 03:00 on Oct 5 in UTC.
const LA_EVENING_OCT_4 = new Date("2026-10-05T03:00:00Z");

describe("household day (#1343)", function () {
  pinTimezone("UTC");

  describe("dateInTimeZone", function () {
    it("is the day in the given zone", function () {
      expect(dateInTimeZone(LA_EVENING_OCT_4, "America/Los_Angeles")).to.equal("2026-10-04");
      expect(dateInTimeZone(LA_EVENING_OCT_4, "Asia/Tokyo")).to.equal("2026-10-05");
    });

    it("is the process zone's day when no zone is set", function () {
      expect(dateInTimeZone(LA_EVENING_OCT_4, null)).to.equal("2026-10-05");
    });

    it("turns over at local midnight on both sides of a DST change", function () {
      // US clocks spring forward on 2026-03-08: midnight is 08:00Z before, 07:00Z the next night.
      expect(dateInTimeZone(new Date("2026-03-08T07:59:00Z"), "America/Los_Angeles")).to.equal("2026-03-07");
      expect(dateInTimeZone(new Date("2026-03-08T08:00:00Z"), "America/Los_Angeles")).to.equal("2026-03-08");
      expect(dateInTimeZone(new Date("2026-03-09T06:59:00Z"), "America/Los_Angeles")).to.equal("2026-03-08");
      expect(dateInTimeZone(new Date("2026-03-09T07:00:00Z"), "America/Los_Angeles")).to.equal("2026-03-09");
    });
  });

  describe("isTimeZone", function () {
    it("accepts an IANA zone and refuses anything else", function () {
      expect(isTimeZone("America/Los_Angeles")).to.equal(true);
      expect(isTimeZone("Europe/Zurich")).to.equal(true);
      expect(isTimeZone("Mars/Olympus_Mons")).to.equal(false);
      expect(isTimeZone("")).to.equal(false);
      expect(isTimeZone("<script>")).to.equal(false);
    });
  });

  describe("HouseholdClockService and householdToday(req)", function () {
    let dbA;
    let dbB;
    let householdA;
    let householdB;
    let clock;

    before(async function () {
      dbA = DatabaseManager.getTestInstance(getTestDatabasePath("household-clock-a"));
      dbB = DatabaseManager.getTestInstance(getTestDatabasePath("household-clock-b"));
      await Promise.all([dbA.waitUntilReady(), dbB.waitUntilReady()]);
      householdA = ServiceContainer.forDatabase(dbA);
      householdB = ServiceContainer.forDatabase(dbB);
      clock = sinon.useFakeTimers({ now: LA_EVENING_OCT_4, toFake: ["Date"], shouldClearNativeTimers: true });
    });

    beforeEach(async function () {
      for (const db of [dbA, dbB]) {
        await db.runAsync("DELETE FROM user_preferences WHERE preference_key = ?", [HOUSEHOLD_TIME_ZONE_KEY]);
      }
    });

    after(async function () {
      clock.restore();
      await Promise.all([dbA.close(), dbB.close()]);
    });

    const clockOf = (household) => household.get("householdClockService");

    it("is unset by default, so the day is the process zone's", async function () {
      expect(DEFAULT_HOUSEHOLD_TIME_ZONE).to.equal(null);
      expect(await clockOf(householdA).getTimeZone()).to.equal(null);
      expect(await clockOf(householdA).today()).to.equal("2026-10-05");
    });

    it("counts the day in the stored zone", async function () {
      await clockOf(householdA).setTimeZone("America/Los_Angeles");

      expect(await clockOf(householdA).getTimeZone()).to.equal("America/Los_Angeles");
      expect(await clockOf(householdA).today()).to.equal("2026-10-04");
      expect(await clockOf(householdA).currentMonth()).to.equal("2026-10");
    });

    it("stores a zone in its canonical spelling", async function () {
      await clockOf(householdA).setTimeZone("america/los_angeles");

      expect(await clockOf(householdA).getTimeZone()).to.equal("America/Los_Angeles");
    });

    it("stores a seeded zone in the list's spelling", async function () {
      await clockOf(householdA).seedTimeZone("europe/zurich");

      expect(await clockOf(householdA).getTimeZone()).to.equal("Europe/Zurich");
    });

    it("stores an alias or a name the list spells another way as a zone the list holds", async function () {
      const zones = clockOf(householdA).zoneOptions();

      for (const name of ["us/pacific", "Asia/Kolkata", "Asia/Calcutta", "etc/utc"]) {
        await clockOf(householdA).setTimeZone(name);
        expect(zones, name).to.include(await clockOf(householdA).getTimeZone());
      }
    });

    it("offers UTC alongside the IANA zones", function () {
      const zones = clockOf(householdA).zoneOptions();

      expect(zones).to.include("UTC");
      expect(zones).to.include("America/Los_Angeles");
      expect(new Set(zones).size).to.equal(zones.length);
    });

    it("rejects a zone that is not an IANA name and keeps the old one", async function () {
      await clockOf(householdA).setTimeZone("Europe/Zurich");

      let thrown;
      try {
        await clockOf(householdA).setTimeZone("Mars/Olympus_Mons");
      } catch (err) {
        thrown = err;
      }
      expect(thrown).to.be.instanceOf(ValidationError);
      expect(await clockOf(householdA).getTimeZone()).to.equal("Europe/Zurich");
    });

    it("goes back to the process zone when cleared", async function () {
      await clockOf(householdA).setTimeZone("America/Los_Angeles");
      await clockOf(householdA).setTimeZone("");

      expect(await clockOf(householdA).getTimeZone()).to.equal(null);
      expect(await clockOf(householdA).today()).to.equal("2026-10-05");
    });

    it("takes the browser's zone only while none is set", async function () {
      expect(await clockOf(householdA).seedTimeZone("America/Los_Angeles")).to.equal(true);
      expect(await clockOf(householdA).seedTimeZone("Asia/Tokyo")).to.equal(false);

      expect(await clockOf(householdA).getTimeZone()).to.equal("America/Los_Angeles");
    });

    it("keeps a household's choice of the process zone when a browser later sends its own", async function () {
      await clockOf(householdA).setTimeZone("America/Los_Angeles");
      await clockOf(householdA).setTimeZone("");

      expect(await clockOf(householdA).seedTimeZone("Asia/Tokyo")).to.equal(false);
      expect(await clockOf(householdA).getTimeZone()).to.equal(null);
    });

    it("takes only the first of two browsers seeding at once", async function () {
      const results = await Promise.all([
        clockOf(householdA).seedTimeZone("America/Los_Angeles"),
        clockOf(householdA).seedTimeZone("Asia/Tokyo"),
      ]);

      expect(results).to.deep.equal([true, false]);
      expect(await clockOf(householdA).getTimeZone()).to.equal("America/Los_Angeles");
    });

    it("ignores a browser zone that is not an IANA name", async function () {
      expect(await clockOf(householdA).seedTimeZone("Mars/Olympus_Mons")).to.equal(false);
      expect(await clockOf(householdA).getTimeZone()).to.equal(null);
    });

    it("resolves each request's household: two households, two zones", async function () {
      await clockOf(householdA).setTimeZone("America/Los_Angeles");
      await clockOf(householdB).setTimeZone("Asia/Tokyo");

      expect(await householdToday({ services: householdA })).to.equal("2026-10-04");
      expect(await householdToday({ services: householdB })).to.equal("2026-10-05");
      expect(await householdMonth({ services: householdA })).to.equal("2026-10");
    });
  });
});
