import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { success } from "../utils/apiResponse";
import { parseIdParam, rateFrom } from "../utils/validation";

/** What the household owns (#2501): add, edit in place, remove; Undo puts a removed thing back through add */
const router = Router();

router.post("/owned-assets", async (req: Request, res: Response) => {
  const id = await servicesFor(req).get("ownedAssetService").create(req.body ?? {});
  success(res, { id }, 201);
});

router.put("/owned-assets/:id", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "owned thing ID");
  await servicesFor(req).get("ownedAssetService").update(id, req.body ?? {});
  success(res, { id });
});

/** A thing's own rate, % a year, negative a loss; blank hands it back to its kind's default (#2611) */
router.put("/owned-assets/:id/growth-rate", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "owned thing ID");
  await servicesFor(req).get("ownedAssetService").setGrowthRate(id, rateFrom(req.body?.growth_rate, { signed: true }));
  success(res, { id });
});

router.delete("/owned-assets/:id", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "owned thing ID");
  await servicesFor(req).get("ownedAssetService").remove(id);
  success(res, { id });
});

export default router;
