import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import { paramString } from "../utils/validation";
import { renderLabelSetupPage } from "../views/LabelSetupView";

const router = Router();

function idParam(req: Request, what: string): number {
  const id = Number.parseInt(paramString(req.params.id));
  if (Number.isNaN(id)) throw new ValidationError(`Invalid ${what} ID`);
  return id;
}

/** A list of names, or null to drop the transaction's own set. */
function labelsBody(req: Request, allowNull: boolean): unknown[] | null {
  const { labels } = req.body ?? {};
  if (labels === null && allowNull) return null;
  if (!Array.isArray(labels)) throw new ValidationError("labels must be a list of names");
  return labels;
}

/** Every label with how many items use it; the editors' autocomplete reads it. */
router.get("/labels", async (req: Request, res: Response) => {
  success(res, { labels: await servicesFor(req).get("labelService").listLabels() });
});

/** Setup › Labels (#2139): the page that renames and deletes. */
router.get("/label-setup", async (req: Request, res: Response) => {
  res.send(renderLabelSetupPage(await servicesFor(req).get("labelService").listLabels()));
});

/** One label added to or removed from many transactions or plan items at once (#2288). */
router.post("/labels/bulk", async (req: Request, res: Response) => {
  const { kind, ids, action, label } = req.body ?? {};
  const service = servicesFor(req).get("labelService");
  if (action !== "add" && action !== "remove") throw new ValidationError("action must be add or remove");
  success(res, await (action === "add" ? service.bulkAddLabel(kind, ids, label) : service.bulkRemoveLabel(kind, ids, label)));
});

router.post("/labels/bulk/restore", async (req: Request, res: Response) => {
  await servicesFor(req).get("labelService").restoreLabels(req.body?.kind, req.body?.previous);
  success(res, { message: "Labels restored" });
});

router.patch("/labels/:id", async (req: Request, res: Response) => {
  await servicesFor(req).get("labelService").renameLabel(idParam(req, "label"), req.body?.name);
  success(res, { message: "Label renamed" });
});

router.delete("/labels/:id", async (req: Request, res: Response) => {
  await servicesFor(req).get("labelService").deleteLabel(idParam(req, "label"));
  success(res, { message: "Label deleted" });
});

router.get("/transactions/:id/labels", async (req: Request, res: Response) => {
  success(res, await servicesFor(req).get("labelService").getTransactionLabels(idParam(req, "transaction")));
});

router.put("/transactions/:id/labels", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("labelService");
  success(res, await service.setTransactionLabels(idParam(req, "transaction"), labelsBody(req, true)));
});

router.get("/forecast/items/:id/labels", async (req: Request, res: Response) => {
  success(res, { labels: await servicesFor(req).get("labelService").getForecastLabels(idParam(req, "forecast item")) });
});

export default router;
