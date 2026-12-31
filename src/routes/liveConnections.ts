import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { BankLiveConnectionService, ProviderLink } from "../services/BankLiveConnectionService";
import { SimpleFinSyncResult, SimpleFinSyncService } from "../services/SimpleFinSyncService";
import type { BalanceCheck } from "../models/BankBalance";
import { parseIdParam } from "../utils/validation";
import { AppError, ConflictError, ValidationError } from "../errors/AppError";
import { escapeHtml } from "../views/BaseView";
import { renderFirstRunSynced } from "./firstRun";
import {
  generateLiveConnectionsView,
  generateLiveConnectionsContent,
  generateSimpleFinMapping,
  LiveConnectionsState,
  NEW_ACCOUNT_OPTION,
  generateConnectError,
} from "../views/LiveConnectionsView";

const CONNECT_FAILED = "Couldn't connect SimpleFIN. Try again.";

function sendError(res: Response, err: unknown, fallbackMessage: string): void {
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  const message = err instanceof AppError ? err.message : fallbackMessage;
  res.status(statusCode).send(`<div class="alert alert-error">${escapeHtml(message)}</div>`);
}

// On the Import hub a failed connect also offers manual add (#1294); first run keeps its own CSV way out.
function sendConnectError(req: Request, res: Response, err: unknown): void {
  const surface = surfaceFor(req);
  if (surface.surface !== "import") {
    sendError(res, err, CONNECT_FAILED);
    return;
  }
  const statusCode = err instanceof AppError ? err.statusCode : 500;
  const message = err instanceof AppError ? err.message : CONNECT_FAILED;
  res.status(statusCode).send(generateConnectError(message, surface.standalone === true));
}

// SimpleFIN routes log only the name: an unexpected error's message may quote the setup token or Access URL.
function logError(context: string, err: unknown): void {
  console.error(context, err instanceof Error ? err.name : typeof err);
}

function connectionServiceFor(req: Request): BankLiveConnectionService {
  return servicesFor(req).get(
    "bankLiveConnectionService",
  );
}

function simpleFinFor(req: Request): SimpleFinSyncService {
  return servicesFor(req).get("simpleFinSyncService");
}

/** The Import hub (#735) and first run (#795) tag their requests (hx-vals), so answers render as their panel. */
function surfaceFor(req: Request): Pick<LiveConnectionsState, "surface" | "standalone"> {
  const params = { ...req.query, ...req.body };
  if (params.surface === "first-run") return { surface: "first-run" };
  if (params.surface !== "import") return {};
  return { surface: "import", standalone: params.standalone === "true" };
}

/** The check is advisory: if it can't be worked out, the page renders without it. */
async function balanceChecksFor(req: Request): Promise<Record<number, BalanceCheck>> {
  try {
    return await servicesFor(req).get("bankBalanceService").getChecks();
  } catch (err) {
    logError("Bank balance check error:", err);
    return {};
  }
}

// Advisory like the import's (#2158): a failed count leaves the line out, never the sync's result.
async function recurringCountFor(req: Request, result: SimpleFinSyncResult): Promise<number> {
  if (!result.accounts.some((account) => account.imported > 0)) return 0;
  try {
    return (await servicesFor(req).get("recurringProposalService").proposals()).length;
  } catch (err) {
    logError("Counting recurring proposals failed (non-fatal):", err);
    return 0;
  }
}

async function stateFor(
  req: Request,
  extra: Pick<LiveConnectionsState, "syncResult" | "errorMessage" | "recurringCount"> = {},
): Promise<LiveConnectionsState> {
  const [connected, connections, balanceChecks, historyRanges, usage, unlinkedCount] = await Promise.all([
    simpleFinFor(req).isConnectedOrLinked(),
    connectionServiceFor(req).getAll(),
    balanceChecksFor(req),
    servicesFor(req).get("transactionService").getHistoryRanges(),
    simpleFinFor(req).getUsage(),
    simpleFinFor(req).getUnlinkedCount(),
  ]);
  const sample = req.isSampleHousehold === true;
  return { connected, connections, balanceChecks, historyRanges, usage, unlinkedCount, sample, ...surfaceFor(req), ...extra };
}

// The sample household's links are seeded and it has no token: changing them would break the sample for everyone who opens it.
function refuseInSample(req: Request): void {
  if (req.isSampleHousehold) throw new ConflictError("Leave the sample household to change its SimpleFIN connection");
}

async function renderMapping(req: Request): Promise<string> {
  const accounts = await servicesFor(req).get("accountService").getAllAccounts();
  return generateSimpleFinMapping(
    await simpleFinFor(req).buildMapping(accounts),
    surfaceFor(req).surface === "first-run" ? "first-run" : undefined,
    surfaceFor(req).standalone === true,
  );
}

async function renderSynced(req: Request, result: SimpleFinSyncResult): Promise<string> {
  if (surfaceFor(req).surface === "first-run") return renderFirstRunSynced(req, result);
  return generateLiveConnectionsContent(await stateFor(req, { syncResult: result, recurringCount: await recurringCountFor(req, result) }));
}

// The body parser turns more than 20 repeated keys into an index-keyed object instead of an array.
function formList(value: unknown): string[] {
  if (value === undefined) return [];
  if (Array.isArray(value)) return value.map(String);
  return typeof value === "object" && value !== null ? Object.values(value).map(String) : [String(value)];
}

/** One link per mapped row; a row whose account is blank was skipped, one whose account is "new" creates it. */
function parseMapping(body: Record<string, unknown>): { links: ProviderLink[]; shown: string[] } {
  const shown = formList(body.external_id);
  const accountIds = formList(body.account_id);
  const names = formList(body.new_name);
  const types = formList(body.new_type);
  const institutions = formList(body.institution);
  const newFieldsMissing =
    accountIds.includes(NEW_ACCOUNT_OPTION) && [names, types, institutions].some((list) => list.length !== shown.length);
  if (accountIds.length !== shown.length || newFieldsMissing) {
    throw new ValidationError("The account mapping was incomplete. Choose Manage accounts and try again.");
  }
  const links = shown.flatMap((externalAccountId, i): ProviderLink[] => {
    if (accountIds[i] === "") return [];
    if (accountIds[i] === NEW_ACCOUNT_OPTION) {
      return [{ externalAccountId, newAccount: { name: names[i], accountType: types[i], bankName: institutions[i] || null } }];
    }
    return [{ externalAccountId, accountId: parseIdParam(accountIds[i], "account") }];
  });
  return { links, shown };
}

const router = Router();

// Add account's way in once connected (#1294): the page opens on the mapping, or says why it couldn't.
async function renderManageAccounts(req: Request): Promise<string> {
  try {
    return generateLiveConnectionsView(await stateFor(req), await renderMapping(req));
  } catch (err) {
    logError("SimpleFIN account list error:", err);
    const errorMessage = err instanceof AppError ? err.message : "Couldn't list your SimpleFIN accounts. Choose Manage accounts to try again.";
    return generateLiveConnectionsView(await stateFor(req, { errorMessage }));
  }
}

/** Live Connections page */
router.get("/live-connections", async (req: Request, res: Response) => {
  try {
    const manage = req.query.manage === "accounts" && (await simpleFinFor(req).isConnected());
    res.send(manage ? await renderManageAccounts(req) : generateLiveConnectionsView(await stateFor(req)));
  } catch (err) {
    logError("Live connections page error:", err);
    sendError(res, err, "Failed to load live connections.");
  }
});

/** The connected view alone, for leaving the mapping step without saving. */
router.get("/live-connections/content", async (req: Request, res: Response) => {
  try {
    res.send(generateLiveConnectionsContent(await stateFor(req)));
  } catch (err) {
    logError("Live connections content error:", err);
    sendError(res, err, "Failed to load live connections.");
  }
});

/** Claims a setup token (saving the Access URL before mapping), then lists SimpleFIN's accounts. */
router.post("/live-connections/simplefin/connect", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    const token = typeof req.body?.setup_token === "string" ? req.body.setup_token : "";
    if (surfaceFor(req).surface === "first-run" && !token.trim()) {
      throw new ValidationError("Paste the setup token from SimpleFIN Bridge.");
    }
    await simpleFinFor(req).connect(token);
  } catch (err) {
    logError("SimpleFIN connect error:", err);
    sendConnectError(req, res, err);
    return;
  }
  try {
    res.send(await renderMapping(req));
  } catch (err) {
    logError("SimpleFIN account list error:", err);
    // Connected already: offer Manage accounts to retry, not the token form again.
    const errorMessage =
      err instanceof AppError ? err.message : "Couldn't list your SimpleFIN accounts. Choose Manage accounts to try again.";
    try {
      res.send(generateLiveConnectionsContent(await stateFor(req, { errorMessage })));
    } catch (stateErr) {
      logError("Live connections page error:", stateErr);
      sendError(res, stateErr, "SimpleFIN is connected, but this page couldn't load. Reload it.");
    }
  }
});

/** Reopens mapping with the current links selected. */
router.get("/live-connections/simplefin/accounts", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    res.send(await renderMapping(req));
  } catch (err) {
    logError("SimpleFIN account list error:", err);
    sendError(res, err, "Couldn't list your SimpleFIN accounts. Try again.");
  }
});

/** Saves the mapping and runs the first sync. */
router.post("/live-connections/simplefin/link", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    const { links, shown } = parseMapping(req.body ?? {});
    await simpleFinFor(req).saveLinks(links, shown);
  } catch (err) {
    logError("SimpleFIN link error:", err);
    sendError(res, err, "Couldn't link the accounts. Try again.");
    return;
  }
  try {
    res.send(await renderSynced(req, await simpleFinFor(req).sync()));
  } catch (err) {
    logError("SimpleFIN sync error:", err);
    const errorMessage = "Accounts linked, but the sync failed. Sync now runs it again.";
    try {
      res.send(generateLiveConnectionsContent(await stateFor(req, { errorMessage })));
    } catch {
      sendError(res, err, errorMessage);
    }
  }
});

/** Syncs every linked SimpleFIN account. */
router.post("/live-connections/simplefin/sync", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    res.send(await renderSynced(req, await simpleFinFor(req).sync({ fromUser: true })));
  } catch (err) {
    logError("SimpleFIN sync error:", err);
    sendError(res, err, "Sync failed. Try again later.");
  }
});

/** Deletes the saved Access URL and every SimpleFIN link. */
router.post("/live-connections/simplefin/disconnect", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    await simpleFinFor(req).disconnect();
    res.send(generateLiveConnectionsContent(await stateFor(req)));
  } catch (err) {
    logError("SimpleFIN disconnect error:", err);
    sendError(res, err, "Failed to disconnect SimpleFIN.");
  }
});

/** Removes one account's link. Manage accounts links it again. */
router.post("/live-connections/:accountId/unlink", async (req: Request, res: Response) => {
  refuseInSample(req);
  try {
    const accountId = parseIdParam(req.params.accountId, "accountId");
    await connectionServiceFor(req).deleteConnection(accountId);
    res.send(generateLiveConnectionsContent(await stateFor(req)));
  } catch (err) {
    logError("Unlink live connection error:", err);
    sendError(res, err, "Failed to unlink.");
  }
});

export default router;
