import { AccountType } from "../models/Account";
import type { AccountImportStatus } from "../models/Account";
import type { CashFreshness, StaleCashAccount } from "../models/CashStatusBreakdown";
import { lastPulledAt } from "./accountStaleness";
import { CASH_STALE_AFTER_DAYS, daysSinceImport } from "./importFreshness";

function staleKind(status: AccountImportStatus, lastDataAt: string | null, today: Date): StaleCashAccount["kind"] | null {
  if (status.sync_status === "needs_reauth") return "reauth";
  if (!lastDataAt) return "never";
  return daysSinceImport(lastDataAt, today) > CASH_STALE_AFTER_DAYS ? "old" : null;
}

/** How current the cash figure is: the newest pull across cash accounts, and the accounts that fell behind (#1885). */
export function cashFreshness(statuses: AccountImportStatus[], today: Date): CashFreshness {
  const cash = statuses.filter((status) => status.account_type === AccountType.CASH);
  const pulls = cash.map((status) => ({ status, lastDataAt: lastPulledAt(status, today) }));
  const newest = pulls.reduce<string | null>(
    (best, { lastDataAt }) => (lastDataAt && (!best || daysSinceImport(lastDataAt, today) < daysSinceImport(best, today)) ? lastDataAt : best),
    null,
  );
  const stale = pulls.flatMap(({ status, lastDataAt }): StaleCashAccount[] => {
    const kind = staleKind(status, lastDataAt, today);
    return kind ? [{ accountName: status.account_name, kind, lastDataAt, linked: status.source !== null }] : [];
  });
  return { asOf: newest, stale: stale.sort((a, b) => a.accountName.localeCompare(b.accountName)) };
}
