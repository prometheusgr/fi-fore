import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { ValidationError } from "../errors/AppError";
import { success } from "../utils/apiResponse";
import { renderUnplannedRecurringLine } from "../views/components/UnplannedRecurringLine";
import { householdMonth } from "../core/householdToday";
import { PLAN_HISTORY_URL } from "../views/ForecastsView";

const router = Router();

// A key is account, direction and merchant; a bank description stays far below this.
const MAX_KEY_LENGTH = 500;

const isKey = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= MAX_KEY_LENGTH;

function keysFrom(body: unknown): string[] {
  const raw = (body as { keys?: unknown })?.keys;
  const keys = Array.isArray(raw) ? raw : [raw];
  if (!keys.every(isKey) || keys.length === 0) throw new ValidationError("Pick a recurring item first.");
  return keys;
}

function keyFrom(body: unknown): string {
  const key = (body as { key?: unknown })?.key;
  if (!isKey(key)) throw new ValidationError("Restore needs the recurring item it brings back.");
  return key;
}

function idsFrom(body: unknown): number[] {
  const ids = (body as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    throw new ValidationError("Undo needs the ids of the plan items that were added.");
  }
  return ids as number[];
}

const serviceFor = (req: Request) => servicesFor(req).get("recurringProposalService");

// Add and Dismiss land back on the Plan items page they came from, never anywhere else.
function returnUrl(body: unknown): string {
  const back = (body as { return?: unknown })?.return;
  if (back === undefined || back === "") return PLAN_HISTORY_URL;
  if (typeof back !== "string" || !/^\/api\/forecasts(\?|$)/.test(back)) throw new ValidationError("Add and Dismiss return to Plan items only.");
  return back;
}

function withParams(url: string, params: Record<string, string>): string {
  const query = new URLSearchParams(params).toString();
  return `${url}${url.includes("?") ? "&" : "?"}${query}`;
}

/** The Recurring page became Plan items' From your history (#2462) */
router.get("/forecasts/recurring", (_req: Request, res: Response) => {
  res.redirect(303, PLAN_HISTORY_URL);
});

/** The Days reading of recurring charges no plan item covers (#1469); empty when there is nothing worth saying */
router.get("/forecasts/recurring/unplanned", async (req: Request, res: Response) => {
  res.send(renderUnplannedRecurringLine(await serviceFor(req).unplannedReading(await householdMonth(req))));
});

/** Adds the posted proposals to the plan, all or none */
router.post("/forecasts/recurring/accept", async (req: Request, res: Response) => {
  const back = returnUrl(req.body);
  const { createdIds } = await serviceFor(req).accept(keysFrom(req.body), await householdMonth(req));
  res.redirect(303, withParams(back, { added: createdIds.join(",") }));
});

/** Keeps a proposal out of the list from now on */
router.post("/forecasts/recurring/dismiss", async (req: Request, res: Response) => {
  const back = returnUrl(req.body);
  const service = serviceFor(req);
  const [key] = keysFrom(req.body);
  const label = (await service.proposals(await householdMonth(req))).find((p) => p.key === key)?.label ?? key;
  await service.dismiss(key);
  res.redirect(303, withParams(back, { dismissed: key, dismissedLabel: label }));
});

/** Removes the plan items one Add put in */
router.post("/forecasts/recurring/undo", async (req: Request, res: Response) => {
  success(res, { removed: await serviceFor(req).undo(idsFrom(req.body)) });
});

/** Brings a dismissed proposal back */
router.post("/forecasts/recurring/restore", async (req: Request, res: Response) => {
  await serviceFor(req).restore(keyFrom(req.body));
  success(res, { restored: true });
});

export default router;
