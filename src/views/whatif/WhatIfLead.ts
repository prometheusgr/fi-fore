/** What-if's first screen (#2466): the answer line, net worth by year, and the 50/30/20 split of the plan and each what-if beside it */

import type { BucketSplitShare } from "../../models/WhatIfEffects";
import type { SplitChange, WhatIfAnswer, WhatIfPageData } from "../../models/WhatIfPage";
import { NET_WORTH_HORIZON_YEARS } from "../../models/WhatIfEffects";
import { bucketKey } from "../../models/Bucket";
import { escapeHtml } from "../BaseView";
import { renderNetWorthChart } from "../components/NetWorthChart";
import { renderRatioBar } from "../components/RatioBar";
import { formatMonthDisplay } from "../../utils/dateUtils";
import { PLAN_KEY, columnsOf, joinAnd, phoneClass, signedDollars, type WhatIfColumn } from "./WhatIfColumns";

function subjectWords(answer: WhatIfAnswer): { subject: string; verb: string } {
  const s = answer.subject;
  if (s.kind === "together") return { subject: `Together, ${joinAnd(s.names)}`, verb: "leave" };
  return { subject: s.kind === "one" ? s.name : "The plan", verb: "leaves" };
}

function versusPlanWords(versusPlan: number | null): string {
  if (versusPlan === null || Math.round(versusPlan) === 0) return "";
  return `, ${signedDollars(Math.abs(versusPlan))} ${versusPlan < 0 ? "less" : "more"} than the plan`;
}

/** One sentence that reads whatever the figures say: short or not, below $0 or not */
export function answerWords(answer: WhatIfAnswer): string {
  const { subject, verb } = subjectWords(answer);
  const left = answer.leftMonthly < 0 ? `${signedDollars(-answer.leftMonthly)} short every month` : `${signedDollars(answer.leftMonthly)} a month`;
  const from = answer.from ? ` from ${formatMonthDisplay(answer.from, "long")}` : "";
  const years =
    answer.belowZeroYear !== null
      ? `net worth falls below $0 in ${answer.belowZeroYear}`
      : `net worth stays above $0, ${signedDollars(answer.lastNetWorth)} by ${answer.lastYear}${versusPlanWords(answer.versusPlan)}`;
  return `${subject} ${verb} you ${left}${from}; ${years}.`;
}

function sideWords(change: SplitChange, after: number, line: string): string {
  const gap = Math.abs(after - change.line);
  const outside = change.isFloor ? after < change.line : after > change.line;
  if (!outside) return `${change.isFloor ? "at or above" : !change.crosses ? "within" : after === change.line ? "at" : "under"} ${line}`;
  return `${gap} points ${change.isFloor ? "under" : "over"} ${line}`;
}

/** "Needs 54% → 62%, 12 points over 50%"; a crossing names the standard and its month: "Needs 54% → 47%, under the 50% standard from March 2027" */
export function splitChangeWords(change: SplitChange): { lead: string; rest: string } {
  const before = Math.round(change.before);
  const after = Math.round(change.after);
  const lead = `${change.bucket} ${before}% → ${after}%`;
  if (!change.crosses) return { lead, rest: sideWords(change, after, `${change.line}%`) };
  const from = change.from ? ` from ${formatMonthDisplay(change.from, "long")}` : "";
  return { lead, rest: `${sideWords(change, after, `the ${change.line}% standard`)}${from}` };
}

function chart(data: WhatIfPageData, columns: WhatIfColumn[]): string {
  const fromYear = Number(data.thisMonth.slice(0, 4));
  const toYear = fromYear + NET_WORTH_HORIZON_YEARS[NET_WORTH_HORIZON_YEARS.length - 1];
  return renderNetWorthChart({
    title: `Net worth, ${fromYear} to ${toYear}`,
    fromYear,
    toYear,
    series: columns.map((c) => ({ key: c.key, label: c.label, style: c.style, values: c.figures.yearlyNetWorth, className: c.phoneHidden ? "is-phone-hidden" : undefined })),
  });
}

function shownSplit(column: WhatIfColumn): BucketSplitShare[] {
  return column.key === PLAN_KEY ? column.figures.split.before : column.figures.split.after;
}

function splitBlock(column: WhatIfColumn, change: SplitChange | null): string {
  const shares = shownSplit(column);
  const bar = shares.some((s) => s.share !== null)
    ? renderRatioBar(shares.map((s) => ({ categoryName: s.bucket, targetPercentage: s.line, actualPercentage: s.share ?? 0 })))
    : `<p class="whatif-split-none">No money in to split.</p>`;
  const words = change ? splitChangeWords(change) : null;
  const changed = change ? ` data-changed="${escapeHtml(bucketKey(change.bucket))}"` : "";
  const note = words ? `<p class="whatif-split-change" data-testid="whatif-split-change"><strong>${escapeHtml(words.lead)}</strong>, ${escapeHtml(words.rest)}</p>` : "";
  return `<div class="whatif-split${phoneClass(column)}" data-col="${escapeHtml(column.key)}" data-testid="whatif-split"${changed}>
      <h3 class="whatif-split-name">${escapeHtml(column.label)}</h3>
      ${bar}${note}
    </div>`;
}

function splits(data: WhatIfPageData, columns: WhatIfColumn[]): string {
  const blocks = columns.map((c) => splitBlock(c, c.key === PLAN_KEY ? null : (data.splitChanges[c.key] ?? null))).join("");
  return `<section class="whatif-splits" aria-labelledby="whatif-splits-title" data-testid="whatif-splits">
      <h2 class="whatif-section-title" id="whatif-splits-title">Needs, Wants and Savings, an average month</h2>
      ${blocks}
    </section>`;
}

export function renderWhatIfLead(data: WhatIfPageData): string {
  const columns = columnsOf(data);
  return `<section class="whatif-card whatif-lead" aria-labelledby="whatif-answer">
      <p class="whatif-answer" id="whatif-answer" data-testid="whatif-answer">${escapeHtml(answerWords(data.answer))}</p>
      <div class="whatif-lead-grid">
        <div class="whatif-chart" data-testid="whatif-chart">${chart(data, columns)}</div>
        ${splits(data, columns)}
      </div>
    </section>`;
}
