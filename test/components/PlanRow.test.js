// The compact plan row (#2462): Transactions' shared row for a plan line, shared with What-if's lines (#2466).

const { expect } = require("chai");
const { renderPlanLineRow, renderHistoryRow, renderWhatIfLineRow, howOftenWords, planLineTag } = require("../../dist/views/components/PlanRow");

const options = { month: "2026-12", thisMonth: "2026-12", returnUrl: "/api/forecasts?month=2026-12" };
const groceries = { id: 11, category: "Groceries", title: "Groceries", amount: -620, frequency: "monthly", target_month: "2026-09", forecast_type: "category", account_type: "credit" };
const taxes = { id: 14, category: "Taxes", notes: "COUNTY TAX", amount: -2400, frequency: "yearly", target_month: "2027-02", account_type: "cash" };
const line = (item, status, monthly = item.amount) => ({ item, status, monthly, bucket: "Needs" });

describe("PlanRow (#2462)", () => {
  describe("howOftenWords", () => {
    it("names the frequency in one muted cell, a yearly bill with its month", () => {
      expect(howOftenWords(groceries, "2026-12")).to.equal("Monthly");
      expect(howOftenWords(taxes, "2026-12")).to.equal("Yearly · Feb");
      expect(howOftenWords({ ...groceries, interval_months: 2 }, "2026-12")).to.equal("Every 2 months");
    });

    it("adds a start or end only when it isn't the default", () => {
      expect(howOftenWords({ ...groceries, target_month: "2027-03" }, "2026-12")).to.equal("Monthly · from Mar 2027");
      expect(howOftenWords({ ...groceries, end_month: "2027-06" }, "2026-12")).to.equal("Monthly · until Jun 2027");
    });
  });

  describe("planLineTag", () => {
    it("says how far a line ran off plan, and how long", () => {
      const status = { kind: "off-plan", drift: { direction: "over", gap: 87.33, average: 707.33, monthsRunning: 3 }, newAmount: -707.33 };
      expect(planLineTag(line(groceries, status), "2026-12")).to.deep.equal({ text: "Ran $87 over 3 months running · avg $707", tone: "attention" });
    });

    it("names a waiting match, a matched day, and a bill's next month with what it costs a month", () => {
      expect(planLineTag(line(groceries, { kind: "suggested", transactionId: 7, description: "City Power & Water", amount: -168.31 }), "2026-12").text).to.equal(
        "Match suggested: City Power & Water −$168.31",
      );
      expect(planLineTag(line(groceries, { kind: "matched", date: "2026-12-03" }), "2026-12").text).to.equal("Matched Dec 3");
      expect(planLineTag(line(taxes, { kind: "not-due", next: "2027-02" }, -200), "2026-12").text).to.equal("Next in Feb 2027 · about $200 a month");
      expect(planLineTag(line(groceries, { kind: "budget", spent: 236, soFar: true }), "2026-12").text).to.equal("$236 of $620 so far");
      const far = { ...taxes, frequency: "once", target_month: "2030-06" };
      expect(planLineTag(line(far, { kind: "not-due", next: null }, 0), "2026-12").text).to.equal("Starts Jun 2030");
      expect(planLineTag(line({ ...taxes, target_month: "2025-02", end_month: "2026-03" }, { kind: "not-due", next: null }, 0), "2026-12").text).to.equal("Ended");
    });
  });

  describe("renderPlanLineRow", () => {
    const off = line(groceries, { kind: "off-plan", drift: { direction: "over", gap: 87, average: 707, monthsRunning: 3 }, newAmount: -707 });

    it("is the shared compact row: title with its tag, how often, account, category with a pencil, amount", () => {
      const html = renderPlanLineRow(off, options);
      expect(html).to.include('data-surface="plan"');
      expect(html).to.include('data-forecast-id="11"');
      expect(html).to.include(">Groceries</span>");
      expect(html).to.include('data-testid="plan-row-tag"');
      expect(html).to.include('data-fact="frequency"');
      expect(html).to.include("Monthly");
      expect(html).to.include('data-fact="account"');
      expect(html).to.include("Credit");
      expect(html).to.match(/data-fact="category"[^]*data-action="plan-edit-category"/);
      expect(html).to.include("-$620.00");
    });

    it("names a parent's own budget by the line's label beside subcategory budgets (#2556)", () => {
      const food = { ...groceries, id: 12, category: "Food", title: undefined };
      const html = renderPlanLineRow({ ...line(food, { kind: "budget", spent: 0, soFar: false }), label: "Food, other" }, options);
      expect(html).to.include(">Food, other</span>");
      expect(html).to.include('aria-label="Other actions for Food, other"');
    });

    it("carries one filled button where there's work, and Edit and Delete under ⋯", () => {
      const html = renderPlanLineRow(off, options);
      expect(html.match(/btn-primary/g)).to.have.length(1);
      expect(html).to.match(/data-action="plan-update"[^>]*data-forecast-id="11" data-label="Groceries" aria-haspopup="dialog"/);
      expect(html).to.include('aria-label="Other actions for Groceries"');
      expect(html).to.include('data-action="plan-edit"');
      expect(html).to.match(/data-action="plan-delete"[^>]*data-forecast-id="11"/);
      expect(html).to.not.include("onclick");
    });

    it("offers Find match in the period's month under ⋯, on a line that can match (#2508)", () => {
      const html = renderPlanLineRow(line(groceries, { kind: "not-seen" }), options);
      expect(html).to.match(/data-action="open-match-modal" data-match-type="forecast" data-item-id="11" data-month="2026-12"[^>]*data-testid="plan-find-match"/);
      expect(html).to.include("Find match in Dec 2026");
    });

    it("carries the month a delayed-in line came from", () => {
      const html = renderPlanLineRow(line(groceries, { kind: "not-seen", delayedFrom: "2026-11" }), options);
      expect(html).to.include('data-occurrence-month="2026-11"');
    });

    it("leaves Find match off lines with nothing to match in the month, and off what-if lines", () => {
      const states = [{ kind: "not-due", next: "2027-02" }, { kind: "skipped" }, { kind: "delayed", to: "2027-01" }, { kind: "unavailable" }, { kind: "what-if", scenarioId: 3, scenarioName: "Move" }];
      for (const status of states) expect(renderPlanLineRow(line(groceries, status), options), status.kind).to.not.include("Find match");
    });

    it("offers Skip, Change from and End after for the period's month under ⋯, before Find match (#2463)", () => {
      const html = renderPlanLineRow(line(groceries, { kind: "not-seen" }), options);
      expect(html).to.match(/data-action="plan-skip"[^>]*data-forecast-id="11"[^>]*data-month="2026-12"[^>]*>[^<]*<svg[^]*?Skip Dec 2026</);
      expect(html).to.match(/data-action="plan-change-from"[^>]*aria-haspopup="dialog"[^>]*>[^]*?Change from Dec 2026…</);
      expect(html).to.match(/data-action="plan-end-after"[^>]*data-forecast-id="11"[^>]*data-month="2026-12"[^>]*data-end-month=""/);
      expect(html).to.include("End after Dec 2026");
      const order = ["Skip Dec", "Change from Dec", "End after Dec", "Find match in Dec", "Edit", "Delete"].map((words) => html.indexOf(words));
      expect(order).to.deep.equal([...order].sort((a, b) => a - b));
    });

    it("skips only a month the line is planned in on its own", () => {
      for (const status of [{ kind: "matched", date: "2026-12-03" }, { kind: "skipped" }, { kind: "not-due", next: "2027-02" }, { kind: "not-seen", delayedFrom: "2026-11" }]) {
        expect(renderPlanLineRow(line(groceries, status), options), status.kind).to.not.include("plan-skip");
      }
      expect(renderPlanLineRow(line(groceries, { kind: "budget", spent: 10, soFar: true }), options)).to.include("plan-skip");
    });

    it("leaves Change from and End after off a one-time line and one that ended before the month", () => {
      const once = { ...taxes, frequency: "once", target_month: "2026-12" };
      const ended = { ...groceries, end_month: "2026-10" };
      for (const item of [once, ended]) {
        const html = renderPlanLineRow(line(item, { kind: "not-due", next: null }), options);
        expect(html).to.not.include("plan-change-from");
        expect(html).to.not.include("plan-end-after");
      }
    });

    it("tells Change from when the line hasn't started by the month, so the dialog doesn't promise earlier months", () => {
      expect(renderPlanLineRow(line({ ...groceries, target_month: "2027-03" }, { kind: "not-due", next: "2027-03" }), options)).to.match(/data-action="plan-change-from"[^>]*data-starts="2027-03"/);
      expect(renderPlanLineRow(line(groceries, { kind: "not-seen" }), options)).to.match(/data-action="plan-change-from"[^>]*data-starts=""/);
    });

    it("leaves End after off a line that already ends in the month, or hasn't started", () => {
      expect(renderPlanLineRow(line({ ...groceries, end_month: "2026-12" }, { kind: "not-seen" }), options)).to.not.include("plan-end-after");
      expect(renderPlanLineRow(line({ ...groceries, target_month: "2027-03" }, { kind: "not-due", next: "2027-03" }), options)).to.not.include("plan-end-after");
    });

    it("has no filled button on a line that needs nothing", () => {
      const html = renderPlanLineRow(line(groceries, { kind: "matched", date: "2026-12-03" }), options);
      expect(html).to.not.include("btn-primary");
    });

    it("accepts a waiting match through the shared Accept", () => {
      const html = renderPlanLineRow(line(groceries, { kind: "suggested", transactionId: 70, description: "X", amount: -1 }), options);
      expect(html).to.match(/data-action="confirm-inline-match"[^>]*data-forecast-id="11"[^>]*data-transaction-id="70"/);
      expect(html).to.include(">Accept</button>");
    });

    it("sends a what-if line to its what-if instead of editing it here", () => {
      const html = renderPlanLineRow(line({ ...groceries, scenario_id: 5 }, { kind: "what-if", scenarioId: 5, scenarioName: "New car" }), options);
      expect(html).to.include("What-if: New car");
      expect(html).to.include('href="/api/scenarios?compare=5"');
      expect(html).to.not.include('data-action="plan-delete"');
    });
  });

  describe("renderHistoryRow", () => {
    const proposal = { key: "1|out|hair studio", label: "Hair Studio", category: "Personal Care", accountId: 1, accountName: "Visa", accountType: "credit", frequency: "monthly", amount: -40.46, startMonth: "2026-08", evidence: [
      { id: 1, date: "2026-09-04", amount: -40.46 },
      { id: 2, date: "2026-10-04", amount: -40.46 },
      { id: 3, date: "2026-11-04", amount: -40.46 },
      { id: 4, date: "2026-12-04", amount: -40.46 },
    ], matched: false };

    it("offers Add, with Dismiss under ⋯, both in place", () => {
      const html = renderHistoryRow(proposal, options);
      expect(html).to.include("Not in the plan · seen 4 times");
      expect(html).to.match(/hx-post="\/api\/forecasts\/recurring\/accept"[^>]*>Add<\/button>/);
      expect(html).to.include('hx-post="/api/forecasts/recurring/dismiss"');
      expect(html).to.include("hx-target=\"#plan-results\"");
      expect(html).to.include('hx-select-oob="#plan-answer"');
      expect(html).to.include("-$40.46");
    });

    it("opens the dates and amounts behind it from its tag", () => {
      const html = renderHistoryRow(proposal, options);
      expect(html).to.match(/<details class="plan-row-evidence" data-testid="history-evidence"><summary class="txn-row-tag is-neutral"[^>]*>Not in the plan · seen 4 times<\/summary>/);
      expect((html.match(/<li>/g) || []).length).to.equal(4);
      expect(html).to.include("Dec 4, 2026 · -$40.46");
    });
  });

  describe("amount a month and a year", () => {
    it("shows what a line costs a month under its amount where the two differ", () => {
      const html = renderPlanLineRow(line(taxes, { kind: "matched", date: "2026-12-03" }, -200), options);
      expect(html).to.include('data-testid="plan-row-monthly"');
      expect(html).to.include("$200 a month");
      expect(renderPlanLineRow(line(groceries, { kind: "not-seen" }), options)).not.to.include("plan-row-monthly");
    });

    it("doesn't say it twice where the tag already does", () => {
      const html = renderPlanLineRow(line(taxes, { kind: "not-due", next: "2027-02" }, -200), options);
      expect(html).to.include("about $200 a month");
      expect(html).not.to.include("plan-row-monthly");
    });
  });

  describe("months strip", () => {
    it("draws the next 12 months only on a line that skips months, read out in words", () => {
      const quarterly = { ...groceries, frequency: "quarterly", target_month: "2026-11" };
      const html = renderPlanLineRow({ ...line(quarterly, { kind: "not-due", next: "2027-02" }), lands: ["2027-02", "2027-05", "2027-08", "2027-11"] }, options);
      expect(html).to.include('data-testid="plan-row-strip"');
      expect(html).to.include('aria-label="Lands in Feb, May, Aug, Nov"');
      expect((html.match(/class="is-lands"/g) || []).length).to.equal(4);
      expect(renderPlanLineRow(line(groceries, { kind: "not-seen" }), options)).not.to.include("plan-row-strip");
    });
  });

  describe("renderWhatIfLineRow (#2466)", () => {
    const daycare = { id: 21, category: "Childcare", title: "Daycare", amount: -1100, frequency: "monthly", target_month: "2027-10", end_month: "2032-08", account_type: "credit", forecast_type: "transaction", scenario_id: 3 };
    const whatIfOptions = { month: "2026-12", thisMonth: "2026-12" };

    it("says the months the line runs, and its average month", () => {
      const html = renderWhatIfLineRow({ item: daycare, monthly: -1100, from: "2027-10", until: "2032-08" }, whatIfOptions);
      expect(html).to.include("Oct 2027 → Aug 2032");
      const open = renderWhatIfLineRow({ item: { ...daycare, end_month: null }, monthly: -1100, from: "2027-10", until: null }, whatIfOptions);
      expect(open).to.include("Oct 2027 → ongoing");
      const once = renderWhatIfLineRow({ item: { ...daycare, frequency: "once" }, monthly: 0, from: "2027-07", until: "2027-07" }, whatIfOptions);
      expect(once).to.include(">Jul 2027<");
    });

    it("edits in place: category pencil and Edit and Delete under ⋯, with every field the form keeps", () => {
      const html = renderWhatIfLineRow({ item: daycare, monthly: -1100, from: "2027-10", until: "2032-08" }, whatIfOptions);
      expect(html).to.include('data-action="plan-edit-category"');
      expect(html).to.include('data-action="plan-edit"');
      expect(html).to.include('data-action="plan-delete"');
      expect(html).to.include("&quot;account_type&quot;:&quot;credit&quot;");
      expect(html).to.include("&quot;end_month&quot;:&quot;2032-08&quot;");
      expect(html).to.include("&quot;scenario_id&quot;:3");
      expect(html).to.not.include("Open in What-if");
    });
  });
});
