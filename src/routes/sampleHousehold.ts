import { Router, Request, Response, NextFunction } from "express";
import { databaseFor } from "../core/requestServices";
import { sampleHouseholdKey } from "../middleware/sampleHouseholdContext";
import { SampleHouseholdSwitch, sampleHouseholds } from "../services/SampleHouseholdSwitch";

// The sample opens on the ratio, the first reading (#2169); leaving it returns to Days' own default tab.
const SAMPLE_LANDING = "/days?tab=ratio";
const AFTER_CLOSE = "/days";

/** Mount behind the household's own context, never the sample one: these switch between the two */
export function createSampleHouseholdRouter(samples: SampleHouseholdSwitch = sampleHouseholds): Router {
  const router = Router();

  const switchTo =
    (action: (req: Request) => Promise<void> | void, landing: string) =>
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        await action(req);
        res.redirect(303, landing);
      } catch (err) {
        next(err);
      }
    };

  router.post("/open", switchTo((req) => samples.openSample(databaseFor(req), sampleHouseholdKey(req)), SAMPLE_LANDING));
  router.post("/reset", switchTo((req) => samples.resetSample(databaseFor(req), sampleHouseholdKey(req)), SAMPLE_LANDING));
  router.post("/close", switchTo((req) => samples.closeSample(databaseFor(req), sampleHouseholdKey(req)), AFTER_CLOSE));

  return router;
}
