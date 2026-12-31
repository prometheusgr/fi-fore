const { expect } = require("chai");
const { parsePlanCsv } = require("../dist/services/planImportParser");

// #1039: a household's plan spreadsheet read as plan items, in two layouts, never dropping a row silently.

const NOW = "2026-11";

const csv = (...lines) => lines.join("\n") + "\n";

const item = (parsed, name) => parsed.items.find((i) => i.name === name);

describe("plan import parser (#1039)", () => {
  describe("one row per item with a frequency column", () => {
    const HEADER = "Name,Category,Bucket,Amount,Frequency,Start month,End month";

    it("reads every column of the plan template layout", () => {
      const parsed = parsePlanCsv(
        csv(
          HEADER,
          "Paycheck,Paycheck,,5000,monthly,2027-01,",
          "Car insurance,Insurance,Needs,-600,quarterly,2027-01,2028-12",
          "Property tax,Taxes,Needs,-1200,yearly,2027-04,",
          "New laptop,Electronics,Wants,-600,once,2027-09,",
        ),
        NOW,
      );

      expect(parsed.problem).to.equal(null);
      expect(parsed.layout).to.equal("frequency");
      expect(parsed.rejected).to.deep.equal([]);
      expect(parsed.items).to.deep.equal([
        { row: 2, name: "Paycheck", title: "Paycheck", category: "Paycheck", amount: 5000, frequency: "monthly", startMonth: "2027-01", endMonth: null, sheetBucket: null },
        { row: 3, name: "Car insurance", title: "Car insurance", category: "Insurance", amount: -600, frequency: "quarterly", startMonth: "2027-01", endMonth: "2028-12", sheetBucket: "Needs" },
        { row: 4, name: "Property tax", title: "Property tax", category: "Taxes", amount: -1200, frequency: "yearly", startMonth: "2027-04", endMonth: null, sheetBucket: "Needs" },
        { row: 5, name: "New laptop", title: "New laptop", category: "Electronics", amount: -600, frequency: "once", startMonth: "2027-09", endMonth: null, sheetBucket: "Wants" },
      ]);
    });

    it("a Name column alone fills Name and matching text; with a matching column each keeps its own; matching alone sets no Name (#2507)", () => {
      const nameOnly = parsePlanCsv(csv("Name,Category,Amount,Frequency", "Netflix,Streaming,-15,monthly"), NOW);
      expect(nameOnly.items[0]).to.include({ name: "Netflix", title: "Netflix", category: "Streaming" });
      const both = parsePlanCsv(csv("Name,Transaction matching text,Category,Amount,Frequency", "Streaming,NETFLIX.COM,Media,-15,monthly"), NOW);
      expect(both.items[0]).to.include({ name: "NETFLIX.COM", title: "Streaming" });
      const matchingOnly = parsePlanCsv(csv("Notes,Category,Amount,Frequency", "NETFLIX.COM,Media,-15,monthly"), NOW);
      expect(matchingOnly.items[0]).to.include({ name: "NETFLIX.COM" });
      expect(matchingOnly.items[0]).to.not.have.property("title");
    });

    it("matches headers by meaning, not exact spelling", () => {
      const parsed = parsePlanCsv(csv("ITEM,  how often ,Value,Start,Until", "Gym,Monthly,-40,Jan 2027,Dec 2027"), NOW);

      expect(parsed.problem).to.equal(null);
      expect(item(parsed, "Gym")).to.include({ category: "Gym", amount: -40, frequency: "monthly", startMonth: "2027-01", endMonth: "2027-12" });
    });

    it("reads money as spreadsheets write it", () => {
      const parsed = parsePlanCsv(
        csv(
          "Name,Amount,Frequency,Start month",
          'Rent,"-$1,350.00",monthly,2027-01',
          "Daycare,(600),monthly,2027-01",
          'Bonus,"$2,000",yearly,2027-12',
        ),
        NOW,
      );

      expect(parsed.items.map((i) => i.amount)).to.deep.equal([-1350, -600, 2000]);
    });

    it("reads frequency words and month spellings a sheet might use", () => {
      const parsed = parsePlanCsv(
        csv(
          "Name,Amount,Frequency,Start month",
          "A,-1,Annually,2027-03-01",
          "B,-1,One-time,3/2027",
          "C,-1,annual,March 2027",
          "D,-1,one time,Mar-27",
        ),
        NOW,
      );

      expect(parsed.items.map((i) => [i.frequency, i.startMonth])).to.deep.equal([
        ["yearly", "2027-03"],
        ["once", "2027-03"],
        ["yearly", "2027-03"],
        ["once", "2027-03"],
      ]);
    });

    it("starts a monthly item with no start month this month", () => {
      const parsed = parsePlanCsv(csv("Name,Amount,Frequency,Start month", "Phone,-60,monthly,"), NOW);

      expect(item(parsed, "Phone").startMonth).to.equal(NOW);
    });

    it("names the category after the item when the sheet has no category", () => {
      const parsed = parsePlanCsv(csv("Name,Amount,Frequency", "Streaming,-15,monthly"), NOW);

      expect(item(parsed, "Streaming").category).to.equal("Streaming");
    });

    it("lists every row it cannot read with the reason, and skips blank rows", () => {
      const parsed = parsePlanCsv(
        csv(
          "Name,Amount,Frequency,Start month,End month",
          "No amount,,monthly,2027-01,",
          "Biweekly,-50,biweekly,2027-01,",
          "Bad month,-50,yearly,someday,",
          "Backwards,-50,monthly,2027-06,2027-01",
          "Zero,0,monthly,2027-01,",
          "Words,lots,monthly,2027-01,",
          ",,,,",
          "Yearly with no month,-90,yearly,,",
          "Total,-2000,monthly,2027-01,",
          ",-20,monthly,2027-01,",
        ),
        NOW,
      );

      expect(parsed.items).to.deep.equal([]);
      expect(parsed.rejected.map((r) => r.row)).to.deep.equal([2, 3, 4, 5, 6, 7, 9, 10, 11]);
      const reason = (row) => parsed.rejected.find((r) => r.row === row).reason;
      expect(reason(2)).to.match(/no amount/i);
      expect(reason(3)).to.match(/biweekly/);
      expect(reason(4)).to.match(/someday/);
      expect(reason(5)).to.match(/ends before it starts/i);
      expect(reason(6)).to.match(/0/);
      expect(reason(7)).to.match(/lots/);
      expect(reason(9)).to.match(/start month/i);
      expect(reason(10)).to.match(/total/i);
      expect(reason(11)).to.match(/name/i);
    });

    it("keeps quoted commas inside one field", () => {
      const parsed = parsePlanCsv(csv("Name,Category,Amount,Frequency", '"Water, sewer",Utilities,-80,monthly'), NOW);

      expect(item(parsed, "Water, sewer").category).to.equal("Utilities");
    });

    it("reads the Bucket column, the old Invest name included", () => {
      const parsed = parsePlanCsv(
        csv("Name,Bucket,Amount,Frequency", "Index fund,Invest,-100,monthly", "Hobby,wants,-30,monthly", "Odd,Fun,-5,monthly"),
        NOW,
      );

      expect(parsed.items.map((i) => i.sheetBucket)).to.deep.equal(["Savings", "Wants", null]);
    });
  });

  describe("one row per item with a column per month", () => {
    const MONTHS_2027 = ["Jan 2027", "Feb 2027", "Mar 2027", "Apr 2027", "May 2027", "Jun 2027", "Jul 2027", "Aug 2027", "Sep 2027", "Oct 2027", "Nov 2027", "Dec 2027"];
    const header = (months = MONTHS_2027) => `Item,Category,${months.join(",")}`;
    const row = (name, category, amounts) => [name, category, ...amounts].join(",");
    const every = (value, count = 12) => Array(count).fill(value);

    it("infers monthly from the same amount every month, open-ended through the sheet's last month", () => {
      const parsed = parsePlanCsv(csv(header(), row("Rent", "Rent", every("-1350"))), NOW);

      expect(parsed.layout).to.equal("months");
      expect(parsed.items).to.deep.equal([
        { row: 2, name: "Rent", category: "Rent", amount: -1350, frequency: "monthly", startMonth: "2027-01", endMonth: null, sheetBucket: null },
      ]);
    });

    it("starts a monthly item at its first month and ends it where the amounts stop", () => {
      const parsed = parsePlanCsv(
        csv(header(), row("Lessons", "Education", ["", "", "-90", "-90", "-90", "-90", "", "", "", "", "", ""])),
        NOW,
      );

      expect(item(parsed, "Lessons")).to.include({ frequency: "monthly", startMonth: "2027-03", endMonth: "2027-06" });
    });

    it("infers yearly from one month in a sheet of a year", () => {
      const amounts = every("");
      amounts[3] = "-1200";
      const parsed = parsePlanCsv(csv(header(), row("Property tax", "Taxes", amounts)), NOW);

      expect(item(parsed, "Property tax")).to.include({ frequency: "yearly", startMonth: "2027-04", endMonth: null, amount: -1200 });
    });

    it("infers one-time from one month when the sheet shows the same month a year on", () => {
      const months = [...MONTHS_2027, "Jan 2028", "Feb 2028", "Mar 2028", "Apr 2028"];
      const amounts = every("", months.length);
      amounts[2] = "-600";
      const parsed = parsePlanCsv(csv(header(months), row("New laptop", "Electronics", amounts)), NOW);

      expect(item(parsed, "New laptop")).to.include({ frequency: "once", startMonth: "2027-03" });
    });

    it("infers quarterly from the same amount every third month", () => {
      const amounts = every("");
      for (const i of [0, 3, 6, 9]) amounts[i] = "-600";
      const parsed = parsePlanCsv(csv(header(), row("Car insurance", "Insurance", amounts)), NOW);

      expect(item(parsed, "Car insurance")).to.include({ frequency: "quarterly", startMonth: "2027-01", endMonth: null });
    });

    it("reads month headers in the spellings spreadsheets export", () => {
      const parsed = parsePlanCsv(csv("Name,2027-01,February 2027,Mar-27", "Gym,-40,-40,-40"), NOW);

      expect(item(parsed, "Gym")).to.include({ frequency: "monthly", startMonth: "2027-01" });
    });

    it("lists rows whose amounts vary, land irregularly or are missing", () => {
      const irregular = every("");
      irregular[0] = "-50";
      irregular[1] = "-50";
      irregular[5] = "-50";
      const parsed = parsePlanCsv(
        csv(
          header(),
          row("Groceries", "Groceries", ["-600", "-600", "-650", ...every("-600", 9)]),
          row("Gifts", "Gifts", irregular),
          row("Nothing", "Misc", every("")),
          row("Typo", "Misc", ["-5", "five", ...every("", 10)]),
        ),
        NOW,
      );

      expect(parsed.items).to.deep.equal([]);
      const reason = (n) => parsed.rejected.find((r) => r.row === n).reason;
      expect(reason(2)).to.match(/differ/i);
      expect(reason(3)).to.match(/monthly, quarterly, yearly or one-time/i);
      expect(reason(4)).to.match(/no amount/i);
      expect(reason(5)).to.match(/five/);
    });
  });

  describe("finding the columns", () => {
    it("says what it needs when the file has neither layout", () => {
      const parsed = parsePlanCsv(csv("Date,Description,Amount", "2026-10-01,COFFEE,-4.50"), NOW);

      expect(parsed.items).to.deep.equal([]);
      expect(parsed.problem).to.match(/Frequency/);
      expect(parsed.problem).to.match(/column per month/);
    });

    it("asks for a year when month columns have none", () => {
      const parsed = parsePlanCsv(csv("Name,Jan,Feb,Mar", "Gym,-40,-40,-40"), NOW);

      expect(parsed.problem).to.match(/year/i);
    });

    it("reports an empty file", () => {
      expect(parsePlanCsv("\n\n", NOW).problem).to.match(/empty/i);
    });

    it("finds the header under a title row and counts the rows above it", () => {
      const parsed = parsePlanCsv(csv("My plan for 2027", "", "Name,Amount,Frequency,Start month", "Gym,-40,monthly,2027-01"), NOW);

      expect(parsed.rowsAboveHeader).to.equal(1);
      expect(item(parsed, "Gym")).to.include({ row: 4 });
    });

    it("strips a byte-order mark and Windows line endings", () => {
      const parsed = parsePlanCsv(`${String.fromCharCode(0xfeff)}Name,Amount,Frequency\r\nGym,-40,monthly\r\n`, NOW);

      expect(item(parsed, "Gym")).to.include({ amount: -40 });
    });
  });
});
