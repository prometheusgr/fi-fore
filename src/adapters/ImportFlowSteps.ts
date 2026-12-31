import type { Request } from "express";
import path from "path";
import { servicesFor } from "../core/requestServices";
import { setCachedCsv, type CachedCsvFile } from "./csvUploadCache";
import { AccountType, type Account } from "../models/Account";
import type { PendingImportAccounts } from "../models/AccountMatch";
import type { CsvColumnMapping, DetectedMapping } from "../models/CsvColumnMapping";
import type { ImportRoute } from "../models/AccountUpdate";
import {
  type AccountMatchChoice,
  type AccountRoutedMapping,
  type CsvImportService,
  routeToSelectedAccount,
  splitAccountChoices,
  withoutValues,
} from "../services/CsvImportService";
import { suggestAccountMatches } from "../services/accountMatchSuggestions";
import {
  type ColumnLayout,
  NEW_ACCOUNT_CHOICE,
  describeColumns,
  rolesFromMapping,
  renderAccountMatchStep,
  renderAccountStep,
  renderColumnsStep,
  renderFileKeptStep,
} from "../views/CsvMappingView";
import { renderImportCheck } from "../views/import/ImportRowsStep";
import { type FolderPlace, type ImportFlow, type ImportStep, askedThrough, parseImportStep } from "../views/import/ImportSteps";
import { type FolderFileCheck, type FolderImport, renderFolderCheck } from "../views/import/FolderImportView";
import { getCachedFolder } from "./folderImportCache";
import { ValidationError } from "../errors/AppError";

/** The cached file a flow is on, with the key it is cached under */
export type FlowFile = CachedCsvFile & { sessionId: string };

export const FOLDER_EXPIRED_MESSAGE = "This folder is no longer open. Scan it again.";
const PREVIEW_FAILED = "Couldn't read the file with these columns. Change them below.";
const CHOOSE_ACCOUNT = "Choose an account, or name a new one.";

function importService(req: Request): CsvImportService {
  return servicesFor(req).get("csvImportService");
}

function mappingService(req: Request) {
  return servicesFor(req).get("csvMappingService");
}

function isStandalone(req: Request): boolean {
  return req.body?.standalone === "true";
}

/** The flow's own values, posted back by every step (ImportSteps' flowVals) */
export function postedFlow(req: Request): ImportFlow {
  const body = req.body ?? {};
  const asked = String(body.flowAsked ?? "file").split(",").map(parseImportStep).filter((step): step is ImportStep => step !== undefined);
  const accountId = parseInt(String(body.flowAccount ?? ""), 10);
  const historyAccountId = parseInt(String(body.flowHistory ?? ""), 10);
  const folder = postedFolderPlace(body);
  return {
    sessionId: String(body.flowSession ?? body.csvSessionId ?? ""),
    filename: String(body.flowFile ?? ""),
    accountId: accountId > 0 ? accountId : undefined,
    historyAccountId: historyAccountId > 0 ? historyAccountId : undefined,
    asked: asked.length > 0 ? asked : ["file"],
    ...(folder ? { folder } : {}),
  };
}

function postedFolderPlace(body: Record<string, unknown>): FolderPlace | undefined {
  const id = String(body.flowFolder ?? "");
  const index = parseInt(String(body.flowFolderIndex ?? ""), 10);
  const count = parseInt(String(body.flowFolderCount ?? ""), 10);
  if (!id || !(index >= 0) || !(count > index)) return undefined;
  return { id, index, count };
}

/** The scanned folder a request names; one the cache let go asks for the folder again */
export function postedFolder(req: Request, id: string): FolderImport {
  const folder = id ? getCachedFolder(req, id) : undefined;
  if (!folder) throw new ValidationError(FOLDER_EXPIRED_MESSAGE);
  return folder;
}

/** A folder's file as a step's file: its content stays with the folder, not the single-file cache */
export function folderFlowFile(req: Request, place: FolderPlace): FlowFile {
  const file = postedFolder(req, place.id).files[place.index];
  if (!file?.content) throw new ValidationError(FOLDER_EXPIRED_MESSAGE);
  return { content: file.content, route: "upload", sessionId: `${place.id}:${place.index}` };
}

function folderFileFlow(id: string, folder: FolderImport, index: number): ImportFlow {
  return {
    sessionId: `${id}:${index}`,
    filename: folder.files[index].filename,
    asked: ["file"],
    folder: { id, index, count: folder.files.length },
  };
}

/** The folder's next waiting file through its steps; with none left, the folder's check (#2476) */
export async function renderFolderNext(req: Request, id: string): Promise<string> {
  const folder = postedFolder(req, id);
  const index = folder.files.findIndex((file) => file.state === "waiting");
  if (index < 0) {
    return renderFolderCheck({ folderId: id, folderName: path.basename(folder.folderPath), files: folder.files });
  }
  const flow = folderFileFlow(id, folder, index);
  return renderNextStep(req, folderFlowFile(req, flow.folder!), flow);
}

/** A folder file the user leaves out; the folder goes on with the next */
export async function renderFolderSkipped(req: Request, place: FolderPlace): Promise<string> {
  const file = postedFolder(req, place.id).files[place.index];
  if (file) {
    file.state = "skipped";
    delete file.check;
  }
  return renderFolderNext(req, place.id);
}

function recordFolderCheck(req: Request, place: FolderPlace, check: FolderFileCheck): Promise<string> {
  const file = postedFolder(req, place.id).files[place.index];
  if (!file) throw new ValidationError(FOLDER_EXPIRED_MESSAGE);
  file.state = "checked";
  file.check = check;
  return renderFolderNext(req, place.id);
}

/** The Add older history target holds only while the flow's account is that one (#1148) */
function historyAccountName(flow: ImportFlow, known: Known): string | undefined {
  return historyFor(flow) ? known.account?.name : undefined;
}

function historyFor(flow: ImportFlow): number | undefined {
  return flow.historyAccountId && flow.historyAccountId === flow.accountId ? flow.historyAccountId : undefined;
}

/** What a step can know about the file before asking anything */
interface Known {
  detected: DetectedMapping;
  account: Account | null;
  saved: CsvColumnMapping | null;
}

async function savedFitting(req: Request, file: FlowFile, detected: DetectedMapping, account: Account | null): Promise<CsvColumnMapping | null> {
  const mappings = mappingService(req);
  const own = account ? await mappings.getMappingForAccount(account.id) : null;
  const found = own ?? (await mappings.findMultiAccountMapping(file.content));
  return found && importService(req).mappingFitsFile(file.content, found, detected) ? found : null;
}

async function accountById(req: Request, accountId: number | undefined): Promise<Account | null> {
  if (!accountId) return null;
  return servicesFor(req).get("accountService").getAccountById(accountId);
}

async function knownAbout(req: Request, file: FlowFile, flow: ImportFlow): Promise<Known> {
  const detected = mappingService(req).detectMapping(file.content);
  const account = await accountById(req, flow.accountId);
  return { detected, account, saved: await savedFitting(req, file, detected, account) };
}

function hasAccountColumn(detected: DetectedMapping): boolean {
  return detected.columns.some((c) => c.role === "account");
}

/** Step 1 → the first step fi-fore can't answer itself; a known bank file goes straight to Rows */
export async function renderNextStep(req: Request, file: FlowFile, flow: ImportFlow): Promise<string> {
  let known = await knownAbout(req, file, flow);
  if (!known.account && !known.saved && !hasAccountColumn(known.detected)) {
    const recognized = await importService(req).recognizeAccount(file.content);
    if (!recognized) return accountStep(req, flow, ["file"]);
    flow = { ...flow, accountId: recognized };
    known = await knownAbout(req, file, flow);
  }
  return stepsFromColumns(req, file, flow, known);
}

async function stepsFromColumns(req: Request, file: FlowFile, flow: ImportFlow, known: Known): Promise<string> {
  const answered: ImportStep[] = known.account ? ["file", "accounts"] : ["file"];
  if (known.saved) return rowsOrMatch(req, file, flow, known, known.saved, answered);
  if (!known.detected.confident) return columnsStep(req, file, flow, known, answered);
  const detection = mappingService(req).mappingFromDetection(known.detected);
  // Kept for an account with no layout yet, so its next file skips Accounts and Columns; a layout it has is never replaced unasked.
  if (known.account && detection.account_column == null && !(await mappingService(req).getMappingForAccount(known.account.id))) {
    const { account_column: _account, ...layout } = detection;
    await importService(req).saveAccountMapping(known.account.id, layout);
    const saved = await mappingService(req).getMappingForAccount(known.account.id);
    return rowsOrMatch(req, file, flow, { ...known, saved }, saved ?? detection, answered);
  }
  return rowsOrMatch(req, file, flow, known, detection, answered);
}

function savedForWords(known: Known, mapping: AccountRoutedMapping | CsvColumnMapping): string | undefined {
  if (!known.saved) return undefined;
  if (mapping.account_column != null) return "files with these accounts";
  return known.account?.name;
}

async function rowsOrMatch(
  req: Request,
  file: FlowFile,
  flow: ImportFlow,
  known: Known,
  mapping: AccountRoutedMapping | CsvColumnMapping,
  answered: ImportStep[],
  pending?: PendingImportAccounts,
): Promise<string> {
  const done: ImportStep[] = [...answered, "columns"];
  try {
    if (mapping.account_column == null) {
      if (!known.account) return accountStep(req, flow, done);
      const mapped = await importService(req).previewForAccount(file.content, mapping, { id: known.account.id, name: known.account.name });
      return rowsStep(req, flow, file.route, mapped, [...new Set<ImportStep>([...answered, "accounts", "columns"])], describeColumns(mapping, known.detected.headerRow, savedForWords(known, mapping)), historyAccountName(flow, known));
    }
    const values = mappingService(req).extractAccountValues(file.content, mapping);
    const adding = pending ? { ...pending, accounts: pending.accounts.filter((a) => values.includes(a.value)) } : undefined;
    const newValues = adding?.accounts.map((a) => a.value) ?? [];
    const kept = withoutValues(mapping.account_value_matches ?? {}, newValues);
    const matches = newValues.length > 0 ? kept : routeToSelectedAccount(values, kept, known.account?.id);
    const mapped = await importService(req).previewAcrossAccounts(file.content, { ...mapping, account_value_matches: matches }, newValues);
    if (mapped.unmatched.length > 0) {
      return accountMatchStep(req, file, flow, mapping, values, kept, mapped.accounts, done);
    }
    const columnsLine = describeColumns(mapping, known.detected.headerRow, savedForWords(known, mapping));
    return rowsStep(req, flow, file.route, mapped, [...done, "accounts"], columnsLine, historyAccountName(flow, known), adding);
  } catch (err) {
    console.error("Import check failed:", err);
    return columnsStep(req, file, flow, known, answered, PREVIEW_FAILED);
  }
}

async function rowsStep(
  req: Request,
  flow: ImportFlow,
  route: ImportRoute | null,
  mapped: Awaited<ReturnType<CsvImportService["previewForAccount"]>>,
  answered: ImportStep[],
  columnsLine: string,
  historyAccount?: string,
  pending?: PendingImportAccounts,
): Promise<string> {
  const adding = pending && pending.accounts.length > 0 ? pending : undefined;
  if (flow.folder) {
    return recordFolderCheck(req, flow.folder, {
      flow: askedThrough(flow, "rows"),
      answered,
      summary: mapped.preview.summary,
      transactions: mapped.preview.transactions,
      columnsLine,
      accountIds: mapped.accountIds,
      standardCsv: mapped.standardCsv,
      route,
      ...(adding ? { pending: adding } : {}),
    });
  }
  return renderImportCheck({
    flow: askedThrough(flow, "rows"),
    answered,
    summary: mapped.preview.summary,
    transactions: mapped.preview.transactions,
    sessionId: setCachedCsv(req, mapped.standardCsv, "transformed", route, adding),
    accountIds: mapped.accountIds,
    columnsLine,
    standalone: isStandalone(req),
    historyAccount,
  });
}

async function accountStep(req: Request, flow: ImportFlow, answered: ImportStep[], error?: string): Promise<string> {
  const accounts = await servicesFor(req).get("accountService").getAllAccounts();
  return renderAccountStep({ flow: askedThrough(flow, "accounts"), answered, accounts, selectedId: flow.accountId, error });
}

async function accountMatchStep(
  req: Request,
  file: FlowFile,
  flow: ImportFlow,
  mapping: AccountRoutedMapping | CsvColumnMapping,
  values: string[],
  matches: Record<string, number>,
  accounts: Account[],
  answered: ImportStep[],
): Promise<string> {
  const mappingId = "id" in mapping ? (mapping as CsvColumnMapping).id : undefined;
  const remembered = mappingId && Object.keys(mapping.account_value_matches ?? {}).length > 0 ? mappingId : undefined;
  return renderAccountMatchStep({
    flow: askedThrough(flow, "accounts"),
    answered,
    values: suggestAccountMatches(values, matches, accounts),
    accounts,
    mappingFields: mappingFormFields(mapping, file.sessionId, { mappingId, accountId: flow.accountId, historyAccountId: historyFor(flow) }),
    rememberedMappingId: remembered,
  });
}

async function columnsStep(
  req: Request,
  file: FlowFile,
  flow: ImportFlow,
  known: Known,
  answered: ImportStep[],
  error?: string,
): Promise<string> {
  const layout: ColumnLayout | undefined =
    known.saved ?? (known.detected.confident ? mappingService(req).mappingFromDetection(known.detected) : undefined);
  return renderColumnsStep({
    flow: askedThrough(flow, "columns"),
    answered: answered.filter((step) => step !== "columns"),
    detected: known.detected,
    accountId: known.account?.id ?? 0,
    accountName: known.account?.name ?? "",
    layout,
    savedMappingId: known.saved?.id,
    error,
  });
}

/** Back, Change and Next on step 1: the step asked for, with the file kept */
export async function renderStepTo(req: Request, file: FlowFile, flow: ImportFlow, to: string): Promise<string> {
  if (to === "file") return renderFileKeptStep({ ...flow, asked: ["file"] });
  if (to === "resume") return renderNextStep(req, file, { ...flow, asked: ["file"] });
  if (to === "next") return chooseAccount(req, file, flow);
  const known = await knownAbout(req, file, flow);
  const answered: ImportStep[] = ["file", ...(known.account ? (["accounts"] as ImportStep[]) : []), ...(known.saved || known.detected.confident ? (["columns"] as ImportStep[]) : [])];
  if (to === "columns") return columnsStep(req, file, flow, known, answered);
  const layout = known.saved ?? (known.detected.confident ? mappingService(req).mappingFromDetection(known.detected) : null);
  if (layout?.account_column != null) {
    const values = mappingService(req).extractAccountValues(file.content, layout);
    const accounts = await servicesFor(req).get("accountService").getAllAccounts();
    return accountMatchStep(req, file, flow, layout, values, layout.account_value_matches ?? {}, accounts, answered);
  }
  return accountStep(req, flow, answered);
}

/** The Accounts step's answer: an account of yours, or a new one named there */
async function chooseAccount(req: Request, file: FlowFile, flow: ImportFlow): Promise<string> {
  const choice = String(req.body.accountId ?? "");
  const newName = String(req.body.newAccountName ?? "").trim();
  let accountId = parseInt(choice, 10) || 0;
  if (!accountId && (choice === NEW_ACCOUNT_CHOICE || choice === "") && newName) {
    const type = String(req.body.newAccountType ?? "") as AccountType;
    if (!Object.values(AccountType).includes(type)) return accountStep(req, flow, ["file"], "Choose the new account's type.");
    accountId = await importService(req).createOrFindAccount(newName, type);
  }
  if (!accountId) return accountStep(req, flow, ["file"], CHOOSE_ACCOUNT);
  return renderNextStep(req, file, { ...askedThrough(flow, "accounts"), accountId });
}

/** Forget the accounts a kept layout remembered, then ask again with fresh suggestions (#2474) */
export async function renderMatchesForgotten(req: Request, file: FlowFile, flow: ImportFlow, mappingId: number): Promise<string> {
  const mapping = await importService(req).forgetAccountMatches(mappingId);
  if (!mapping) return renderStepTo(req, file, flow, "accounts");
  const values = mappingService(req).extractAccountValues(file.content, mapping);
  const accounts = await servicesFor(req).get("accountService").getAllAccounts();
  return accountMatchStep(req, file, flow, mapping, values, {}, accounts, flow.accountId ? ["file", "accounts", "columns"] : ["file", "columns"]);
}

/** Forget a layout fi-fore kept, then pick the columns again */
export async function renderForgotten(req: Request, file: FlowFile, flow: ImportFlow, mappingId: number): Promise<string> {
  if (mappingId > 0) await mappingService(req).deleteMapping(mappingId);
  const known = await knownAbout(req, file, flow);
  return columnsStep(req, file, flow, { ...known, saved: null }, known.account ? ["file", "accounts"] : ["file"]);
}

/** The Columns step's (or a match's) `role_<i>` choices and options as a mapping; the account column stays null without one. */
export function postedMappingConfig(req: Request): Omit<AccountRoutedMapping, "account_value_matches"> {
  const config: Omit<AccountRoutedMapping, "account_value_matches"> = {
    date_column: 0,
    date_format: req.body.dateFormat,
    description_columns: [],
    amount_column: null,
    debit_column: null,
    credit_column: null,
    type_indicator_column: null,
    invert_sign: req.body.invertSign === "on",
    category_column: null,
    balance_column: null,
    skip_header_rows: postedSkipHeaderRows(req),
    account_column: null,
  };
  const singleColumnRoles: Record<string, keyof typeof config> = {
    date: "date_column",
    amount: "amount_column",
    debit: "debit_column",
    credit: "credit_column",
    type_indicator: "type_indicator_column",
    category: "category_column",
    balance: "balance_column",
    account: "account_column",
  };
  const columnCount = parseInt(req.body.columnCount, 10);
  for (let i = 0; i < columnCount; i++) {
    const role = req.body[`role_${i}`];
    if (role === "description") config.description_columns.push(i);
    else if (typeof role === "string" && Object.hasOwn(singleColumnRoles, role)) {
      Object.assign(config, { [singleColumnRoles[role]]: i });
    }
  }
  return config;
}

function postedSkipHeaderRows(req: Request): number {
  const raw = req.body?.skip_header_rows ?? req.body?.skipHeaderRows;
  if (raw === undefined || raw === null || raw === "") return 1;
  const parsed = parseInt(String(raw), 10);
  return !Number.isNaN(parsed) && parsed >= 0 ? parsed : 1;
}

/** The account-match step's value/choice pairs. */
function postedAccountMatches(req: Request): AccountMatchChoice[] {
  const choices: AccountMatchChoice[] = [];
  const count = parseInt(req.body.accountValueCount, 10) || 0;
  for (let i = 0; i < count; i++) {
    const rawValue = req.body[`accountValue_${i}`];
    const choice = String(req.body[`accountMatch_${i}`] ?? "");
    if (rawValue === undefined || !choice) continue;
    choices.push({ value: String(rawValue).trim(), choice });
  }
  return choices;
}

// The match form asks whether to keep its matches; the Columns form, which has no such box, always keeps them.
function keepsMatches(req: Request): boolean {
  return req.body.accountValueCount === undefined || req.body.rememberMatches === "on";
}

/** The Accounts match's (or Columns') answer for a file with an Account column; new accounts wait for Import (#2474) */
async function appliedAccountMatches(req: Request, file: FlowFile, flow: ImportFlow, config: AccountRoutedMapping, known: Known): Promise<string> {
  const { matches, pending } = splitAccountChoices(postedAccountMatches(req));
  if (!keepsMatches(req)) {
    const mapping = { ...config, account_value_matches: matches };
    return rowsOrMatch(req, file, flow, { ...known, saved: null }, mapping, ["file"], { accounts: pending });
  }
  const { mapping, mappingId } = await importService(req).saveMultiAccountMapping(file.content, config, {
    mappingId: parseInt(req.body.mappingId, 10) || undefined,
    submitted: matches,
    accountId: flow.accountId,
    released: pending.map((account) => account.value),
  });
  const saved = mappingId ? await mappingService(req).getMappingById(mappingId) : null;
  return rowsOrMatch(req, file, flow, { ...known, saved }, saved ?? mapping, ["file"], { accounts: pending, mappingId });
}

/** Columns' Next, or the Accounts match's: save what was chosen, then the check */
export async function renderAppliedColumns(req: Request, file: FlowFile, flow: ImportFlow): Promise<string> {
  const accountId = parseInt(req.body.accountId, 10) || flow.accountId || 0;
  const current = { ...flow, accountId: accountId || undefined };
  const { account_column: accountColumn, ...layout } = postedMappingConfig(req);
  const detected = mappingService(req).detectMapping(file.content);
  const account = await accountById(req, accountId);

  if (accountColumn !== null) {
    return appliedAccountMatches(req, file, current, { ...layout, account_column: accountColumn }, { detected, account, saved: null });
  }

  if (!account) return accountStep(req, current, ["file", "columns"], CHOOSE_ACCOUNT);
  await importService(req).saveAccountMapping(account.id, layout);
  const saved = await mappingService(req).getMappingForAccount(account.id);
  return rowsOrMatch(req, file, current, { detected, account, saved }, saved ?? layout, ["file", "accounts"]);
}

/** The apply-mapping form fields that reproduce this mapping, for the account-match step. */
export function mappingFormFields(
  mapping: AccountRoutedMapping | CsvColumnMapping,
  csvSessionId: string,
  form: { mappingId?: number; accountId?: number; historyAccountId?: number },
): Record<string, string> {
  const roles = rolesFromMapping(mapping);
  const fields: Record<string, string> = {
    csvSessionId,
    columnCount: String(Math.max(...roles.keys()) + 1),
    dateFormat: mapping.date_format,
    skipHeaderRows: String(mapping.skip_header_rows),
  };
  for (const [index, role] of roles) fields[`role_${index}`] = role;
  if (mapping.invert_sign) fields.invertSign = "on";
  if (form.mappingId) fields.mappingId = String(form.mappingId);
  if (form.accountId) fields.accountId = String(form.accountId);
  if (form.historyAccountId) fields.historyAccountId = String(form.historyAccountId);
  return fields;
}
