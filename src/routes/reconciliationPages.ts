import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { householdMonth, householdToday } from "../core/householdToday";
import type { MonthlyReconciliation } from "../models/Reconciliation";
import type { NeedsReviewExtras } from "../views/reconciliation/sections/NeedsReviewSection";
import { generateReconciliationView } from "../views/ReconciliationView";
import { generateCategoryViewSection } from "../views/reconciliation/sections/CategoryViewSection";
import { countNeedsReview, generateNeedsReviewSection, isEmptyMonth } from "../views/reconciliation/sections";
import { generateReviewedList } from "../views/reconciliation/sections/NeedsReviewSection";
import { generateSummarySection } from "../views/reconciliation/components/SummarySection";
import { renderReviewCountPill } from "../views/days/DaysTabs";
import { getCurrentMonth } from "../utils/dateUtils";
import { parseAccountTypes } from "../utils/queryUtils";
import { isValidMonth, paramString } from "../utils/validation";
import { renderCategoryNotesCard } from "../views/days/CategoryNotes";
import { sendHtmlFragment } from "../utils/htmxResponse";
import { ValidationError } from "../errors/AppError";
import { budgetedCategoriesOf } from "../services/needsReviewGroups";

const router = Router();

// Every :month route here renders the month into HTML, so reject anything but YYYY-MM.
router.param("month", (_req, res, next, value) => {
  if (isValidMonth(value)) return next();
  res.status(400).send("Invalid month");
});

function reconciliationServiceFor(req: Request) {
  return servicesFor(req).get("reconciliationService");
}

// The Needs Review rows name each transaction's and plan line's bucket (#2046, #2353); No plan item yet offers budgets by category (#2557).
async function needsReviewExtrasFor(req: Request, reconciliation: MonthlyReconciliation): Promise<NeedsReviewExtras> {
  const [offAmount, pastCharges, categories, thisMonth] = await Promise.all([
    servicesFor(req).get("surpriseService").getOffAmount(reconciliation),
    servicesFor(req).get("matchingService").getPastCharges(reconciliation),
    servicesFor(req).get("categoryService").getCategoryTree({ usage: true }),
    householdMonth(req),
    servicesFor(req).get("budgetRuleService").labelBuckets(reconciliation.unmatched_transactions),
    servicesFor(req).get("budgetRuleService").labelPlanBuckets(reconciliation.unmatched_forecasts),
  ]);
  const monthRunning = reconciliation.month === thisMonth;
  const monthEnded = reconciliation.month < thisMonth;
  return { offAmount, pastCharges, categories, budgetedCategories: budgetedCategoriesOf(reconciliation), monthRunning, monthEnded };
}

interface NeedsReviewRender {
  html: string;
  count: number;
}

async function renderNeedsReview(
  req: Request,
  month: string,
  accountTypes: string[],
  reconciliation: MonthlyReconciliation,
  outOfBand: boolean,
  withEvidence = true,
): Promise<NeedsReviewRender> {
  const [matchSuggestions, extras] = await Promise.all([
    reconciliationServiceFor(req).generateShownMatchSuggestions(month, accountTypes, reconciliation, { withEvidence }),
    needsReviewExtrasFor(req, reconciliation),
  ]);
  const html = generateNeedsReviewSection(
    reconciliation.unmatched_forecasts,
    reconciliation.unmatched_transactions,
    month,
    matchSuggestions,
    {
      forecasts: reconciliation.reviewed_forecasts,
      transactions: reconciliation.reviewed_transactions,
      transfers: reconciliation.transfer_transactions,
      transferSuggestions: reconciliation.transfer_suggestions,
    },
    { outOfBand, monthIsEmpty: isEmptyMonth(reconciliation), accountTypes, ...extras },
  );
  const count = countNeedsReview(
    reconciliation.unmatched_forecasts,
    reconciliation.unmatched_transactions,
    matchSuggestions,
    extras.offAmount,
    reconciliation.transfer_suggestions,
    extras.monthEnded,
  );
  return { html, count };
}

// A row action re-renders Categories in place, so its neighbours come back out of band (#395); on Days they are other tabs, so only the Needs review count (#2336).
async function renderReconciliationSiblings(
  req: Request,
  month: string,
  accountTypes: string[],
  view: string,
  reconciliation: MonthlyReconciliation,
): Promise<string> {
  const needsReview = await renderNeedsReview(req, month, accountTypes, reconciliation, true, view !== "days");
  if (view === "days") return renderReviewCountPill(needsReview.count, true);
  return needsReview.html + generateSummarySection(reconciliation.summary, { outOfBand: true });
}

/** The Reconciliation page for one month; one reconciliation feeds every section (#606). */
async function renderReconciliationPage(req: Request, month: string): Promise<string> {
  const reconciliationService = reconciliationServiceFor(req);
  const accountTypes = parseAccountTypes(req.query.accountTypes);
  const reconciliation = await reconciliationService.getMonthlyReconciliation(month, accountTypes);
  const [categoryReconciliation, categories, matchSuggestions, extras, scenarios] = await Promise.all([
    reconciliationService.getCategoryReconciliation(month, accountTypes, reconciliation),
    servicesFor(req).get("categoryService").getCategoryTree({ usage: true }),
    reconciliationService.generateShownMatchSuggestions(month, accountTypes, reconciliation),
    needsReviewExtrasFor(req, reconciliation),
    servicesFor(req).get("scenarioService").getAllScenarios(),
  ]);

  return generateReconciliationView(
    reconciliation,
    categoryReconciliation,
    month,
    accountTypes,
    categories,
    undefined,
    matchSuggestions,
    extras,
    scenarios,
  );
}

// Categories section re-render (HTMX), after a row action on Days or Reconciliation
router.get("/api/category-view/:month", async (req: Request, res: Response) => {
  const month = paramString(req.params.month);
  try {
    const reconciliationService = reconciliationServiceFor(req);
    const accountTypes = parseAccountTypes(req.query.accountTypes);
    const view = String(req.query.view || "reconciliation");
    // One reconciliation feeds every section, not one computed per section (#578).
    const reconciliation = await reconciliationService.getMonthlyReconciliation(month, accountTypes);
    // Income shows on Days only (#1354); the Reconciliation page stays spend-only.
    const [categories, income] = await Promise.all([
      reconciliationService.getCategoryReconciliation(month, accountTypes, reconciliation),
      view === "days"
        ? reconciliationService.getIncomeCategoryReconciliation(month, accountTypes, reconciliation, await householdToday(req))
        : Promise.resolve([]),
    ]);

    // A Reviewed row's edit changes only the totals here, so its siblings stay as they are (#2127).
    const siblings =
      req.query.only === "categories"
        ? ""
        : await renderReconciliationSiblings(req, month, accountTypes, view, reconciliation);
    res.send(
      generateCategoryViewSection(categories, month, accountTypes, {
        income,
        crossMonth: view === "days" ? reconciliation.summary.cross_month_matches : undefined,
      }) + siblings,
    );
  } catch (error) {
    console.error("Error rendering category view:", error);
    res.status(500).send("Error loading categories");
  }
});

// Days › Needs review re-renders alone after a category change moves a row, since Categories is another tab (#2336).
router.get("/api/needs-review/:month", async (req: Request, res: Response) => {
  const month = paramString(req.params.month);
  const accountTypes = parseAccountTypes(req.query.accountTypes);
  const reconciliation = await reconciliationServiceFor(req).getMonthlyReconciliation(month, accountTypes);
  const { html, count } = await renderNeedsReview(req, month, accountTypes, reconciliation, false);
  res.send(html + renderReviewCountPill(count, true));
});

// Days and Reconciliation load the collapsed Reviewed list's rows on first open (#1715).
router.get("/api/needs-review/:month/reviewed", async (req: Request, res: Response) => {
  const month = paramString(req.params.month);
  const accountTypes = parseAccountTypes(req.query.accountTypes);
  const reconciliation = await reconciliationServiceFor(req).getMonthlyReconciliation(month, accountTypes);
  const budgetRuleService = servicesFor(req).get("budgetRuleService");
  await Promise.all([
    budgetRuleService.labelBuckets(reconciliation.reviewed_transactions),
    budgetRuleService.labelPlanBuckets(reconciliation.reviewed_forecasts),
  ]);
  res.send(
    generateReviewedList(
      { forecasts: reconciliation.reviewed_forecasts, transactions: reconciliation.reviewed_transactions },
      month,
    ),
  );
});

// Month in Review became Month's trends (#2432); ahead of /:month, which would otherwise catch it.
router.get("/api/reconciliation/:month/summary", (_req: Request, res: Response) => res.redirect("/api/month"));

// Days › Ratio's Category notes card (#2431).
router.get("/api/reconciliation/:month/notes", async (req: Request, res: Response) => {
  const month = paramString(req.params.month);
  if (!isValidMonth(month)) throw new ValidationError("Choose a month as YYYY-MM.");
  const notes = await reconciliationServiceFor(req).getCategoryNotesByMonth(month);
  sendHtmlFragment(res, renderCategoryNotesCard(notes, month));
});

router.get("/api/reconciliation/:month", async (req: Request, res: Response) => {
  try {
    res.send(await renderReconciliationPage(req, paramString(req.params.month)));
  } catch (error) {
    console.error("Error rendering reconciliation view:", error);
    res.status(500).send("<h1>Error loading reconciliation view</h1>");
  }
});

router.get("/api/reconciliation", async (req: Request, res: Response) => {
  try {
    res.send(await renderReconciliationPage(req, getCurrentMonth()));
  } catch (error) {
    console.error("Error rendering reconciliation view:", error);
    res.status(500).send("<h1>Error loading reconciliation view</h1>");
  }
});

export default router;
