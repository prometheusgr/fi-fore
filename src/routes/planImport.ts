import { Router, Request, Response, NextFunction } from "express";
import multer from "multer";
import { servicesFor } from "../core/requestServices";
import { deleteCachedCsv, getCachedCsv, setCachedCsv } from "../adapters/csvUploadCache";
import { ValidationError } from "../errors/AppError";
import { success } from "../utils/apiResponse";
import { getCurrentMonth } from "../utils/dateUtils";
import { renderPlanImportPage, renderPlanImportPreview, renderPlanImportResult } from "../views/PlanImportView";

const router = Router();

// A plan sheet is a few hundred rows at most; a megabyte leaves room for wide month-per-column sheets.
const MAX_PLAN_FILE_BYTES = 1024 * 1024;

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PLAN_FILE_BYTES, files: 1 } });

const CACHE_PREFIX = "plan";

function readUpload(req: Request, res: Response, next: NextFunction): void {
  upload.single("file")(req, res, (err: unknown) => {
    if (err instanceof multer.MulterError) {
      next(new ValidationError(err.code === "LIMIT_FILE_SIZE" ? "That file is over 1 MB, far larger than a plan. Check it is the right file." : "Drop in one CSV file."));
      return;
    }
    next(err);
  });
}

const fromFirstRun = (value: unknown): boolean => value === "first-run";

/** The plan import page: drop a CSV, see what it holds (#1039) */
router.get("/forecasts/import", (req: Request, res: Response) => {
  res.send(renderPlanImportPage({ fromFirstRun: fromFirstRun(req.query.from) }));
});

/** Reads the uploaded plan and shows what an import would add; writes nothing */
router.post("/forecasts/import/preview", readUpload, async (req: Request, res: Response) => {
  if (!req.file) throw new ValidationError("Choose a CSV file first.");
  const csv = req.file.buffer.toString("utf8");
  const preview = await servicesFor(req).get("planImportService").preview(csv);
  const sessionId = preview.items.length > 0 ? setCachedCsv(req, csv, CACHE_PREFIX) : null;
  res.send(renderPlanImportPreview(preview, { sessionId, fromFirstRun: fromFirstRun(req.body.from) }));
});

/** Adds the previewed items, all or none */
router.post("/forecasts/import/accept", async (req: Request, res: Response) => {
  const sessionId = String(req.body.sessionId ?? "");
  const csv = getCachedCsv(req, sessionId);
  if (csv === undefined) {
    throw new ValidationError("That upload expired before it was added. Drop the file in again; nothing was saved.");
  }
  // Taken before the write, so a second click on Accept cannot add the same items again.
  deleteCachedCsv(req, sessionId);
  const result = await servicesFor(req).get("planImportService").accept(csv);
  res.send(renderPlanImportResult(result, { fromFirstRun: fromFirstRun(req.body.from), currentMonth: getCurrentMonth() }));
});

function idsFrom(body: unknown): number[] {
  const ids = (body as { ids?: unknown })?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(id) && id > 0)) {
    throw new ValidationError("Undo needs the ids of the plan items the import added.");
  }
  return ids as number[];
}

/** Removes the items one import added */
router.post("/forecasts/import/undo", async (req: Request, res: Response) => {
  const removed = await servicesFor(req).get("planImportService").undo(idsFrom(req.body));
  success(res, { removed });
});

export default router;
