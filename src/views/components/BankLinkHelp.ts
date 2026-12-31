// When a bank won't link (#2300): what happened in plain words, and the ways on. One copy for Import and first run.

import { escapeHtml } from "../BaseView";
import { appLink } from "../ImportResultView";
import { importOptionUrl } from "../ImportHubView";
import { SIMPLEFIN_BRIDGE_URL } from "../../adapters/SimpleFinReconnect";

export interface BankLinkSurface {
  firstRun: boolean;
  standalone: boolean;
}

// SimpleFIN's codes for "sign in again": the login's (con.auth) and Bridge's own rejection (gen.auth).
const SIGN_IN_AGAIN_CODES = new Set(["con.auth", "gen.auth"]);
const FIRST_RUN_CSV_URL = "/first-run/csv";

/** What happened to one bank, with no blame and no provider text; `bank` is null when SimpleFIN didn't say which. */
export function bankProblemSentence(code: string, bank: string | null): string {
  const name = bank ?? "one of your banks";
  if (SIGN_IN_AGAIN_CODES.has(code)) return `${name} needs a new sign-in at SimpleFIN.`;
  return `SimpleFIN couldn't bring in ${name} this time.`;
}

function simpleFinLink(label: string, testId: string): string {
  return `<a href="${SIMPLEFIN_BRIDGE_URL}" target="_blank" rel="noopener noreferrer" aria-label="${escapeHtml(label)} (opens in a new tab)" data-testid="${testId}">${escapeHtml(label)}</a>`;
}

function csvUrl(surface: BankLinkSurface): string {
  return surface.firstRun ? FIRST_RUN_CSV_URL : importOptionUrl("csv", surface.standalone);
}

function csvLink(label: string, testId: string, surface: BankLinkSurface): string {
  if (surface.firstRun) return `<a href="${FIRST_RUN_CSV_URL}" data-testid="${testId}">${escapeHtml(label)}</a>`;
  return appLink(csvUrl(surface), escapeHtml(label), testId, surface.standalone, "");
}

/** One bank's warning: the sentence, then fix it at SimpleFIN or bring that bank in by CSV. */
export function renderBankProblem(code: string, bank: string | null, surface: BankLinkSurface): string {
  const ways = `${simpleFinLink("Fix it at SimpleFIN", "simplefin-notice-fix")} · ${csvLink("Import this bank by CSV instead", "simplefin-notice-csv", surface)}`;
  return `<div class="alert alert-warning" data-testid="simplefin-notice"><span class="simplefin-notice-text">${escapeHtml(bankProblemSentence(code, bank))}</span> ${ways}</div>`;
}

/** Shown after a Connect: a bank SimpleFIN doesn't list has to be added there first. */
export function renderBankMissingLine(surface: BankLinkSurface): string {
  const csv = csvLink("CSV", "simplefin-bank-missing-csv", surface);
  const browser = surface.firstRun
    ? ""
    : ` or the ${appLink(importOptionUrl("download", surface.standalone), "bank browser", "simplefin-bank-missing-browser", surface.standalone, "")}`;
  return `<p class="simplefin-bank-missing" data-testid="simplefin-bank-missing">A bank that isn't listed has to be added at SimpleFIN first. ${simpleFinLink("Add it at SimpleFIN", "simplefin-bank-missing-link")}. Or bring that bank in by ${csv}${browser}.</p>`;
}
