/** What-if routes (#2466): the page, its what-ifs and their lines, and the effect figures (#2465) */

import express, { Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { householdMonth } from "../core/householdToday";
import { renderWhatIfPage } from "../views/WhatIfView";
import { paramString, queryString } from "../utils/validation";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { MAX_COMPARED_WHAT_IFS } from "../models/WhatIfEffects";
import { whatIfPageUrl } from "../models/WhatIfPage";

const router = express.Router();

function compareIds(value: string | undefined): number[] {
  if (!value) return [];
  const ids = value.split(",").map((part) => {
    if (!/^\d+$/.test(part.trim())) throw new ValidationError("compare must be what-if ids, separated by commas");
    return Number(part);
  });
  if (new Set(ids).size > MAX_COMPARED_WHAT_IFS) throw new ValidationError(`Compare at most ${MAX_COMPARED_WHAT_IFS} what-ifs`);
  return ids;
}

function idOf(req: Request, name = "id"): number {
  const value = paramString(req.params[name]);
  if (!/^\d+$/.test(value)) throw new NotFoundError("What-if");
  return Number(value);
}

/** GET /api/scenarios?compare=1,3&together=1 — the What-if page; no compare shows the first what-if being tried */
router.get("/", async (req: Request, res: Response) => {
  const asked = queryString(req.query.compare);
  const data = await servicesFor(req)
    .get("whatIfPageService")
    .getPage({ compare: asked === undefined ? undefined : compareIds(asked), together: queryString(req.query.together) === "1" });
  res.send(renderWhatIfPage(data));
});

/** GET /api/scenarios/analysis/effects?compare=1,3&together=1 — what each what-if does to the plan (#2465) */
router.get("/analysis/effects", async (req: Request, res: Response) => {
  const effects = await servicesFor(req)
    .get("whatIfEffectService")
    .getEffects({ compare: compareIds(queryString(req.query.compare)), together: queryString(req.query.together) === "1" });
  res.json(effects);
});

/** GET /api/scenarios/:id — the old scenario page now opens What-if comparing it */
router.get("/:id", (req: Request, res: Response, next) => {
  const value = paramString(req.params.id);
  if (!/^\d+$/.test(value)) return next();
  res.redirect(whatIfPageUrl({ compare: [Number(value)], together: false }));
});

/** GET /api/scenarios/:id/with-items */
router.get("/:id/with-items", async (req: Request, res: Response) => {
  const found = await servicesFor(req).get("scenarioService").getScenarioWithItems(idOf(req));
  if (!found) throw new NotFoundError("What-if");
  res.json(found);
});

/** POST /api/scenarios — with optional items, a starter's lines, stored together (#2303); a new what-if is Trying */
router.post("/", async (req: Request, res: Response) => {
  const { name, description, start_month, end_month, items } = req.body;
  if (!name || !start_month) throw new ValidationError("name and start_month are required");
  if (items !== undefined && !Array.isArray(items)) throw new ValidationError("items must be a list");

  const scenario = await servicesFor(req)
    .get("scenarioService")
    .createScenarioWithItems({ name, description, is_active: false, start_month, end_month }, items ?? []);
  res.status(201).json(scenario);
});

/** PUT /api/scenarios/:id — Rename and dates; what it leaves out stays, and its place in the plan changes only through /plan */
router.put("/:id", async (req: Request, res: Response) => {
  const { name, description, start_month, end_month } = req.body;
  if (!name || !start_month) throw new ValidationError("name and start_month are required");
  const scenarios = servicesFor(req).get("scenarioService");
  const id = idOf(req);
  const current = await scenarios.getScenarioById(id);
  if (!current) throw new NotFoundError("What-if");
  const scenario = await scenarios.updateScenario(id, name, description ?? current.description, current.is_active, start_month, end_month || undefined);
  res.json(scenario);
});

/** POST /api/scenarios/plan — Add to plan… and Add both…: the chosen what-ifs count from a month, with one Undo (#2467) */
router.post("/plan", async (req: Request, res: Response) => {
  const { ids, month } = req.body ?? {};
  if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) throw new ValidationError("ids must be what-if ids");
  const change = await servicesFor(req).get("scenarioService").addToPlan(ids, month, await householdMonth(req));
  res.json(change);
});

/** POST /api/scenarios/plan/undo — the notice's Undo of Add to plan or Take out of the plan */
router.post("/plan/undo", async (req: Request, res: Response) => {
  await servicesFor(req).get("scenarioService").undoPlanChange(req.body);
  res.json({ success: true });
});

/** POST /api/scenarios/:id/take-out — Take out of the plan… from a month (#2467) */
router.post("/:id/take-out", async (req: Request, res: Response) => {
  const change = await servicesFor(req).get("scenarioService").takeOutOfPlan(idOf(req), req.body?.month, await householdMonth(req));
  res.json(change);
});

/** POST /api/scenarios/:id/duplicate — a Trying copy with every line */
router.post("/:id/duplicate", async (req: Request, res: Response) => {
  const copy = await servicesFor(req).get("scenarioService").duplicateScenario(idOf(req));
  res.status(201).json(copy);
});

/** DELETE /api/scenarios/:id — kept for the notice's Undo */
router.delete("/:id", async (req: Request, res: Response) => {
  await servicesFor(req).get("scenarioService").removeScenario(idOf(req));
  res.json({ success: true });
});

/** POST /api/scenarios/:id/restore — the Undo of a delete */
router.post("/:id/restore", async (req: Request, res: Response) => {
  await servicesFor(req).get("scenarioService").restoreScenario(idOf(req));
  res.json({ success: true });
});

/** POST /api/scenarios/:id/plan-item-changes — A plan item changes… stops a plan item in the what-if, or starts a change of its amount (#2748) */
router.post("/:id/plan-item-changes", async (req: Request, res: Response) => {
  const { forecast_id, change } = req.body ?? {};
  if (!Number.isInteger(forecast_id)) throw new ValidationError("forecast_id must be a plan item id");
  const result = await servicesFor(req).get("scenarioService").addPlanItemChange(idOf(req), forecast_id, change);
  res.status(201).json(result);
});

/** GET /api/scenarios/:scenarioId/items */
router.get("/:scenarioId/items", async (req: Request, res: Response) => {
  res.json(await servicesFor(req).get("scenarioService").getScenarioItems(idOf(req, "scenarioId")));
});

/** POST /api/scenarios/:scenarioId/items */
router.post("/:scenarioId/items", async (req: Request, res: Response) => {
  const { category, amount, frequency, target_month, notes, title } = req.body;
  if (!category || amount === undefined || !target_month) throw new ValidationError("category, amount, and target_month are required");
  const item = await servicesFor(req)
    .get("scenarioService")
    .createScenarioItem(idOf(req, "scenarioId"), category, parseFloat(amount), frequency || "once", target_month, notes, title);
  res.status(201).json(item);
});

export default router;
