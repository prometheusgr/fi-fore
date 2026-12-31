import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { renderDaysView } from "../views/DaysView";
import { renderLensMonthPickerList, renderMonthPickerList } from "../views/days/MonthHeader";
import { renderRangePickerList } from "../views/year/YearRange";
import { planItemsMonthUrl } from "../views/ForecastsView";
import { householdMonth } from "../core/householdToday";
import { parseKnownAccountTypes } from "../utils/queryUtils";
import { isValidMonth } from "../utils/validation";
import { MONTH_URL } from "../views/components/MonthLensBar";
import { parseDaysTab } from "../models/DaysTab";
import { addMonths, withMonthsBetween } from "../utils/dateUtils";

// Charges and Mix step to plan months beyond the last transaction; the picker lists a year of them ahead of this month.
const PICKER_PLAN_LEAD_MONTHS = 12;

const router = Router();

// Year's range picker (#2485): 5, 10 or 20 years from this year.
async function rangePickerList(req: Request): Promise<string> {
  const [range, thisMonth] = await Promise.all([servicesFor(req).get("yearPageService").getRange(), householdMonth(req)]);
  return renderRangePickerList(range, Number(thisMonth.slice(0, 4)));
}

router.get("/days", async (req: Request, res: Response) => {
  const onboarded = await servicesFor(req).get("userPreferenceService").hasCompletedOnboarding();
  // First run is the CSV → ratio path (#508); /onboarding stays reachable for manual setup.
  if (!onboarded) return res.redirect("/first-run");

  const thisMonth = await householdMonth(req);
  const month = isValidMonth(req.query.month) ? req.query.month : thisMonth;
  const tab = parseDaysTab(req.query.tab);
  const [data, checkedInMonth] = await Promise.all([
    servicesFor(req).get("daysPageService").getPageData(month, parseKnownAccountTypes(req.query.accountTypes), tab),
    month === thisMonth ? lastMonthIfCheckedIn(req, thisMonth) : undefined,
  ]);
  res.send(renderDaysView({ ...data, tab, checkedInMonth }));
});

// This month's page says when last month is done (#2630).
async function lastMonthIfCheckedIn(req: Request, thisMonth: string): Promise<string | undefined> {
  const lastMonth = addMonths(thisMonth, -1);
  const state = await servicesFor(req).get("monthStateService").stateOf(lastMonth);
  return state === "checked-in" ? lastMonth : undefined;
}

// The month picker's list, loaded when a period chip opens it (#2335); `lens=mix` picks onto How it adds up (#2374, #2432), `lens=plan` onto Plan items (#2462), `period=range` lists Year's ranges (#2485).
router.get("/days/month-picker", async (req: Request, res: Response) => {
  const thisMonth = await householdMonth(req);
  const shownMonth = isValidMonth(req.query.month) ? req.query.month : thisMonth;
  if (req.query.period === "range") {
    res.send(await rangePickerList(req));
    return;
  }
  const plan = req.query.lens === "plan";
  if (req.query.lens === "mix" || plan) {
    const transactionMonths = await servicesFor(req).get("transactionService").getTransactionMonths();
    const lastPlanMonth = addMonths(thisMonth, PICKER_PLAN_LEAD_MONTHS);
    const months = withMonthsBetween(transactionMonths, thisMonth, shownMonth > lastPlanMonth ? shownMonth : lastPlanMonth);
    res.send(renderLensMonthPickerList(months, { shownMonth, thisMonth }, plan ? planItemsMonthUrl : undefined));
    return;
  }
  const accountTypes = parseKnownAccountTypes(req.query.accountTypes);
  const months = await servicesFor(req).get("daysPageService").getMonthReviews(accountTypes);
  res.send(renderMonthPickerList(months, { shownMonth, thisMonth, tab: parseDaysTab(req.query.tab), accountTypes }));
});

// The Months view became Month's trends (#2432).
router.get("/months", (_req: Request, res: Response) => {
  res.redirect(MONTH_URL);
});

export default router;
