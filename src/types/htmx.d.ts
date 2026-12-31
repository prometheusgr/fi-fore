/** Type declarations for htmx library */

interface HtmxAjaxOptions {
  target?: string;
  swap?: string;
  values?: Record<string, unknown>;
  headers?: Record<string, string>;
}

interface Htmx {
  /** Issues an AJAX request */
  ajax(method: string, url: string, options?: HtmxAjaxOptions): Promise<void>;

  /** Processes an element to make htmx attributes active */
  process(element: Element): void;

  /** Finds the closest parent element that matches the selector */
  closest(element: Element, selector: string): Element | null;

  /** Returns all elements matching the selector */
  findAll(selector: string): Element[];

  /** Triggers an event on the given element */
  trigger(element: Element, name: string, detail?: unknown): boolean;
}

/** Global htmx instance available on the window object */
declare const htmx: Htmx;

/** Extend Window interface to include htmx */
interface Window {
  htmx: Htmx;
}
