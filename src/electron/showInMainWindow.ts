import {
  NAVIGATION_ITEMS,
  SETUP_GROUPS,
  NavigationItem,
} from "../views/NavigationView";

export const SHOW_IN_MAIN_WINDOW_CHANNEL = "show-in-main-window";

export interface MainWindowLike {
  isDestroyed(): boolean;
  focus(): void;
  webContents: {
    isLoading(): boolean;
    once(event: "did-finish-load" | "did-fail-load", listener: () => void): unknown;
    executeJavaScript(code: string): Promise<unknown>;
  };
}

export interface ImportWindowLike {
  close(): void;
}

function collectUrls(items: NavigationItem[], into: Set<string>): Set<string> {
  for (const item of items) {
    into.add(item.url);
  }
  return into;
}

const APP_ROUTES = new Set<string>();
collectUrls(NAVIGATION_ITEMS, APP_ROUTES);
for (const group of SETUP_GROUPS) collectUrls(group.items, APP_ROUTES);

const SECTION_ANCHOR = /^[a-z0-9-]+$/i;
const URL_ENCODED_QUERY = /^[\w.~%=&+-]+$/;

// The path comes from the renderer: only ever navigate to the app's own routes, with an encoded query and a section.
export function isAppRoute(path: unknown): path is string {
  if (typeof path !== "string") return false;
  const [target, anchor, ...rest] = path.split("#");
  if (rest.length > 0 || (anchor !== undefined && !SECTION_ANCHOR.test(anchor))) return false;
  const [route, query, ...extra] = target.split("?");
  if (extra.length > 0 || (query !== undefined && !URL_ENCODED_QUERY.test(query))) return false;
  return APP_ROUTES.has(route);
}

function whenLoaded(main: MainWindowLike): Promise<void> {
  if (!main.webContents.isLoading()) return Promise.resolve();
  return new Promise((resolve) => {
    main.webContents.once("did-finish-load", resolve);
    main.webContents.once("did-fail-load", resolve);
  });
}

// A throwaway nav-like link, so reload and back keep the page; false when the window isn't showing the app.
export function buildNavigateScript(path: string): string {
  return `(() => {
    if (!window.htmx || !document.querySelector("#main")) return false;
    const link = document.createElement("a");
    link.setAttribute("hx-get", ${JSON.stringify(path)});
    link.setAttribute("hx-target", "#main");
    link.setAttribute("hx-swap", "innerHTML");
    link.setAttribute("hx-push-url", "true");
    link.setAttribute("hx-trigger", "handoff");
    link.addEventListener("htmx:afterRequest", () => link.remove());
    document.body.appendChild(link);
    htmx.process(link);
    htmx.trigger(link, "handoff");
    return true;
  })()`;
}

export function createShowInMainWindowHandler(deps: {
  ensureMainWindow: () => Promise<MainWindowLike>;
  onHandoff: (importWindow: ImportWindowLike) => void;
  loadAppRoot: (main: MainWindowLike) => Promise<void>;
}) {
  return async (
    importWindow: ImportWindowLike,
    path: unknown,
  ): Promise<{ ok: boolean }> => {
    if (!isAppRoute(path)) return { ok: false };
    try {
      const main = await deps.ensureMainWindow();
      await whenLoaded(main);
      // Close only once main has taken the navigation, so a failure leaves the Import window to retry from.
      const navigated = await main.webContents.executeJavaScript(buildNavigateScript(path));
      if (!navigated) await deps.loadAppRoot(main);
      // Must precede close(): the import window's close handler would otherwise reload main over the navigation.
      deps.onHandoff(importWindow);
      importWindow.close();
      main.focus();
      return { ok: true };
    } catch (err) {
      console.error("Show in main window failed:", err);
      return { ok: false };
    }
  };
}
