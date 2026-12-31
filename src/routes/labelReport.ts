import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { householdMonth, householdToday } from "../core/householdToday";
import { NotFoundError, ValidationError } from "../errors/AppError";
import { defaultLabelReportRange, LABEL_REPORT_PAGE_ROWS, type LabelReport, type LabelReportRange } from "../models/LabelReport";
import { labelKey } from "../models/Label";
import { checkLabelReportRange } from "../services/LabelReportService";
import { labelReportCsv, labelReportFilename, labelReportPdf, labelReportSheets, type LabelReportFormat } from "../services/labelReportExport";
import { queryString } from "../utils/validation";
import { writeWorkbook } from "../utils/xlsxWorkbook";
import { renderLabelReportPage } from "../views/LabelReportView";
import { transactionsPageRows } from "./transactionsPageRows";

// The Label report (#1143): one label's spent, planned and remaining, and its CSV, Excel and PDF downloads, all made here.
const router = Router();

const CONTENT_TYPES: Record<LabelReportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};

async function yearRange(req: Request): Promise<LabelReportRange> {
  return defaultLabelReportRange((await householdMonth(req)).slice(0, 4));
}

async function rangeFrom(req: Request): Promise<LabelReportRange> {
  const year = await yearRange(req);
  return checkLabelReportRange({ from: queryString(req.query.from) ?? year.from, to: queryString(req.query.to) ?? year.to });
}

interface PageReport {
  range: LabelReportRange;
  label: string | null;
  report: LabelReport | null;
  problem?: string;
}

// The page keeps its picker on a gone label or a bad range, so the person can choose again; exports still refuse.
async function pageReport(req: Request): Promise<PageReport> {
  const label = queryString(req.query.label) ?? null;
  let range: LabelReportRange;
  try {
    range = await rangeFrom(req);
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    const year = await yearRange(req);
    const asTyped = { from: queryString(req.query.from) ?? year.from, to: queryString(req.query.to) ?? year.to };
    return { range: asTyped, label, report: null, problem: error.message };
  }
  if (!label) return { range, label, report: null };
  try {
    const report = await reportFor(req, label, range);
    return { range, label: report.label, report };
  } catch (error) {
    if (!(error instanceof NotFoundError)) throw error;
    return { range, label: null, report: null, problem: `No label named "${label}". Choose one below.` };
  }
}

function reportFor(req: Request, label: string, range: LabelReportRange): Promise<LabelReport> {
  return servicesFor(req).get("labelReportService").report(label, range);
}

router.get("/label-report", async (req: Request, res: Response) => {
  const { range, label, report, problem } = await pageReport(req);
  const labels = (await servicesFor(req).get("labelService").listLabels()).map((label) => label.name);
  const selected = label === null ? null : (labels.find((name) => labelKey(name) === labelKey(label)) ?? null);
  // No status tags: a year of rows would build a reconciliation per month, and the report reads labels, not review state.
  const rows = report ? await transactionsPageRows(req, report.transactions.slice(-LABEL_REPORT_PAGE_ROWS), undefined, new Map()) : [];
  res.send(renderLabelReportPage({ labels, range, selected, report, rows, problem }));
});

function formatOf(value: string): LabelReportFormat {
  if (value === "csv" || value === "xlsx" || value === "pdf") return value;
  throw new NotFoundError("Export format", value);
}

router.get("/label-report/export.:format", async (req: Request, res: Response) => {
  const format = formatOf(String(req.params.format));
  const label = queryString(req.query.label);
  if (!label) throw new ValidationError("Choose a label to export.");
  const report = await reportFor(req, label, await rangeFrom(req));
  res.attachment(labelReportFilename(report.label, report.range, format));
  res.type(CONTENT_TYPES[format]);
  res.set("Cache-Control", "no-store");
  if (format === "csv") {
    res.send(labelReportCsv(report));
    return;
  }
  if (format === "pdf") {
    res.send(labelReportPdf(report, await householdToday(req)));
    return;
  }
  const chunks: Buffer[] = [];
  await writeWorkbook(labelReportSheets(report), async (chunk) => {
    chunks.push(chunk);
  });
  res.send(Buffer.concat(chunks));
});

export default router;
