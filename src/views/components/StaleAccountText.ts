import { escapeHtml } from "../BaseView";
import { renderLocalAge } from "./LocalDate";

export type StaleKind = "reauth" | "never" | "old";

// One wording for a stale account, on Home's Next step and Cash Status alike (#1964).
export function staleAccountText(accountName: string, kind: StaleKind, linked: boolean, lastDataAt: string | null): string {
  const name = escapeHtml(accountName);
  if (kind === "reauth") return `${name}: needs a new SimpleFIN sign-in`;
  if (linked) return kind === "never" || !lastDataAt ? `${name}: SimpleFIN hasn't synced it yet` : `${name}: SimpleFIN last synced ${renderLocalAge(lastDataAt)}`;
  if (kind === "never" || !lastDataAt) return `${name} never imported`;
  return `${name} last imported ${renderLocalAge(lastDataAt)}`;
}
