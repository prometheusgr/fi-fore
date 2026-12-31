import { once } from "node:events";
import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { ValidationError } from "../errors/AppError";
import { getCurrentDate, getCurrentMonth } from "../utils/dateUtils";
import { writeWorkbook } from "../utils/xlsxWorkbook";

// Download as Excel (#1302): the household's plan, months, transactions and readings, made on its own machine.
const router = Router();
const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export function workbookFilename(year: number, date: string = getCurrentDate()): string {
  return `fi-fore-${year}-${date}.xlsx`;
}

function exportYearFrom(value: unknown): number {
  if (value === undefined || value === "") return Number(getCurrentMonth().slice(0, 4));
  if (typeof value !== "string" || !/^\d{4}$/.test(value)) throw new ValidationError("Choose a year to export.");
  return Number(value);
}

// Waits out backpressure; a closed download stops the export instead of waiting forever.
async function writeChunk(res: Response, chunk: Buffer): Promise<void> {
  if (res.destroyed) throw new Error("Workbook download closed before it finished.");
  if (res.write(chunk)) return;
  const controller = new AbortController();
  try {
    await Promise.race([
      once(res, "drain", { signal: controller.signal }),
      once(res, "close", { signal: controller.signal }).then(() => {
        throw new Error("Workbook download closed before it finished.");
      }),
    ]);
  } finally {
    controller.abort();
  }
}

router.get("/export/workbook", async (req: Request, res: Response) => {
  const year = exportYearFrom(req.query.year);
  const sheets = await servicesFor(req).get("workbookExportService").buildWorkbook(year);
  res.type(XLSX_TYPE);
  res.attachment(workbookFilename(year));
  res.set("Cache-Control", "no-store");
  await writeWorkbook(sheets, (chunk) => writeChunk(res, chunk));
  res.end();
});

export default router;
