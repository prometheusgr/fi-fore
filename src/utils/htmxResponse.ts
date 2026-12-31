import { Response } from "express";
import fs from "fs";
import path from "path";
import { PathUtils } from "./pathUtils";
import { PAGE_WRAPPER_OPEN_TAG } from "../views/NavigationView";
import { escapeHtml } from "../views/BaseView";

/**
 * HTMX Response Utilities
 *
 * These helpers ensure consistent response patterns for HTMX requests.
 * HTMX expects HTML responses and only swaps content on 2xx status codes.
 */

/** Send an HTML fragment for HTMX to swap into the target element */
export function sendHtmlFragment(res: Response, html: string): void {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}

/**
 * Send HTML with an HX-Trigger header to signal other components to refresh.
 * Use this after mutations when other parts of the page need to update.
 *
 * @param res - Express response object
 * @param html - HTML content to send
 * @param trigger - Event name to trigger (e.g., "dataChanged", "categoryUpdated")
 *
 * @example
 * // After creating an item, trigger refresh of related components
 * sendWithTrigger(res, renderItemList(items), "itemsChanged");
 *
 * // In the view, listen for the trigger:
 * // <div hx-trigger="itemsChanged from:body" hx-get="/api/items" hx-target="this">
 */
export function sendWithTrigger(
  res: Response,
  html: string,
  trigger: string
): void {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("HX-Trigger", trigger);
  res.status(200).send(html);
}

/** Send multiple triggers after a mutation */
export function sendWithTriggers(
  res: Response,
  html: string,
  triggers: string[]
): void {
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("HX-Trigger", triggers.join(", "));
  res.status(200).send(html);
}

/** Send an error message as HTML that HTMX can display */
export function sendErrorHtml(
  res: Response,
  message: string,
  type: "error" | "warning" | "info" = "error"
): void {
  const html = `<div class="alert alert-${type}">${escapeHtml(message)}</div>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}

/** Send a success message as HTML */
export function sendSuccessHtml(res: Response, message: string): void {
  const html = `<div class="alert alert-success">${escapeHtml(message)}</div>`;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.status(200).send(html);
}

/**
 * Redirect the browser to a new URL via HX-Redirect header.
 * Use this instead of res.redirect() for HTMX requests.
 *
 * @param res - Express response object
 * @param url - URL to redirect to
 */
export function htmxRedirect(res: Response, url: string): void {
  res.setHeader("HX-Redirect", url);
  res.status(200).send();
}

/**
 * Refresh the current page via HX-Refresh header.
 * Use after mutations that require a full page refresh.
 *
 * @param res - Express response object
 */
export function htmxRefresh(res: Response): void {
  res.setHeader("HX-Refresh", "true");
  res.status(200).send();
}

/** Check if the current request is an HTMX request */
export function isHtmxRequest(req: { get: (header: string) => string | undefined }): boolean {
  return req.get("HX-Request") === "true";
}

// index.html's boot element: loads the chosen landing page by HTMX on startup.
const APP_SHELL_MAIN = /<main id="main"[^>]*>[\s\S]*?<\/main>/;
const TITLE = /<title>[\s\S]*?<\/title>/;
let appShellParts: { before: string; after: string } | undefined;

/**
 * Full document for a direct (non-HTMX) load of a page route: the index.html
 * app shell with `pageHtml` already in #main, so the page is wired exactly as
 * when it arrives by HTMX navigation. The page's <title> replaces the shell's.
 */
export function renderAppShell(pageHtml: string): string {
  appShellParts ??= splitAppShell(
    fs.readFileSync(path.join(PathUtils.getPublicPath(), "index.html"), "utf8"),
  );
  const pageTitle = findPageTitle(pageHtml);
  const before = pageTitle ? appShellParts.before.replace(TITLE, () => pageTitle) : appShellParts.before;
  const page = pageTitle ? pageHtml.replace(pageTitle, () => "") : pageHtml;
  return `${before}<main id="main">${page}</main>${appShellParts.after}`;
}

// Only a <title> ahead of the page container is the page's; one inside the page could belong to an inline SVG.
function findPageTitle(pageHtml: string): string | undefined {
  const preamble = pageHtml.slice(0, Math.max(pageHtml.indexOf(PAGE_WRAPPER_OPEN_TAG), 0));
  return TITLE.exec(preamble)?.[0];
}

function splitAppShell(template: string): { before: string; after: string } {
  const match = APP_SHELL_MAIN.exec(template);
  if (!match) {
    throw new Error('index.html no longer contains <main id="main">');
  }
  return {
    before: template.slice(0, match.index),
    after: template.slice(match.index + match[0].length),
  };
}
