import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { irregularCharges } from "../services/comingUp";
import { MIX_BREAKDOWN_KEYS, type MixBreakdownKey, renderMonthMixView, renderRoomToSpendCard } from "../views/MonthMixView";
import type { MixOptions, MonthMix } from "../services/BudgetRuleService";
import { sendHtmlFragment } from "../utils/htmxResponse";
import { householdMonth, householdToday } from "../core/householdToday";
import { isValidMonth } from "../utils/validation";
import { dismissNeedsFirstFor, needsFirstFor } from "./needsFirst";
import { benchmarkFor, mixUrlFor, saveIncomeBandFor } from "./incomeBand";
import { parseBandChoice } from "../services/incomeBand";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import { formatMoney } from "../views/BaseView";
import { renderMonthTrendsBody, renderMonthTrendsPage, type PlanUndo } from "../views/MonthTrendsView";
import { monthTrendsMarkdown } from "../views/month/MonthTrendsMarkdown";
import { renderNeedsChangeKept, renderNeedsChangePreview } from "../views/month/NeedsChange";
import type { NeedsChangeAmounts } from "../models/NeedsChange";
import type { MonthTrends } from "../models/MonthTrends";
import { renderMonthReviewPage } from "../views/MonthReviewView";
import { renderMonthNote } from "../views/month/MonthNote";
import { addMonths } from "../utils/dateUtils";

const router = Router();

function breakdownKey(value: unknown): MixBreakdownKey | null {
  return MIX_BREAKDOWN_KEYS.find((key) => key === value) ?? null;
}

// A bucket key is a lowercased rule category name; the service ignores one the breakdown does not have.
function drillInBucket(value: unknown, key: MixBreakdownKey | null): string | undefined {
  if (key === null || key === "forecast" || typeof value !== "string") return undefined;
  return /^[a-z][a-z0-9 _-]{0,49}$/.test(value) ? value : undefined;
}

// One month's 50/30/20: the month in progress blends actuals with the plan still to come.
async function monthMixOf(req: Request, month: string, options: MixOptions = {}): Promise<MonthMix> {
  const thisMonth = await householdMonth(req);
  const [reconciliation, plan] = await Promise.all([
    month === thisMonth ? servicesFor(req).get("reconciliationService").getMonthlyReconciliation(month) : undefined,
    servicesFor(req).get("forecastService").getEffectiveMonthlyForecast(month),
  ]);
  return servicesFor(req).get("budgetRuleService").getMonthMix(month, reconciliation, irregularCharges(plan), options);
}

async function requestedMonth(req: Request): Promise<string> {
  return isValidMonth(req.query.month) ? req.query.month : await householdMonth(req);
}

// Month page, Mix lens: 50/30/20 on actuals and plan for one month.
router.get("/month/mix", async (req: Request, res: Response) => {
  try {
    const month = await requestedMonth(req);
    const openBreakdown = breakdownKey(req.query.breakdown);
    const drillIn = drillInBucket(req.query.bucket, openBreakdown);
    const [needsFirst, benchmark, mix] = await Promise.all([
      needsFirstFor(req, { first: month, last: month }),
      benchmarkFor(req),
      monthMixOf(req, month, { breakdowns: true, drillIn }),
    ]);
    const reading = await servicesFor(req).get("readingsService").monthLine(month, mix);
    res.send(renderMonthMixView({ ...mix, needsFirst, benchmark, openBreakdown, reading, today: await householdToday(req) }));
  } catch (error) {
    console.error("Error loading month mix:", error);
    res.status(500).send('<div class="error">Error loading month mix</div>');
  }
});

// Days › Ratio's Room to spend card (#2431).
router.get("/month/room", async (req: Request, res: Response) => {
  const month = await requestedMonth(req);
  const mix = await monthMixOf(req, month);
  sendHtmlFragment(res, renderRoomToSpendCard(mix.ruleActive ? mix.room : [], mix.roomFromPlan, month));
});

// Month's trends over the household's range, as data (#2430).
router.get("/month/trends", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("monthTrendsService").getTrends());
});

// The months behind that are checked in, for their tick (#2630).
async function checkedInOf(req: Request, trends: MonthTrends): Promise<string[]> {
  const behind = trends.months.filter((month) => month.kind === "past").map((month) => month.month);
  const states = await servicesFor(req).get("monthStateService").statesOf(behind);
  return behind.filter((month) => states.get(month) === "checked-in");
}

function yearOf(value: unknown): number | undefined {
  return /^\d{4}$/.test(String(value)) ? Number(value) : undefined;
}

async function monthTrendsPage(req: Request, year = yearOf(req.query.year)): Promise<string> {
  const [trends, needs] = await Promise.all([servicesFor(req).get("monthTrendsService").getTrends(undefined, year), servicesFor(req).get("needsChangeService").overview()]);
  return renderMonthTrendsPage({ trends, needs, today: await householdToday(req), checkedIn: await checkedInOf(req, trends), year });
}

// A preview's typed amounts arrive as amount-<line index>.
function needsChangeInput(fields: Record<string, unknown> = {}): { key: string; amounts: NeedsChangeAmounts } {
  const key = typeof fields.key === "string" ? fields.key : "";
  const amounts = Object.fromEntries(Object.entries(fields).flatMap(([name, value]) => (/^amount-\d+$/.test(name) ? [[name.slice(7), value]] : [])));
  return { key, amounts };
}

// Month › Needs › Try a change (#2582): the change's preview; nothing is saved.
router.get("/month/needs-change", async (req: Request, res: Response) => {
  const { key, amounts } = needsChangeInput(req.query);
  sendHtmlFragment(res, renderNeedsChangePreview(await servicesFor(req).get("needsChangeService").preview(key, amounts)));
});

// Keep as what-if: the previewed change becomes a what-if being tried, and the answer links to it.
router.post("/month/needs-change/keep", async (req: Request, res: Response) => {
  const { key, amounts } = needsChangeInput(req.body);
  sendHtmlFragment(res, renderNeedsChangeKept(await servicesFor(req).get("needsChangeService").keep(key, amounts)));
});

// A month's review (#2631); with no month named, last month's.
router.get("/month/review", async (req: Request, res: Response) => {
  if (req.query.month !== undefined && !isValidMonth(req.query.month)) throw new ValidationError("Choose a month as YYYY-MM.");
  const month = isValidMonth(req.query.month) ? req.query.month : addMonths(await householdMonth(req), -1);
  const services = servicesFor(req);
  const [review, note] = await Promise.all([services.get("monthReviewService").reviewOf(month), services.get("monthNoteService").noteOf(month)]);
  res.send(renderMonthReviewPage({ review, note, today: await householdToday(req) }));
});

function noteMonth(value: unknown): string {
  if (!isValidMonth(value)) throw new ValidationError("Choose a month as YYYY-MM.");
  return value;
}

// The month in review's note (#2632): shown, or its editor with edit=1.
router.get("/month/review/note", async (req: Request, res: Response) => {
  const month = noteMonth(req.query.month);
  const note = await servicesFor(req).get("monthNoteService").noteOf(month);
  sendHtmlFragment(res, renderMonthNote({ month, note, editing: req.query.edit === "1" }));
});

// Save the note; an empty one clears it. Answers the card, shown.
router.post("/month/review/note", async (req: Request, res: Response) => {
  const month = noteMonth(req.body?.month);
  const service = servicesFor(req).get("monthNoteService");
  await service.save(month, typeof req.body?.note === "string" ? req.body.note : "");
  sendHtmlFragment(res, renderMonthNote({ month, note: await service.noteOf(month), editing: false }));
});

// Month (#2432): the trends over the household's range.
router.get("/month", async (req: Request, res: Response) => {
  res.send(await monthTrendsPage(req));
});

// The range control's pick: 6, 12 or 24 months, kept for the household; answers the page over it.
router.put("/month/range", async (req: Request, res: Response) => {
  await servicesFor(req).get("monthTrendsService").setRange(req.body?.range);
  sendHtmlFragment(res, await monthTrendsPage(req));
});

// Account type toggles: which account types to include in trends, kept for the household (#2698).
router.put("/month/account-types", async (req: Request, res: Response) => {
  const types = Array.isArray(req.body?.accountTypes) ? req.body.accountTypes : typeof req.body?.accountTypes === "string" ? [req.body.accountTypes] : [];
  await servicesFor(req).get("monthTrendsService").setAccountTypes(types);
  sendHtmlFragment(res, await monthTrendsPage(req, yearOf(req.body?.year)));
});

async function monthBody(req: Request, extra: { status?: string; statusCategory?: string; undo?: PlanUndo }): Promise<string> {
  const service = servicesFor(req).get("monthTrendsService");
  const [trends, needs] = await Promise.all([service.getTrends(), servicesFor(req).get("needsChangeService").overview()]);
  const checkedIn = await checkedInOf(req, trends);
  return renderMonthTrendsBody({ trends, needs, today: await householdToday(req), checkedIn, ...extra });
}

// Update plan / Add to plan: moves a drifting category's plan line to its average, then answers the refreshed body.
router.post("/month/plan-line", async (req: Request, res: Response) => {
  const category = typeof req.body?.category === "string" ? req.body.category : "";
  if (!category) throw new ValidationError("Pick a category to plan.");
  const service = servicesFor(req).get("monthTrendsService");
  const change = await service.applyPlanLine(category);
  const status = `${change.category} now planned at ${formatMoney(change.amount, { whole: true })} a month.`;
  const undo = { itemId: change.itemId, previousAmount: change.previousAmount };
  sendHtmlFragment(res, await monthBody(req, { status, statusCategory: change.category, undo }));
});

// Undo of Update plan / Add to plan: the line back as it was, then the refreshed body.
router.post("/month/plan-line/undo", async (req: Request, res: Response) => {
  const itemId = Number(req.body?.itemId);
  const previous = req.body?.previousAmount;
  const previousAmount = previous === undefined || previous === "" ? null : Number(previous);
  if (!Number.isInteger(itemId) || itemId <= 0 || (previousAmount !== null && !Number.isFinite(previousAmount))) throw new ValidationError("Nothing to undo.");
  await servicesFor(req).get("monthTrendsService").undoPlanLine(itemId, previousAmount);
  sendHtmlFragment(res, await monthBody(req, {}));
});

router.get("/month/export.md", async (req: Request, res: Response) => {
  const trends = await servicesFor(req).get("monthTrendsService").getTrends();
  res.setHeader("Content-Type", "text/markdown; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="month-trends-${trends.thisMonth}.md"`);
  res.send(monthTrendsMarkdown(trends));
});

// The Mix's needs-first reading stays dismissed for the household (#616); the empty body removes the card.
router.post("/mix/needs-first/dismiss", async (req: Request, res: Response) => {
  try {
    await dismissNeedsFirstFor(req);
    res.send("");
  } catch (error) {
    console.error("Error dismissing needs-first reading:", error);
    res.status(500).send("Error dismissing");
  }
});

// The household's income band for the Mix benchmark (#615); the response reloads the Mix it was picked on.
router.post("/mix/income-band", async (req: Request, res: Response) => {
  try {
    const band = parseBandChoice(req.body?.band);
    const mixUrl = mixUrlFor(req.body ?? {});
    if (band === undefined || !mixUrl) return res.status(400).send("Pick one of the income bands.");
    await saveIncomeBandFor(req, band);
    res.set("HX-Location", JSON.stringify({ path: mixUrl, target: "#main" })).send("");
  } catch (error) {
    console.error("Error saving income band:", error);
    res.status(500).send("Error saving income band");
  }
});

export default router;
