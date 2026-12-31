import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { DEFAULT_ACCOUNT_TYPES, isAccountType } from "../models/Account";
import type { DaysPageService } from "../services/DaysPageService";
import type { HomeService } from "../services/HomeService";
import { householdMonth, householdToday } from "../core/householdToday";
import { sendHtmlFragment } from "../utils/htmxResponse";
import { isValidMonth } from "../utils/validation";
import { parseAccountTypes } from "../utils/queryUtils";
import { ValidationError } from "../errors/AppError";
import { isCashStatusCell } from "../models/CashStatusBreakdown";
import { DEFAULT_RATIO_VIEW, parseRatioView, RATIO_VIEW_PREFERENCE_KEY, RATIO_VIEWS, type RatioView } from "../models/RatioView";
import { renderCashBreakdown } from "../views/days/CashBreakdown";
import {
  HomeSetupPanel,
  renderHomeCardError,
  renderHomeHeadline,
  renderHomeMonthsChartCard,
  renderHomeNeedsYou,
  renderHomeRatioCard,
  renderHomeView,
} from "../views/HomeView";
import { Features } from "../config/features";
import { homeFlows } from "../views/home/FlowsChart";
import { renderLastMonthCard } from "../views/home/LastMonthCard";
import { addMonths } from "../utils/dateUtils";
import { PREF_ONBOARDING_GUIDE_DISMISSED } from "./onboarding";
import { loadOverviewSummary, type OverviewSummary } from "./overviewChart";

type HomeCards = Pick<HomeService, "getRatio" | "getHeadline" | "getNeedsYou">;
type CashStatusSource = Pick<DaysPageService, "getCashStatusBreakdown">;
type OverviewChartSource = (req: Request) => Promise<OverviewSummary>;

// Months › Overview's default account types, so the card draws what Months opens on.
const defaultOverviewChart: OverviewChartSource = (req) => loadOverviewSummary(req, [...DEFAULT_ACCOUNT_TYPES]);

async function savedRatioView(req: Request): Promise<RatioView> {
  const stored = await servicesFor(req).get("userPreferenceService").getPreference(RATIO_VIEW_PREFERENCE_KEY);
  return parseRatioView(stored) ?? DEFAULT_RATIO_VIEW;
}

// One getting-started checklist for everyone, until dismissed (#586).
async function loadSetupPanel(req: Request): Promise<HomeSetupPanel> {
  const preferences = servicesFor(req).get("userPreferenceService");
  if ((await preferences.getPreference(PREF_ONBOARDING_GUIDE_DISMISSED)) === "true") return {};
  const [months, forecastItems] = await Promise.all([
    servicesFor(req).get("transactionService").getTransactionMonthRange(),
    servicesFor(req).get("forecastService").getAllForecastItems(),
  ]);
  return { setupProgress: { newestMonth: months?.latest ?? null, hasForecast: forecastItems.length > 0 } };
}

/** Home (#1168, #2381): the page and its cards, each card its own request so one failing leaves the others */
export function createHomeRouter(overrides?: {
  homeService?: HomeCards;
  daysPageService?: CashStatusSource;
  overviewChart?: OverviewChartSource;
}): Router {
  const router = Router();
  const homeServiceOf = (req: Request): HomeCards =>
    overrides?.homeService ?? servicesFor(req).get("homeService");
  const cashStatusOf = (req: Request): CashStatusSource =>
    overrides?.daysPageService ?? servicesFor(req).get("daysPageService");
  const overviewChartOf = overrides?.overviewChart ?? defaultOverviewChart;

  router.get("/home", async (req: Request, res: Response) => {
    try {
      const preferences = servicesFor(req).get("userPreferenceService");
      if (!(await preferences.hasCompletedOnboarding())) return res.redirect("/first-run");
      const [hasAccounts, setup] = await Promise.all([
        servicesFor(req).get("accountService").hasAnyAccounts(),
        loadSetupPanel(req),
      ]);
      res.send(renderHomeView({ month: await householdMonth(req), today: await householdToday(req), hasAccounts, setup }));
    } catch (error) {
      console.error("Error rendering Home:", error);
      res.status(500).send('<div class="error">Error loading Home. Please try again.</div>');
    }
  });

  router.get("/api/home/headline", async (req: Request, res: Response) => {
    try {
      const [month, today] = await Promise.all([householdMonth(req), householdToday(req)]);
      const { headline, cashStatus, lastCheckInAt } = await homeServiceOf(req).getHeadline(month);
      sendHtmlFragment(res, renderHomeHeadline(headline, cashStatus, today, lastCheckInAt));
    } catch (error) {
      console.error("Error loading Home headline:", error);
      sendHtmlFragment(res, renderHomeCardError());
    }
  });

  // The bank browser is the desktop app's, so server mode offers Import CSV instead of the bank site.
  router.get("/api/home/needs-you", async (req: Request, res: Response) => {
    try {
      const month = await householdMonth(req);
      const [items, status] = await Promise.all([
        homeServiceOf(req).getNeedsYou(month, { bankSite: !Features.SERVER_MODE }),
        servicesFor(req).get("checkInService").getSyncStatus(),
      ]);
      sendHtmlFragment(res, renderHomeNeedsYou(items, month, status.hoursUntilNextSync));
    } catch (error) {
      console.error("Error loading Home needs you:", error);
      sendHtmlFragment(res, `<section class="home-card">${renderHomeCardError()}</section>`);
    }
  });

  // The rows behind one Days › Cash figure; the dialog the figure opens shows them (#1287).
  router.get("/api/cash-status/breakdown", async (req: Request, res: Response) => {
    const { month, cell } = req.query;
    if (!isValidMonth(month)) throw new ValidationError("Choose a month as YYYY-MM.");
    if (!isCashStatusCell(cell)) throw new ValidationError("Choose a Cash figure.");
    const accountTypes = parseAccountTypes(req.query.accountTypes);
    // The same types the figure was rendered with, so its rows match it; a nested or unknown value is refused.
    if (!accountTypes.every((type) => typeof type === "string" && isAccountType(type))) throw new ValidationError("Choose account types by name.");
    const breakdown = await cashStatusOf(req).getCashStatusBreakdown(month, cell, accountTypes);
    sendHtmlFragment(res, renderCashBreakdown(breakdown));
  });

  // Last month's picture (#2631), until the month after it is checked in; empty, the slot goes.
  router.get("/api/home/last-month", async (req: Request, res: Response) => {
    try {
      const month = addMonths(await householdMonth(req), -1);
      sendHtmlFragment(res, renderLastMonthCard(await servicesFor(req).get("monthReviewService").summaryOf(month)));
    } catch (error) {
      console.error("Error loading Home last month:", error);
      sendHtmlFragment(res, `<section class="home-card">${renderHomeCardError()}</section>`);
    }
  });

  router.get("/api/home/months-chart", async (req: Request, res: Response) => {
    try {
      const { data, categoryTree } = await overviewChartOf(req);
      sendHtmlFragment(res, renderHomeMonthsChartCard(homeFlows(data, categoryTree)));
    } catch (error) {
      console.error("Error loading Home months chart:", error);
      sendHtmlFragment(res, renderHomeCardError());
    }
  });

  router.get("/api/home/ratio", async (req: Request, res: Response) => {
    try {
      const month = isValidMonth(req.query.month) ? req.query.month : await householdMonth(req);
      const [ratio, view] = await Promise.all([homeServiceOf(req).getRatio(month), savedRatioView(req)]);
      sendHtmlFragment(res, renderHomeRatioCard(ratio, view));
    } catch (error) {
      console.error("Error loading Home ratio:", error);
      sendHtmlFragment(res, renderHomeCardError());
    }
  });

  router.put("/api/home/ratio/view", async (req: Request, res: Response) => {
    const view = parseRatioView(req.body?.view);
    if (!view) throw new ValidationError(`view must be one of ${RATIO_VIEWS.join(", ")}`);
    await servicesFor(req).get("userPreferenceService").setPreference(RATIO_VIEW_PREFERENCE_KEY, view);
    res.json({ view });
  });

  return router;
}
