// Update plan (#2464): the months section on top of the shared plan item form.

const { expect } = require("chai");
const { renderUpdatePlanSection } = require("../../dist/views/components/UpdatePlanSection");

const groceries = { id: 11, category: "Groceries", title: "Groceries", amount: -620, frequency: "monthly", target_month: "2026-09", forecast_type: "category", account_type: "credit" };

const data = (over = {}) => ({
  item: groceries,
  label: "Groceries",
  bars: [
    { month: "2026-09", actual: 708.11, soFar: false },
    { month: "2026-10", actual: 690.89, soFar: false },
    { month: "2026-11", actual: 723, soFar: false },
    { month: "2026-12", actual: 236.4, soFar: true },
  ],
  plan: 620,
  drift: { direction: "over", gap: 87.33, average: 707.33, monthsRunning: 3 },
  choices: [
    { key: "average", amount: -707, months: ["2026-09", "2026-11"] },
    { key: "highest", amount: -723, months: ["2026-11"] },
  ],
  otherAmount: -707,
  from: "2027-01",
  thisMonth: "2026-12",
  ...over,
});

describe("UpdatePlanSection (#2464)", () => {
  it("says the drift and draws each month against the plan as one labelled image", () => {
    const html = renderUpdatePlanSection(data());
    expect(html).to.include("Ran $87 over 3 months running · avg $707");
    expect(html).to.match(/role="img" aria-label="Groceries by month: Sep \$708, Oct \$691, Nov \$723, Dec \$236 so far; plan \$620"/);
    expect(html.match(/data-testid="update-plan-bar"/g)).to.have.length(4);
    expect(html).to.include("Dec so far");
    expect(html).to.include("plan $620");
  });

  it("offers the average, the highest month and another amount, the first checked, each signed as the line", () => {
    const html = renderUpdatePlanSection(data());
    expect(html).to.match(/<input type="radio" name="update_choice" value="average" data-amount="-707" checked/);
    expect(html).to.include("−$707 a month");
    expect(html).to.include("the Sep–Nov average");
    expect(html).to.match(/value="highest" data-amount="-723"/);
    expect(html).to.include("the highest month, Nov");
    expect(html).to.match(/value="other"/);
    expect(html).to.match(/id="update-plan-other"[^>]*value="707"/);
    expect(html).to.include("a month, money out");
  });

  it("starts next month and says what the months before keep", () => {
    const html = renderUpdatePlanSection(data());
    expect(html).to.match(/<input class="form-input" type="month" id="update-plan-from" name="update_from" value="2027-01" required/);
    expect(html).to.match(/data-testid="update-plan-keeps"[^>]*>Months before Jan 2027 keep −\$620\.00\.</);
  });

  it("says the whole line changes when it starts on or after the month", () => {
    const html = renderUpdatePlanSection(data({ item: { ...groceries, target_month: "2027-03" } }));
    expect(html).to.include("It starts in Mar 2027, so the whole line takes the new amount.");
  });

  it("draws no chart without months, and checks Another amount with no choice to offer", () => {
    const html = renderUpdatePlanSection(data({ bars: [], plan: null, drift: null, choices: [], otherAmount: -620 }));
    expect(html).not.to.include('data-testid="update-plan-chart"');
    expect(html).not.to.include("Ran ");
    expect(html).to.match(/value="other"[^>]*checked/);
  });

  it("names Needs review's charge as this charge, in cents", () => {
    const html = renderUpdatePlanSection(data({ bars: [], plan: null, drift: null, choices: [{ key: "charge", amount: -96.12, months: [] }], otherAmount: -96.12 }));
    expect(html).to.include("−$96.12 a month");
    expect(html).to.include("this charge");
  });

  it("reads an income line's amount as money in", () => {
    const pay = { ...groceries, category: "Paycheck", title: "Paycheck", amount: 2850 };
    const html = renderUpdatePlanSection(data({ item: pay, label: "Paycheck", bars: [], plan: null, drift: null, choices: [], otherAmount: 2850 }));
    expect(html).to.include("a month, money in");
    expect(html).to.match(/data-line-sign="1"/);
  });

  it("asks no starting month of a one-time line, which changes as a whole", () => {
    const once = { ...groceries, frequency: "once", target_month: "2026-11" };
    const html = renderUpdatePlanSection(data({ item: once, bars: [], plan: null, drift: null, choices: [{ key: "charge", amount: -96.12, months: [] }], otherAmount: -96.12 }));
    expect(html).not.to.include('id="update-plan-from"');
    expect(html).to.include('data-once="true"');
  });

  it("escapes the line's name", () => {
    const html = renderUpdatePlanSection(data({ label: "<b>Groceries</b>" }));
    expect(html).not.to.include("<b>Groceries</b>");
  });
});
