import { Bank } from "../../models/Bank";
import { Account } from "../../models/Account";
import { CsvColumnMapping } from "../../models/CsvColumnMapping";

export interface BankBrowserEntry {
  account: Account;
  bank: Bank | null;
  mapping: CsvColumnMapping | null;
}

export interface BankBrowserTab {
  tabId: string;
  tabLabel: string;
  url: string;
  accounts: BankBrowserEntry[];
}

function tabLabelFor(bankName: string, entries: BankBrowserEntry[]): string {
  const detail = entries.length === 1 ? entries[0].account.name : `${entries.length} accounts`;
  return `${bankName} · ${detail}`;
}

/** One tab per bank with a login URL, listing its accounts; entries without one are left out. */
export function groupAccountsByBank(entries: BankBrowserEntry[]): BankBrowserTab[] {
  const grouped = new Map<number, BankBrowserEntry[]>();

  for (const entry of entries) {
    if (!entry.bank?.url) continue;
    const bankId = entry.bank.id;
    if (!grouped.has(bankId)) {
      grouped.set(bankId, []);
    }
    grouped.get(bankId)!.push(entry);
  }

  const tabs: BankBrowserTab[] = [];
  for (const [bankId, bankEntries] of grouped) {
    const bank = bankEntries[0].bank!;
    if (!bank.url) continue;
    tabs.push({
      tabId: String(bankId),
      tabLabel: tabLabelFor(bank.name, bankEntries),
      url: bank.url,
      accounts: bankEntries,
    });
  }

  return tabs;
}

/** Where Download setup stands: the first missing step, or the banks ready to download from. */
export type DownloadSetup =
  | { state: "no-bank" }
  | { state: "no-account"; bankName: string; bankId: number }
  | { state: "ready"; bankNames: string[] };

export function downloadSetup(banks: Bank[], accounts: Account[]): DownloadSetup {
  const withUrl = banks.filter((bank) => bank.url);
  const linked = (bank: Bank) => accounts.some((account) => account.bank_id === bank.id);
  const ready = withUrl.filter(linked);
  if (ready.length > 0) return { state: "ready", bankNames: ready.map((bank) => bank.name) };
  if (withUrl.length > 0) return { state: "no-account", bankName: withUrl[0].name, bankId: withUrl[0].id };
  return { state: "no-bank" };
}
