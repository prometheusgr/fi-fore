/**
 * Window globals the app attaches at runtime. Specs read them through
 * page.evaluate, so the browser-side value is typed here rather than at each
 * call site.
 */
export type AppWindow = Window & {
  htmx: {
    config: { historyCacheSize: number };
    ajax: (
      method: string,
      url: string,
      options: Record<string, unknown>,
    ) => void;
  };
  LocalDate: {
    monthRange(month: string): { dateFrom: string; dateTo: string };
  };
  NavController?: { initialized?: boolean };
  AccountSummaryController?: { initialized?: boolean };
  ImportController?: object;
  LiveConnectionsController?: object;
  TransactionState?: unknown;
  ReconciliationController: { reloadView(): void; initCount: number };
  FindBarController?: { init(): void };
  TransactionRowController?: { init(): void };
  NeedsReviewCategoryController?: { init(): void };
  AskAboutController?: { init(): void; open(row: HTMLElement): Promise<void>; openDraft(url: string): void };
  __askDrafts?: string[];
  closeMatchModal: (...args: unknown[]) => unknown;
  __closeMatchModalCalls: number;
};
