import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { renderSetupHubView } from "../views/SetupHubView";
import type { HouseholdTimeZoneData } from "../views/components/HouseholdTimeZone";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { Features } from "../config/features";

const router = Router();

const clockFor = (req: Request) => servicesFor(req).get("householdClockService");

export async function householdTimeZoneData(req: Request, extra: Partial<HouseholdTimeZoneData> = {}): Promise<HouseholdTimeZoneData> {
  const clock = clockFor(req);
  return {
    timeZone: await clock.getTimeZone(),
    zones: clock.zoneOptions(),
    processTimeZone: clock.processTimeZone(),
    ...extra,
  };
}

// The zone is a server-mode setting; desktop keeps the computer's own (#2323).
async function respondWithSetup(req: Request, res: Response, extra: Partial<HouseholdTimeZoneData>): Promise<void> {
  res.send(renderSetupHubView({ inSample: Boolean(req.isSampleHousehold), timeZone: await householdTimeZoneData(req, extra) }));
}

router.get("/time-zone", (_req: Request, res: Response) => {
  res.redirect(302, "/api/setup");
});

router.post("/time-zone", async (req: Request, res: Response) => {
  if (!Features.SERVER_MODE) throw new NotFoundError("The time zone is a server setting");
  const raw = String(req.body?.time_zone ?? "").trim();
  try {
    await clockFor(req).setTimeZone(raw);
  } catch (err) {
    if (!(err instanceof ValidationError)) throw err;
    // 200, not 400: htmx drops 4xx bodies, and the form must show why it didn't save.
    await respondWithSetup(req, res, { error: err.message });
    return;
  }
  await respondWithSetup(req, res, { saved: true });
});

// The browser's zone, while the household has made no choice; desktop keeps the computer's own zone.
router.post("/time-zone/seed", async (req: Request, res: Response) => {
  if (Features.SERVER_MODE) await clockFor(req).seedTimeZone(String(req.body?.time_zone ?? "").trim());
  res.status(204).end();
});

export default router;
