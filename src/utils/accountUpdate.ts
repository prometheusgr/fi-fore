import type { Bank } from "../models/Bank";
import { sourceLabel } from "../models/liveSource";
import type { AccountUpdate, ImportRoute, UpdateAction, UpdateSource } from "../models/AccountUpdate";

export interface AccountUpdateInput {
  provider: string | null;
  reauth: boolean;
  bank: Pick<Bank, "name" | "url"> | null;
  // The bank browser opens only in the desktop app.
  bankSite: boolean;
  // Null for accounts last imported before routes were recorded.
  importRoute: ImportRoute | null;
}

const ACTION_LABELS: Record<UpdateAction, string> = {
  reconnect: "Reconnect SimpleFIN",
  sync: "Sync with SimpleFIN",
  "bank-site": "Open bank site",
  "import-csv": "Import CSV",
};

// With no recorded route, a bank website the bank browser can open stands for it.
function updateSource({ provider, bank, bankSite, importRoute }: AccountUpdateInput): UpdateSource {
  if (provider) return "sync";
  if (!bankSite || !bank?.url) return "csv";
  return importRoute === "upload" ? "csv" : "bank-site";
}

function updateAction(source: UpdateSource, reauth: boolean): UpdateAction {
  if (reauth) return "reconnect";
  return source === "csv" ? "import-csv" : source;
}

/** Where an account's data comes from and the one action that updates it; Home's Needs you and the sidebar both ask here */
export function accountUpdate(input: AccountUpdateInput): AccountUpdate {
  const source = updateSource(input);
  return { source, provider: input.provider, bankName: input.bank?.name ?? null, action: updateAction(source, input.reauth) };
}

export function updateSourceWord({ source, provider }: Pick<AccountUpdate, "source" | "provider">): string {
  if (source === "sync") return provider ? sourceLabel(provider) : "Bank sync";
  return source === "bank-site" ? "Bank website" : "CSV import";
}

export function updateActionLabel(action: UpdateAction): string {
  return ACTION_LABELS[action];
}
