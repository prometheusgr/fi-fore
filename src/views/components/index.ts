/** Component Index - Central export for all reusable view components */

export {
  createModal,
  getModalStyles,
  getModalScripts,
  type ModalConfig,
} from "./Modal";

export {
  generateCategoryOptions,
  type CategoryDropdownConfig,
} from "./CategoryDropdown";

export {
  generateMonthOptions,
  type MonthDropdownConfig,
} from "./MonthDropdown";

export {
  getAccountTypeBadge,
  getFrequencyBadge,
  getScenarioBadge,
  getStatusBadge,
  getRuleBadge,
} from "./Badges";

export {
  getExpandCollapseScripts,
  type ExpandCollapseConfig,
} from "./ExpandCollapseScripts";

export {
  generateGettingStartedPanel,
  getGettingStartedStyles,
  type SetupProgress,
} from "./GettingStartedPanel";

export { renderLocalDate, renderLocalAge, renderLocalShortDate } from "./LocalDate";

export { renderBankIcon, bankIconFor, BANK_ICONS, type BankIconResult } from "./BankIcon";
