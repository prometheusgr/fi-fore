/** What-if's comparison (#2466): the years ahead first, then the month, one column for the plan and each what-if */

import type { WhatIfPageData } from "../../models/WhatIfPage";
import { escapeHtml } from "../BaseView";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { PLAN_KEY, columnsOf, phoneClass, signedDollars, type WhatIfColumn } from "./WhatIfColumns";
import { renderPlanAdd } from "./WhatIfPlan";

const NONE = "—";

interface Row {
  label: string;
  cell: (column: WhatIfColumn, plan: WhatIfColumn) => string;
}

function figure(value: string, extra = "", className = ""): string {
  return `<span class="whatif-figure${className}">${value}</span>${extra ? `<span class="whatif-delta">${extra}</span>` : ""}`;
}

function netWorthRow(index: number, label: string): Row {
  return {
    label,
    cell: (column, plan) => {
      const value = column.figures.netWorth[index]?.netWorth;
      if (value === undefined) return NONE;
      const base = plan.figures.netWorth[index]?.netWorth;
      const delta = column.key === PLAN_KEY || base === undefined || Math.round(value - base) === 0 ? "" : signedDollars(value - base);
      return figure(signedDollars(value), delta);
    },
  };
}

function yearRows(data: WhatIfPageData): Row[] {
  const [next, five, ten] = data.effects.plan.netWorth.map((point) => point.year);
  return [
    netWorthRow(0, `Net worth, end of ${next}`),
    netWorthRow(1, `Net worth in 5 years, ${five}`),
    netWorthRow(2, `Net worth in 10 years, ${ten}`),
    { label: "Falls below $0", cell: (column) => figure(column.figures.belowZeroYear === null ? `Not by ${ten}` : String(column.figures.belowZeroYear)) },
  ];
}

function leftCell(column: WhatIfColumn, thisMonth: string): string {
  const { leftMonthly, from } = column.figures;
  const when = from && from > thisMonth ? `from ${formatMonthDisplay(from)}` : "";
  if (leftMonthly < 0) return figure(signedDollars(leftMonthly), [when, "short every month"].filter(Boolean).join(", "), " is-short");
  return figure(signedDollars(leftMonthly), when);
}

function monthRows(data: WhatIfPageData, lastYear: number): Row[] {
  return [
    { label: "A month, once it starts", cell: (c) => (c.key === PLAN_KEY ? NONE : figure(signedDollars(-c.figures.takesMonthly))) },
    { label: "Left a month", cell: (c) => leftCell(c, data.thisMonth) },
    { label: "Up front", cell: (c) => (c.figures.upFront > 0 ? figure(signedDollars(-c.figures.upFront)) : NONE) },
    {
      label: "Paid back by",
      cell: (c) => {
        if (c.figures.paidBackBy) return figure(formatMonthDisplay(c.figures.paidBackBy));
        return c.figures.upFront > 0 ? figure(`Not by ${lastYear}`) : NONE;
      },
    },
  ];
}

function head(columns: WhatIfColumn[]): string {
  const cells = columns
    .map((c) => `<th scope="col" class="whatif-col${c.key === PLAN_KEY ? " is-plan" : ""}${phoneClass(c)}" data-col="${escapeHtml(c.key)}">${escapeHtml(c.label)}<span class="whatif-col-sub">${escapeHtml(c.sub)}</span></th>`)
    .join("");
  return `<thead><tr><th scope="col"><span class="sr-only">Figure</span></th>${cells}</tr></thead>`;
}

function body(title: string, rows: Row[], columns: WhatIfColumn[]): string {
  const plan = columns[0];
  const group = `<tr class="whatif-group-row"><th scope="colgroup" colspan="${columns.length + 1}">${title}</th></tr>`;
  const lines = rows
    .map((row) => {
      const cells = columns.map((c) => `<td class="${c.key === PLAN_KEY ? "is-plan" : ""}${phoneClass(c)}" data-col="${escapeHtml(c.key)}">${row.cell(c, plan)}</td>`).join("");
      return `<tr><th scope="row">${escapeHtml(row.label)}</th>${cells}</tr>`;
    })
    .join("");
  return `<tbody>${group}${lines}</tbody>`;
}

// Under each column being tried, Add to plan… (Add both… under Together); nothing under the plan or one already in it.
function planRow(columns: WhatIfColumn[], data: WhatIfPageData): string {
  if (Object.keys(data.planAdds).length === 0) return "";
  const cells = columns
    .map((c) => {
      const add = data.planAdds[c.key];
      return `<td class="${c.key === PLAN_KEY ? "is-plan" : ""}${phoneClass(c)}" data-col="${escapeHtml(c.key)}">${add ? renderPlanAdd(c.key, add, data) : ""}</td>`;
    })
    .join("");
  return `<tbody class="whatif-plan-row"><tr><th scope="row"><span class="sr-only">Add to plan</span></th>${cells}</tr></tbody>`;
}

export function renderWhatIfComparison(data: WhatIfPageData): string {
  const columns = columnsOf(data);
  const lastYear = data.effects.plan.netWorth[data.effects.plan.netWorth.length - 1]?.year ?? Number(data.thisMonth.slice(0, 4));
  return `<section class="whatif-card" aria-labelledby="whatif-compare-title">
      <h2 class="whatif-section-title" id="whatif-compare-title">Side by side</h2>
      <div class="whatif-compare-wrap">
        <table class="whatif-compare" data-testid="whatif-compare">
          ${head(columns)}
          ${body("Years ahead", yearRows(data), columns)}
          ${body("The month", monthRows(data, lastYear), columns)}
          ${planRow(columns, data)}
        </table>
      </div>
    </section>`;
}
