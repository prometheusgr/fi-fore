import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { success } from "../utils/apiResponse";
import { ValidationError } from "../errors/AppError";
import { paramString } from "../utils/validation";

const router = Router();

/** Undo a file import: its rows go, rows touched since stay (#1114). */
router.post("/import-batches/:id/undo", async (req: Request, res: Response) => {
  const batchId = Number(paramString(req.params.id));
  if (!Number.isInteger(batchId) || batchId < 1) throw new ValidationError("Invalid import id");
  success(res, await servicesFor(req).get("importBatchService").undo(batchId));
});

export default router;
