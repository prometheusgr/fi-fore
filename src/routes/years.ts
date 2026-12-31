import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { householdToday } from "../core/householdToday";
import { ValidationError } from "../errors/AppError";
import { yearPageUrl } from "../models/YearPage";
import { sendHtmlFragment } from "../utils/htmxResponse";
import { isValidYear } from "../utils/validation";
import { renderYearEmptyPage, renderYearPage, type YearPageOptions } from "../views/YearView";
import { renderYearMonths } from "../views/year/YearRows";

const router = Router();

function requestedYear(value: unknown): number | undefined {
  return isValidYear(value) ? Number(value) : undefined;
}

async function yearPage(req: Request, year?: number, options: YearPageOptions = {}): Promise<string> {
  const page = await servicesFor(req).get("yearPageService").getPage(year);
  if (!page) return renderYearEmptyPage();
  // This year's row counts its checked-in months (#2630).
  const checkIn = await servicesFor(req).get("monthStateService").yearCheckIn(Number(page.thisMonth.slice(0, 4)));
  return renderYearPage({ ...page, checkIn }, await householdToday(req), options);
}

/** GET /years - Year (Y2, #2485): one long-view page; the old lenses land on it, a later year asked for open */
router.get("/years", async (req: Request, res: Response) => {
  const year = requestedYear(req.query.year);
  if (req.query.lens !== undefined) return res.redirect(302, yearPageUrl(year));
  res.send(await yearPage(req, year));
});

/** GET /years/months - a year's months, loaded when its row opens */
router.get("/years/months", async (req: Request, res: Response) => {
  const year = requestedYear(req.query.year);
  if (year === undefined) throw new ValidationError("Pick a year to open.");
  const figures = await servicesFor(req).get("yearPageService").getYearMonths(year);
  sendHtmlFragment(res, renderYearMonths(figures, { today: await householdToday(req), lines: figures.split }));
});

/** PUT /years/range - the range picker's pick, kept for the household; answers the page over it */
router.put("/years/range", async (req: Request, res: Response) => {
  await servicesFor(req).get("yearPageService").setRange(req.body?.range);
  sendHtmlFragment(res, await yearPage(req));
});

/** PUT /years/assumption - a growth chip's new value; answers the page, focus back on the chip */
router.put("/years/assumption", async (req: Request, res: Response) => {
  await servicesFor(req).get("yearPageService").setAssumption(req.body?.key, req.body?.value);
  sendHtmlFragment(res, await yearPage(req, undefined, { focus: `year-chip-${req.body.key}` }));
});

/** GET /api/settings/projection - Projection Settings went: Year's chips edit the same settings (#2321) */
router.get("/api/settings/projection", (_req: Request, res: Response) => {
  res.redirect(302, yearPageUrl());
});

export default router;
