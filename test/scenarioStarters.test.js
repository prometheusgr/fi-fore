const { expect } = require("chai");
const { SCENARIO_STARTERS } = require("../dist/models/ScenarioStarter");
const { resolveScenarioStarters, starterPlanItems } = require("../dist/services/scenarioStarters");
const { findVoiceBreaches } = require("../dist/utils/voiceGuard");

// #2303: What if starters lay out an event's plan lines; the household fills in its own amounts.

describe("scenario starters (#2303)", () => {
  it("offers five events and four changes to a need, each with a one-line reason", () => {
    expect(SCENARIO_STARTERS.map((starter) => starter.name)).to.deep.equal([
      "A child",
      "A car",
      "A home",
      "A job loss",
      "Stopping work",
      "A roommate",
      "A cheaper place",
      "A cheaper car",
      "Another way to get around",
    ]);
    expect(SCENARIO_STARTERS.filter((s) => s.kind === "needs-lever").map((s) => s.key)).to.deep.equal(["roommate", "cheaper-place", "cheaper-car", "get-around"]);
    expect(SCENARIO_STARTERS.filter((s) => s.kind === "event")).to.have.length(5);
    for (const starter of SCENARIO_STARTERS) {
      expect(starter.reason, starter.name).to.be.a("string").and.not.match(/\n/);
      expect(starter.reason.length, starter.name).to.be.greaterThan(0);
      expect(starter.lines.length, starter.name).to.be.greaterThan(0);
    }
  });

  it("gives each starter a unique key", () => {
    const keys = SCENARIO_STARTERS.map((starter) => starter.key);
    expect(new Set(keys).size).to.equal(keys.length);
  });

  it("holds no amounts: the household's costs are its own", () => {
    for (const starter of SCENARIO_STARTERS) {
      for (const line of starter.lines) {
        const keys = Object.keys(line).filter((key) => !["match", "fill", "replacedBy"].includes(key)).sort();
        expect(keys, `${starter.name}: ${line.label}`).to.deep.equal(["category", "direction", "frequency", "label"]);
      }
    }
  });

  it("lays out a child's childcare, medical, a one-time setup and less income during leave", () => {
    const child = SCENARIO_STARTERS.find((starter) => starter.key === "child");
    expect(child.lines.map((line) => line.category)).to.include.members([
      "Childcare",
      "Medical Care",
      "Paycheck",
    ]);
    expect(child.lines.some((line) => line.frequency === "once")).to.equal(true);
    expect(child.lines.find((line) => line.category === "Paycheck").direction).to.equal("out");
  });

  it("names events and never advises", () => {
    for (const starter of SCENARIO_STARTERS) {
      const copy = [starter.name, starter.reason, ...starter.lines.map((line) => line.label)].join("\n");
      expect(findVoiceBreaches(copy), starter.name).to.deep.equal([]);
      expect(copy, starter.name).to.not.match(/\?/);
    }
  });

  describe("changes to a need (#2579)", () => {
    const CATEGORIES = ["Paycheck", "Rent", "Home Mortgage", "Automotive", "Loans", "Gasoline/Fuel", "Insurance", "Transportation"];
    const plan = [
      { id: 1, category: "Paycheck", amount: 5700, frequency: "monthly", target_month: "2026-01" },
      { id: 2, category: "Home Mortgage", amount: -1650, frequency: "monthly", target_month: "2026-01", title: "Home loan" },
      { id: 3, category: "Insurance", amount: -118, frequency: "monthly", target_month: "2026-01", notes: "Auto insurance" },
      { id: 4, category: "Insurance", amount: -40, frequency: "monthly", target_month: "2026-01", notes: "Renters insurance" },
      { id: 5, category: "Gasoline/Fuel", amount: -140, frequency: "monthly", target_month: "2026-01", forecast_type: "category" },
      { id: 6, category: "Automotive", amount: -385, frequency: "monthly", target_month: "2026-01", title: "Car loan" },
      { id: 7, category: "Automotive", amount: -600, frequency: "yearly", target_month: "2026-05", title: "Upkeep" },
    ];
    const starter = (key, items = plan) => resolveScenarioStarters(CATEGORIES, items, "2027-01").find((s) => s.key === key);
    const line = (s, label) => s.lines.find((l) => l.label === label);

    it("files a roommate's rent under the household's home category, coming in, so income stays as it is", () => {
      const roommate = starter("roommate");
      expect(roommate.lines).to.deep.equal([{ label: "Rent from a roommate", category: "Home Mortgage", frequency: "monthly", direction: "in", amount: 0, month: null, endMonth: null }]);
    });

    it("stops today's home cost at its own amount and starts a new one for the household to enter", () => {
      const place = starter("cheaper-place");
      expect(line(place, "Home cost now")).to.deep.equal({ label: "Home cost now", category: "Home Mortgage", frequency: "monthly", direction: "in", amount: 1650, month: null, endMonth: null, replacedBy: "Home cost at the new place" });
      expect(line(place, "Home cost at the new place")).to.include({ category: "Home Mortgage", direction: "out", amount: 0 });
    });

    it("stops a car's payment, fuel, insurance and upkeep at their amounts, and starts new ones at $0", () => {
      const car = starter("cheaper-car");
      expect(car.lines.filter((l) => l.direction === "in").map((l) => [l.label, l.category, l.frequency, l.amount])).to.deep.equal([
        ["Car payment now", "Automotive", "monthly", 385],
        ["Fuel now", "Gasoline/Fuel", "monthly", 140],
        ["Car insurance now", "Insurance", "monthly", 118],
        ["Car upkeep now", "Automotive", "yearly", 600],
      ]);
      const next = car.lines.filter((l) => l.direction === "out");
      expect(next.every((l) => l.amount === 0)).to.equal(true);
      expect(next.map((l) => l.category)).to.deep.equal(["Automotive", "Gasoline/Fuel", "Insurance", "Automotive"]);
    });

    it("starts a stopped line on the item's next due month from the what-if's first month", () => {
      expect(line(starter("cheaper-car"), "Car upkeep now")).to.include({ frequency: "yearly", month: "2027-05" });
      const later = plan.map((item) => (item.id === 2 ? { ...item, target_month: "2027-06" } : item));
      expect(line(starter("cheaper-place", later), "Home cost now")).to.include({ month: "2027-06" });
    });

    it("carries a matched item's last month, so a loan that ends stops being set against the plan then", () => {
      const items = plan.map((item) => (item.id === 6 ? { ...item, end_month: "2031-02" } : item));
      expect(starter("get-around", items).lines[0]).to.include({ label: "Car payment ends", endMonth: "2031-02" });
    });

    it("ends the car's costs and starts a transit or bike cost", () => {
      const around = starter("get-around");
      expect(around.lines.map((l) => [l.label, l.direction, l.amount])).to.deep.equal([
        ["Car payment ends", "in", 385],
        ["Fuel ends", "in", 140],
        ["Car insurance ends", "in", 118],
        ["Car upkeep ends", "in", 600],
        ["Transit or bike", "out", 0],
      ]);
      expect(line(around, "Transit or bike").category).to.equal("Transportation");
    });

    it("keeps a matched item's frequency, and names each when several match", () => {
      const items = [...plan, { id: 8, category: "Rent", amount: -300, frequency: "quarterly", target_month: "2026-02", title: "Storage unit" }];
      const now = starter("cheaper-place", items).lines.filter((l) => l.direction === "in");
      expect(now.map((l) => [l.label, l.category, l.frequency, l.amount])).to.deep.equal([
        ["Home cost now (Home loan)", "Home Mortgage", "monthly", 1650],
        ["Home cost now (Storage unit)", "Rent", "quarterly", 300],
      ]);
    });

    it("leaves a line at $0 under the starter's own category when the plan has no matching item", () => {
      const place = starter("cheaper-place", []);
      expect(line(place, "Home cost now")).to.include({ category: "Rent", amount: 0 });
      expect(starter("roommate", []).lines[0]).to.include({ category: "Rent", amount: 0 });
      expect(line(starter("cheaper-car", []), "Car payment now")).to.include({ category: "Automotive", amount: 0 });
    });

    it("gives each starter its items as POST /api/scenarios takes them: signed, from the what-if's month or the item's own", () => {
      const car = starter("cheaper-car");
      expect(car.items.find((i) => i.title === "Car payment now")).to.deep.equal({ category: "Automotive", title: "Car payment now", amount: 385, frequency: "monthly", target_month: "2027-01" });
      expect(car.items.find((i) => i.title === "Car upkeep now")).to.include({ amount: 600, target_month: "2027-05" });
      expect(car.items.find((i) => i.title === "New car payment")).to.include({ amount: 0, target_month: "2027-01" });
      const ending = starter("get-around", plan.map((item) => (item.id === 6 ? { ...item, end_month: "2031-02" } : item)));
      expect(ending.items[0]).to.include({ end_month: "2031-02" });
      expect(resolveScenarioStarters(["Rent"], [], "2027-01").find((s) => s.key === "cheaper-car").items).to.deep.equal([]);
    });

    it("opens the first new cost still at $0, else the first line at $0, with the way its money goes", () => {
      expect(starter("get-around", plan.filter((item) => item.id !== 3 && item.id !== 7)).opens).to.deep.equal({ title: "Transit or bike", sign: -1 });
      expect(starter("cheaper-car").opens).to.deep.equal({ title: "New car payment", sign: -1 });
      expect(starter("roommate").opens).to.deep.equal({ title: "Rent from a roommate", sign: 1 });
    });

    describe("starterPlanItems", () => {
      it("keeps the plan's own recurring spending that runs from this month, not what-if lines, one-time, ended or repeating lines", () => {
        const items = [
          ...plan,
          { id: 9, category: "Rent", amount: -900, frequency: "monthly", target_month: "2027-01", scenario_id: 3 },
          { id: 10, category: "Rent", amount: -500, frequency: "once", target_month: "2027-01" },
          { id: 11, category: "Rent", amount: -800, frequency: "monthly", target_month: "2025-01", end_month: "2026-11" },
          { id: 12, category: "Rent", amount: -100, frequency: "monthly", target_month: "2026-01", interval_months: 2 },
        ];
        expect(starterPlanItems(items, "2027-01").map((i) => i.id)).to.deep.equal([2, 3, 4, 5, 6, 7]);
        expect(starterPlanItems([{ ...plan[1], end_month: "2026-12" }], "2027-01")).to.deep.equal([]);
      });
    });
  });

  it("gives each line title one way its money goes across every starter, so a $0 line can be read back by its title", () => {
    const seen = new Map();
    for (const starter of SCENARIO_STARTERS) {
      for (const line of starter.lines) {
        if (seen.has(line.label)) expect(seen.get(line.label), line.label).to.equal(line.direction);
        seen.set(line.label, line.direction);
      }
    }
  });

  describe("resolveScenarioStarters", () => {
    const car = () => resolveScenarioStarters(["automotive", "Loans", "Insurance", "Gasoline/Fuel"]).find((s) => s.key === "car");

    it("files a line under the household's own spelling of its category", () => {
      expect(car().lines[0].category).to.equal("automotive");
    });

    it("leaves a line's category blank when the household deleted it, so the picker asks", () => {
      const resolved = resolveScenarioStarters(["Loans"]).find((s) => s.key === "car");
      expect(resolved.lines.find((line) => line.label === "Insurance").category).to.equal("");
      expect(resolved.lines.find((line) => line.category === "Loans")).to.not.equal(undefined);
    });

    it("keeps every starter's name, reason and lines in order", () => {
      const resolved = resolveScenarioStarters([]);
      expect(resolved.map((s) => s.name)).to.deep.equal(SCENARIO_STARTERS.map((s) => s.name));
      expect(resolved[0].lines.map((l) => l.label)).to.deep.equal(SCENARIO_STARTERS[0].lines.map((l) => l.label));
    });
  });
});
