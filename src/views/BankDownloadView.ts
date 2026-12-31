import { wrapWithNavigation } from "./BaseView";
import { generateImportWindowPage } from "./NavigationView";
import {
  generateBankBrowserPanel,
  getBankBrowserStyles,
  BankBrowserEntry,
} from "./BankBrowserView";
import { DownloadSetup } from "./helpers/BankBrowserHelpers";
import { handoffErrorAlert } from "./ImportResultView";
import { importHubUrl } from "./ImportHubView";
import { getMappingStyles } from "./CsvMappingView";
import { getImportStepStyles } from "./import/ImportSteps";
import { getImportCheckStyles } from "./import/ImportRowsStep";

export interface BankDownloadViewData {
  /** Today's bank-browser panel; also holds the empty state when no bank has a login URL. */
  browserAccounts: BankBrowserEntry[];
  /** Which setup step is missing, shown above the empty browser. */
  setup?: DownloadSetup;
  /** The bank whose tab opens first. */
  activeBankId?: number;
  standalone?: boolean;
  /** An htmx swap into the Import window, which already has its shell. */
  windowSwap?: boolean;
}

/** The Download option of the Import hub (#734): the bank browser, with the hub's way back */
export function generateBankDownloadView(data: BankDownloadViewData): string {
  const standalone = data.standalone === true;
  const url = importHubUrl(standalone);

  const content = `
    <style>
      ${getBankBrowserStyles()}
      ${getImportStepStyles()}
      ${getImportCheckStyles()}
      ${getMappingStyles()}
      .import-back { display: inline-block; margin-bottom: 0.75rem; font-size: 0.9rem; }
    </style>

    <section class="page-section" id="download-option" data-testid="import-download-option">
      <a class="import-back" href="${url}" data-testid="import-back"
         hx-get="${url}" hx-target="#main" hx-push-url="true">‹ Back to Import</a>
      ${generateBankBrowserPanel(data.browserAccounts, { setup: data.setup, activeBankId: data.activeBankId, standalone })}
      <div id="mapping-result" class="import-flow" data-testid="import-flow" style="margin-top: 1.5rem;"></div>
      ${handoffErrorAlert(standalone)}
    </section>
    <script src="/import-controller.js"></script>
  `;

  if (standalone) return generateImportWindowPage("Import", content, data.windowSwap === true);
  return wrapWithNavigation("Import", content, "import");
}
