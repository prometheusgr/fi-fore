import { Router, Request, Response } from "express";
import { renderSetupHubView } from "../views/SetupHubView";
import { renderWhatLeavesView, renderUpdateCheckState } from "../views/WhatLeavesView";
import { renderAboutView } from "../views/AboutView";
import { renderHowItWorksPage } from "../views/HowItWorksView";
import { getAppVersion } from "../utils/appVersion";
import { describeSystem } from "../utils/requestMailto";
import { servicesFor } from "../core/requestServices";
import { UPDATE_CHECK_PREFERENCE_KEY, parseUpdateCheckEnabled } from "../utils/updateCheckPreference";
import { ConflictError, NotFoundError } from "../errors/AppError";
import { Features } from "../config/features";
import { householdTimeZoneData } from "./timeZoneSettings";

const router = Router();

// "/api/setup", not "/setup": the unauthenticated first-run household form owns that path.
router.get("/setup", async (req: Request, res: Response) => {
  const timeZone = Features.SERVER_MODE ? await householdTimeZoneData(req) : undefined;
  res.send(renderSetupHubView({ inSample: Boolean(req.isSampleHousehold), timeZone }));
});

router.get("/what-leaves", async (req: Request, res: Response, next) => {
  try {
    const simpleFinConnected = await servicesFor(req).get("simpleFinSyncService").isConnected();
    const stored = await servicesFor(req).get("userPreferenceService").getPreference(UPDATE_CHECK_PREFERENCE_KEY);
    res.send(renderWhatLeavesView({ desktop: !Features.SERVER_MODE, simpleFinConnected, updateCheckEnabled: parseUpdateCheckEnabled(stored), inSample: Boolean(req.isSampleHousehold) }));
  } catch (err) {
    next(err);
  }
});

// An unchecked box posts nothing, so a missing "enabled" means off.
router.post("/what-leaves/update-check", async (req: Request, res: Response) => {
  if (Features.SERVER_MODE) throw new NotFoundError("The update check is a desktop setting");
  // The sample writes to its own store, which main.ts never reads: refuse rather than silently not apply.
  if (req.isSampleHousehold) throw new ConflictError("Leave the sample household to change the update check");
  const enabled = req.body?.enabled === "true";
  await servicesFor(req).get("userPreferenceService").setPreference(UPDATE_CHECK_PREFERENCE_KEY, String(enabled));
  res.send(renderUpdateCheckState(enabled));
});

router.get("/how-it-works", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const [onboarded, hasAccounts, simpleFinConnected] = await Promise.all([
    services.get("userPreferenceService").hasCompletedOnboarding(),
    services.get("accountService").hasAnyAccounts(),
    services.get("simpleFinSyncService").isConnected(),
  ]);
  res.send(renderHowItWorksPage({ onboarded, hasAccounts, simpleFinConnected, inSample: Boolean(req.isSampleHousehold), onServer: Features.SERVER_MODE, isNew: req.query.new === "1" }));
});

router.get("/about", (_req: Request, res: Response) => {
  // A server's own system says nothing about the person's computer, so only the desktop adds it.
  res.send(renderAboutView({ version: getAppVersion(), system: Features.SERVER_MODE ? undefined : describeSystem() }));
});

export default router;
