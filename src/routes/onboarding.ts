import { Router, Request, Response } from "express";
import { UserPreferenceService } from "../services/UserPreferenceService";
import { servicesFor } from "../core/requestServices";

// User preference constants
export const PREF_ONBOARDING_GUIDE_DISMISSED = "onboarding_guide_dismissed";
// Set once a household has seen How fi-fore works, in first run or at the first launch after the update (#2299).
export const PREF_HOW_IT_WORKS_SEEN = "how_it_works_seen";
export const HOME_URL = "/home";
const HOW_IT_WORKS_ONCE_URL = "/api/how-it-works?new=1";
const LANDING_PAGES = [HOME_URL, "/days", "/api/month", "/years"];

// Marks it seen in the same step, so leaving the page by any route ends it.
async function shouldShowHowItWorks(req: Request, preferences: UserPreferenceService): Promise<boolean> {
  if (req.isSampleHousehold || !(await preferences.hasCompletedOnboarding())) return false;
  return preferences.setPreferenceIfAbsent(PREF_HOW_IT_WORKS_SEEN, "true");
}

/**
 * Create onboarding router.
 *
 * `overrides` injects pre-resolved services and is honored for every request —
 * the seam the route tests use. When it is omitted,
 * services are resolved per request instead, so in server mode each request
 * writes to its own household's database rather than to whichever database was
 * wired up at startup.
 */
export function createOnboardingRouter(overrides?: {
  userPreferenceService: UserPreferenceService;
}): Router {
  const router = Router();

  const servicesOf = (req: Request) =>
    overrides ?? {
      userPreferenceService: servicesFor(req).get(
        "userPreferenceService",
      ),
    };

  /** GET /onboarding: the mode choice is gone (#586); an old link lands on Home */
  router.get("/", (_req: Request, res: Response) => {
    res.redirect(HOME_URL);
  });

  /** GET /onboarding/landing - boot target: sends the app to the page chosen in onboarding */
  router.get("/landing", async (req: Request, res: Response) => {
    try {
      if (await shouldShowHowItWorks(req, servicesOf(req).userPreferenceService)) return res.redirect(HOW_IT_WORKS_ONCE_URL);
      const stored = await servicesOf(req).userPreferenceService.getPreference(
        "default_landing_page",
      );
      res.redirect(stored && LANDING_PAGES.includes(stored) ? stored : HOME_URL);
    } catch (error) {
      console.error("Error resolving landing page:", error);
      res.redirect(HOME_URL);
    }
  });

  /** GET /onboarding/skip */
  router.get("/skip", async (req: Request, res: Response) => {
    try {
      // Mark onboarding as complete with default focus
      await servicesOf(req).userPreferenceService.setPreference(
        "onboarding_completed",
        "true",
      );
      await servicesOf(req).userPreferenceService.setPreference(
        "primary_focus",
        "days",
      );
      await servicesOf(req).userPreferenceService.setPreference(
        "default_landing_page",
        HOME_URL,
      );
      await servicesOf(req).userPreferenceService.setPreference(PREF_HOW_IT_WORKS_SEEN, "true");

      res.redirect(HOME_URL);
    } catch (error) {
      console.error("Error skipping onboarding:", error);
      res.status(500).send("Error skipping onboarding");
    }
  });

  /** POST /onboarding/dismiss-guide */
  router.post("/dismiss-guide", async (req: Request, res: Response) => {
    try {
      await servicesOf(req).userPreferenceService.setPreference(
        PREF_ONBOARDING_GUIDE_DISMISSED,
        "true",
      );
      // Return empty string so HTMX outerHTML swap removes the panel
      res.send("");
    } catch (error) {
      console.error("Error dismissing guide:", error);
      res.status(500).send("Error dismissing guide");
    }
  });

  return router;
}
