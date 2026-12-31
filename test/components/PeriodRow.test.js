// One period row for Days, Month, Year and Home: steppers around the period chip, relative words, then the page's tabs (K3, #2374).

const { expect } = require("chai");
const { renderPeriodRow, getPeriodRowStyles } = require("../../dist/views/components/PeriodRow");

const TABS = '<nav class="lens-tabs" aria-label="Month lens"><a data-testid="lens-charges">Charges</a></nav>';

function row(overrides = {}) {
  return renderPeriodRow({
    idPrefix: "period",
    label: "December 2026",
    relative: { text: "This month · day 13 of 31", relation: "current" },
    steps: {
      previous: { url: "/api/forecast?month=2026-11", name: "November 2026, previous month" },
      next: { url: "/api/forecast?month=2027-01", name: "January 2027, next month" },
    },
    tabs: TABS,
    ...overrides,
  });
}

const at = (html, needle) => {
  const i = html.indexOf(needle);
  expect(i, needle).to.be.greaterThan(-1);
  return i;
};

describe("PeriodRow (K3, #2374)", () => {
  it("reads ‹ chip › relative words, then the tabs, in one row", () => {
    const html = row();
    const order = ['data-testid="period-prev"', 'data-testid="period-label"', 'data-testid="period-next"', 'data-testid="period-relative"', 'class="lens-tabs"'].map((n) => at(html, n));
    expect(order).to.deep.equal([...order].sort((a, b) => a - b));
    expect(html.match(/class="period-row[\s"]/g)).to.have.length(1);
    expect(html).to.match(/data-testid="period-label">December 2026</);
    expect(html).to.match(/class="period-relative is-current" data-testid="period-relative">This month · day 13 of 31</);
  });

  it("makes steppers links that name where they go", () => {
    const html = row();
    expect(html).to.match(/<a href="\/api\/forecast\?month=2026-11" hx-get="\/api\/forecast\?month=2026-11" hx-target="#main" hx-push-url="true" class="period-step" data-testid="period-prev" aria-label="November 2026, previous month" title="November 2026, previous month">‹<\/a>/);
    expect(html).to.match(/data-testid="period-next" aria-label="January 2027, next month"[^>]*>›<\/a>/);
  });

  it("can step with a full load instead of htmx", () => {
    const html = row({ htmx: false });
    expect(html).to.match(/<a href="\/api\/forecast\?month=2026-11" class="period-step"/);
    expect(html).not.to.include("hx-get");
  });

  it("disables a stepper toward nothing and says why", () => {
    const html = row({ steps: { previous: { url: null, name: "No earlier month", reason: "Oldest data" }, next: { url: "/x", name: "Next" } } });
    expect(html).to.match(/<a class="period-step" role="link" aria-disabled="true" data-testid="period-prev" aria-label="No earlier month" title="Oldest data">‹<\/a>/);
    expect(html).to.match(/class="period-disabled-reason" data-testid="period-disabled-reason">Oldest data</);
  });

  it("says both reasons when both steppers are disabled for different ones", () => {
    const html = row({ steps: { previous: { url: null, name: "No earlier", reason: "Projection starts this month" }, next: { url: null, name: "No later", reason: "Latest month with a plan" } } });
    expect(html).to.match(/data-testid="period-disabled-reason">Projection starts this month · Latest month with a plan</);
  });

  it("wraps the tabs where the column is narrow but not a phone", () => {
    expect(getPeriodRowStyles()).to.match(/\.period-row-tabs \.lens-tabs \{[^}]*flex-wrap: wrap;/);
  });

  it("stacks the disabled reason under the relative words, so Days fits one row at 1280", () => {
    const html = row({ steps: { previous: { url: "/x", name: "Previous" }, next: { url: null, name: "No later month", reason: "Latest data" } } });
    expect(html).to.match(/<span class="period-context"><span class="period-relative[^>]*>[^<]*<\/span>\s*<span class="period-disabled-reason"[^>]*>Latest data<\/span><\/span>/);
    expect(getPeriodRowStyles()).to.match(/\.period-context\s*\{[^}]*flex-direction:\s*column/);
  });

  it("shows no steppers and no tabs when given none (Home)", () => {
    const html = row({ steps: undefined, tabs: undefined });
    expect(html).not.to.include("period-step");
    expect(html).not.to.include("period-row-tabs");
    expect(html).to.include('data-testid="period-label"');
  });

  it("makes the chip a picker button when given one, a plain label otherwise", () => {
    const picker = row({ picker: 'aria-controls="days-month-picker" hx-get="/days/month-picker?month=2026-12"' });
    expect(picker).to.match(/<button type="button" class="period-chip" data-action="open-month-picker" data-testid="period-picker-open" aria-haspopup="dialog" aria-controls="days-month-picker" hx-get="\/days\/month-picker\?month=2026-12"[^>]*>/);
    expect(picker).to.match(/<span class="sr-only">, choose a month<\/span>/);
    expect(row()).to.match(/<span class="period-chip is-static">/);
    expect(row()).not.to.include("open-month-picker");
  });

  it("shows tabs alone when there is no single period (Month › Overview)", () => {
    const html = renderPeriodRow({ idPrefix: "period", tabs: TABS });
    expect(html).not.to.include("period-chip");
    expect(html).to.include('class="lens-tabs"');
  });

  it("names its test ids from the prefix, and carries a note, extras and row attributes", () => {
    const html = row({
      idPrefix: "days-month",
      note: '<a data-testid="days-month-current">Back to this month</a>',
      extras: '<a data-testid="days-month-review">Month in Review</a>',
      attributes: 'data-controller="month-header"',
    });
    for (const id of ["days-month-prev", "days-month-next", "days-month-label", "days-month-relative", "days-month-current", "days-month-review"]) at(html, `data-testid="${id}"`);
    expect(html).to.match(/^<div class="period-row" data-controller="month-header">/);
    expect(html, "the note stacks under the relative words").to.match(/<span class="period-context"><span class="period-relative[^>]*>[^<]*<\/span><a data-testid="days-month-current">[^<]*<\/a><\/span>/);
    expect(html, "extras sit after the context, in the row").to.match(/<\/span>\s*<a data-testid="days-month-review">/);
  });

  it("escapes what it is given as text", () => {
    const html = row({ label: "<b>", relative: { text: "<i>", relation: "past" } });
    expect(html).to.include("&lt;b&gt;").and.include("&lt;i&gt;");
  });

  it("drops the tabs to their own line under about 1000px and scrolls them sideways on phones", () => {
    const css = getPeriodRowStyles();
    expect(css).to.match(/@media \(max-width: 999\.98px\) \{[^@]*\.period-row-tabs \{[^}]*flex-basis: 100%;/);
    expect(css).to.match(/@media \(max-width: 767\.98px\) \{[^@]*\.period-row-tabs \.lens-tabs \{[^}]*overflow-x: auto;/);
  });
});
