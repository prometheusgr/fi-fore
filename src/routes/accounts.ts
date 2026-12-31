import { Router, Request, Response } from "express";
import { servicesFor } from "../core/requestServices";
import { BankChoice } from "../services/AccountService";
import { AccountImportSettings, AccountType } from "../models/Account";
import { LOAN_ACCOUNT_CHOICE } from "../models/Loan";
import type { LoanTermsInput } from "../services/LoanService";
import { success } from "../utils/apiResponse";
import { ConflictError, NotFoundError, ValidationError } from "../errors/AppError";
import { parseIdParam, rateFrom } from "../utils/validation";
import { sendHtmlFragment } from "../utils/htmxResponse";
import { renderAccountSummaryPanel } from "../views/components/AccountSummaryPanel";
import { renderSyncBox } from "../views/components/SyncBox";
import { Features } from "../config/features";
import { householdToday } from "../core/householdToday";
import { LATEST_TRANSACTIONS_SHOWN } from "../models/AccountPage";
import { generateAccountPageView } from "../views/accounts/AccountPage";
import { transactionsPageRows } from "./transactionsPageRows";

const router = Router();

/** Get all accounts */
router.get("/accounts", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const accounts = await service.getAllAccountsWithStats();
  success(res, { accounts });
});

/** The sidebar's account summary panel and its sync box (HTML fragment); ?placement=more for the phone menu's copy */
router.get("/account-summary", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const [summary, status, today] = await Promise.all([
    Promise.all([services.get("loanService").getTermsByAccount(), services.get("ownedAssetService").list()]).then(([terms, owned]) =>
      services.get("accountService").getAccountSummary({ bankSite: !Features.SERVER_MODE, loanIds: new Set(terms.keys()), owned }),
    ),
    services.get("checkInService").getSyncStatus(),
    householdToday(req),
  ]);
  const idPrefix = req.query.placement === "more" ? "more-" : "";
  const panel = renderAccountSummaryPanel(summary, { idPrefix, hoursUntilNextSync: status.hoursUntilNextSync, today });
  sendHtmlFragment(res, `${panel}${renderSyncBox(status, { idPrefix })}`);
});

/** One-click sync: triggers SimpleFIN sync and returns JSON results (#2282). */
router.post("/sync", async (req: Request, res: Response) => {
  if (req.isSampleHousehold) throw new ConflictError("Leave the sample household to sync");
  const syncService = servicesFor(req).get("simpleFinSyncService");
  const result = await syncService.sync({ fromUser: true });
  const imported = result.accounts.reduce((sum, a) => sum + a.imported, 0);
  const accounts = result.accounts.filter((a) => a.status === "connected").length;
  success(res, { imported, accounts, skipped: !!result.skipped, held: !!result.held });
});

async function latestRows(req: Request, accountId: number) {
  const { transactions } = await servicesFor(req)
    .get("transactionService")
    .getAllTransactions({ limit: LATEST_TRANSACTIONS_SHOWN, offset: 0, sortBy: "date", sortOrder: "DESC", filters: { accountId } });
  return transactionsPageRows(req, transactions);
}

// A card's Plan this payment opens the shared plan item form (#2471).
async function planFormOptions(req: Request) {
  const services = servicesFor(req);
  const [categories, scenarios] = await Promise.all([services.get("categoryService").getCategoryTree({ usage: true }), services.get("scenarioService").getAllScenarios()]);
  return { categories, scenarios };
}

/** An account's own page (#2470): its reading, facts, statements and latest transactions; a card's spending and payments (#2471) */
router.get("/accounts/:id", async (req: Request, res: Response) => {
  const services = servicesFor(req);
  const id = parseIdParam(req.params.id, "account ID");
  const page = await services.get("accountsPageService").buildAccount({ accountId: id, today: await householdToday(req) });
  if (!page) throw new NotFoundError("Account", id);

  const [rows, holdings, loanPaymentChoices, forecastForm, categories, ownedAssets] = await Promise.all([
    latestRows(req, id),
    services.get("investmentHoldingRepository").listHeld(),
    services.get("loanService").getPaymentChoices(),
    page.card ? planFormOptions(req) : undefined,
    services.get("categoryService").getCategoryTree(),
    services.get("ownedAssetService").list(),
  ]);
  const html = generateAccountPageView({ page, rows, holdings: holdings.filter((h) => h.accountId === id), loanPaymentChoices, forecastForm, categories, ownedAssetChoices: ownedAssets.map((a) => ({ id: a.id, name: a.name, kind: a.kind })) });
  res.setHeader("Content-Type", "text/html");
  res.send(html);
});

function bankChoiceFrom(body: Record<string, unknown>): BankChoice | undefined {
  if (body.bank_id) {
    const id = Number.parseInt(String(body.bank_id), 10);
    if (Number.isNaN(id)) throw new ValidationError("Invalid bank ID");
    return { id };
  }
  const name = typeof body.bank_name === "string" ? body.bank_name.trim() : "";
  if (!name) return undefined;
  const url = typeof body.bank_url === "string" ? body.bank_url.trim() : "";
  return { name, url: url || null };
}

function optionalNumber(value: unknown, what: string): number | null {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number)) throw new ValidationError(`Invalid ${what}`);
  return number;
}

// Accounts offers Loan beside the stored types; it saves as credit plus the loan's terms, either one blank (#1892).
function optionalString(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s === "" ? null : s;
}

function loanTermsFrom(body: Record<string, unknown>): LoanTermsInput | null {
  if (body.account_type !== LOAN_ACCOUNT_CHOICE) return null;
  return {
    annual_rate: optionalNumber(body.annual_rate, "interest rate"),
    payment_forecast_id: optionalNumber(body.payment_forecast_id, "planned payment"),
    maturity_month: optionalString(body.maturity_month),
    term_years: optionalNumber(body.term_years, "loan term"),
    escrow_monthly: optionalNumber(body.escrow_monthly, "escrow"),
  };
}

function paysForAssetIdFrom(body: Record<string, unknown>): number | null {
  if (body.account_type !== LOAN_ACCOUNT_CHOICE) return null;
  return optionalNumber(body.pays_for_asset_id, "pays for");
}

async function linkLoanToAsset(req: Request, loanAccountId: number, assetId: number | null): Promise<void> {
  const repo = servicesFor(req).get("ownedAssetRepository");
  await repo.clearLoanAccountId(loanAccountId);
  if (assetId !== null) await repo.setLoanAccountId(assetId, loanAccountId);
}

// Edit sends both; a caller that leaves one out leaves it as it is (#2686).
function importSettingsFrom(body: Record<string, unknown>): AccountImportSettings {
  const settings: AccountImportSettings = {};
  if (body.auto_reconcile !== undefined) settings.autoReconcile = body.auto_reconcile === true || body.auto_reconcile === "true";
  if (body.default_category_id !== undefined) settings.defaultCategoryId = optionalNumber(body.default_category_id, "default category");
  return settings;
}

function storedTypeOf(choice: unknown): AccountType {
  return (choice === LOAN_ACCOUNT_CHOICE ? AccountType.CREDIT : choice) as AccountType;
}

/** An account's own growth rate, % a year; blank hands it back to its kind's default (#2580) */
router.put("/accounts/:id/growth-rate", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "account ID");
  await servicesFor(req).get("accountService").setGrowthRate(id, rateFrom(req.body.growth_rate));
  success(res, { id });
});

/** Create a new account */
router.post("/accounts", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const loans = servicesFor(req).get("loanService");
  const { name, account_type } = req.body;

  if (!name || !account_type) {
    throw new ValidationError("Name and account type are required");
  }
  const loan = loanTermsFrom(req.body);
  if (loan) await loans.validateTerms(loan);
  const settings = importSettingsFrom(req.body);
  await service.checkImportSettings(settings);

  const result = await service.createAccountWithBank(name, storedTypeOf(account_type), bankChoiceFrom(req.body));

  if (!result.success || result.accountId === undefined) {
    throw new ValidationError(result.message || "Failed to create account");
  }
  if (loan) await loans.saveFor(result.accountId, loan);
  const paysFor = paysForAssetIdFrom(req.body);
  if (loan && paysFor !== null) await linkLoanToAsset(req, result.accountId, paysFor);
  await service.setImportSettings(result.accountId, settings);
  success(res, result, 201);
});

/** Update an existing account */
router.put("/accounts/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const id = parseIdParam(req.params.id, "account ID");

  const loans = servicesFor(req).get("loanService");
  const { name, account_type } = req.body;

  if (!name || !account_type) {
    throw new ValidationError("Name and account type are required");
  }
  const loan = loanTermsFrom(req.body);
  if (loan) await loans.validateTerms(loan);
  const settings = importSettingsFrom(req.body);
  await service.checkImportSettings(settings);

  const result = await service.updateAccount(id, name, storedTypeOf(account_type));

  if (result.success) {
    await loans.saveFor(id, loan);
    if (loan) {
      const paysForId = paysForAssetIdFrom(req.body);
      await linkLoanToAsset(req, id, paysForId);
    }
    await service.setImportSettings(id, settings);
    success(res, result);
  } else {
    throw new ValidationError(result.message || "Failed to update account");
  }
});

/** Close an account from a day: its history stays, it leaves cash, projections and sync (#1888) */
router.post("/accounts/:id/close", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "account ID");
  await servicesFor(req)
    .get("accountService")
    .closeAccount(id, req.body?.closed_on, { acknowledgeBalance: req.body?.acknowledge_balance === true, today: await householdToday(req) });
  success(res, { id, closed_on: req.body.closed_on });
});

/** Reopen a closed account */
router.post("/accounts/:id/reopen", async (req: Request, res: Response) => {
  const id = parseIdParam(req.params.id, "account ID");
  await servicesFor(req).get("accountService").reopenAccount(id);
  success(res, { id });
});

/** Delete an account */
router.delete("/accounts/:id", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const id = parseIdParam(req.params.id, "account ID");

  const result = await service.deleteAccount(id);

  if (result.success) {
    success(res, result);
  } else {
    throw new ValidationError(result.message || "Failed to delete account");
  }
});

/** Seed accounts from existing transaction data */
router.post("/accounts/seed", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const { defaultType } = req.body;
  const accountType = (defaultType as AccountType) || AccountType.CASH;

  const result = await service.seedAccountsFromTransactions(accountType);

  if (result.success) {
    success(res, result);
  } else {
    throw new ValidationError(result.message || "Failed to seed accounts");
  }
});

/** Undo a seed: remove the accounts it made */
router.post("/accounts/seed/undo", async (req: Request, res: Response) => {
  const service = servicesFor(req).get("accountService");
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number) : [];
  if (ids.length === 0 || ids.some((id: number) => !Number.isInteger(id))) {
    throw new ValidationError("ids must be a list of account ids");
  }
  success(res, await service.unseedAccounts(ids));
});

export default router;
