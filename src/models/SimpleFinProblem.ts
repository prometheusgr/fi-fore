import type { BankLiveConnection } from "./BankLiveConnection";

// Each stored last_error comes from one of these, so the views can tell the problems apart without a code column.
export const SIMPLEFIN_REVOKED_ERROR = "SimpleFIN access was revoked. Disconnect and connect a new token.";
export const SIMPLEFIN_NO_TOKEN_ERROR = "No SimpleFIN token is saved. Connect a new token.";
export const SIMPLEFIN_UNREADABLE_ERROR = "Reconnect: this computer can't read the saved SimpleFIN token.";
export const SIMPLEFIN_PAYMENT_ERROR = "Your SimpleFIN subscription needs renewing.";
export const SIMPLEFIN_DAMAGED_TOKEN_ERROR = "The saved SimpleFIN token is damaged. Disconnect and connect a new token.";
export const SIMPLEFIN_UNEXPECTED_ERROR = "Sync failed. Try again later.";
export const SIMPLEFIN_NETWORK_ERROR = "Couldn't reach SimpleFIN. Try again later.";
export const SIMPLEFIN_CLAIM_NETWORK_ERROR = "Couldn't reach SimpleFIN. Your token may not have been used — try again.";
export const SIMPLEFIN_RESPONSE_ERROR = "SimpleFIN sent a response fi-fore couldn't read. Try again later.";

export function simpleFinHttpError(status: number): string {
  return `SimpleFIN returned an error (HTTP ${status}). Try again later.`;
}

/** reauth: a login needs signing in again; access: fi-fore's token no longer works; payment: Bridge wants paying; retry: the whole sync failed; account: anything else SimpleFIN reported. */
export type SimpleFinProblemKind = "reauth" | "access" | "payment" | "retry" | "account";

const ACCESS_ERRORS = new Set([SIMPLEFIN_REVOKED_ERROR, SIMPLEFIN_NO_TOKEN_ERROR, SIMPLEFIN_UNREADABLE_ERROR, SIMPLEFIN_DAMAGED_TOKEN_ERROR]);
const RETRY_ERRORS = new Set([SIMPLEFIN_UNEXPECTED_ERROR, SIMPLEFIN_NETWORK_ERROR, SIMPLEFIN_CLAIM_NETWORK_ERROR, SIMPLEFIN_RESPONSE_ERROR]);
const HTTP_ERROR = /^SimpleFIN returned an error \(HTTP \d+\)\. Try again later\.$/;

function isRetryError(message: string): boolean {
  return RETRY_ERRORS.has(message) || HTTP_ERROR.test(message);
}

export function simpleFinProblemKind(link: Pick<BankLiveConnection, "sync_status" | "last_error">): SimpleFinProblemKind | null {
  if (link.sync_status === "needs_reauth") return "reauth";
  if (link.sync_status !== "error") return null;
  if (link.last_error && ACCESS_ERRORS.has(link.last_error)) return "access";
  if (link.last_error === SIMPLEFIN_PAYMENT_ERROR) return "payment";
  return link.last_error && isRetryError(link.last_error) ? "retry" : "account";
}
