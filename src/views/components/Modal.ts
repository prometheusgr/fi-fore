/** Modal Component - Reusable modal dialog for all views */

import { escapeHtml } from "../BaseView";

export interface ModalConfig {
  id: string;
  title: string;
  content: string;
  submitButtonText?: string;
  cancelButtonText?: string;
  onSubmit?: string; // JavaScript function name to call on submit
  onCancel?: string; // Global function to run when the dialog is cancelled
  formId?: string; // Form the submit button belongs to when it sits outside the form
  showCloseButton?: boolean;
  className?: string;
  size?: "small" | "medium" | "large";
  submitAttributes?: Record<string, string>; // Attributes on Submit (data-action, data-testid, disabled); a plain button unless formId is set
  submitVariant?: "primary" | "danger"; // danger for a destructive Submit such as Delete account
  cancelAttributes?: Record<string, string>; // Replaces data-modal-close on the cancel and close buttons
  actionsNote?: string; // HTML shown at the left of the action bar, e.g. why Submit is disabled
  attributes?: Record<string, string>; // Extra attributes on the modal root, e.g. data-testid
  showSubmitButton?: boolean; // false for a dialog that only shows something, closed by Cancel
  titleId?: string; // id on the title, for aria-labelledby
}

function renderAttributes(attributes: Record<string, string> = {}): string {
  return Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escapeHtml(value)}"`)
    .join("");
}

/** Creates modal HTML structure */
export function createModal(config: ModalConfig): string {
  const sizeClass = config.size ? `modal-${config.size}` : "";
  const customClass = config.className || "";
  const submitText = config.submitButtonText || "Save";
  const cancelText = config.cancelButtonText || "Cancel";

  const hasCustomSubmit = !!config.onSubmit;
  const submitAttributes = renderAttributes(config.submitAttributes);
  const submitClass = `btn btn-${config.submitVariant ?? "primary"}`;
  const submitButton = hasCustomSubmit
    ? `<button type="button" class="${submitClass}" data-modal-submit="${escapeHtml(config.onSubmit || "")}"${submitAttributes}>${escapeHtml(submitText)}</button>`
    : `<button type="${config.submitAttributes && !config.formId ? "button" : "submit"}" class="${submitClass}"${config.formId ? ` form="${escapeHtml(config.formId)}"` : ""}${submitAttributes}>${escapeHtml(submitText)}</button>`;
  let cancelAttribute = `data-modal-close="${escapeHtml(config.id)}"`;
  if (config.cancelAttributes) cancelAttribute = renderAttributes(config.cancelAttributes).trim();
  else if (config.onCancel) cancelAttribute = `data-modal-cancel="${escapeHtml(config.onCancel)}"`;
  const closeButton = config.showCloseButton
    ? `<button type="button" class="modal-close" ${cancelAttribute} aria-label="Close">&times;</button>`
    : "";
  const headerClass = config.showCloseButton
    ? "modal-header modal-header-with-close"
    : "modal-header";

  return `
    <div id="${escapeHtml(config.id)}" class="modal ${sizeClass} ${customClass}"${renderAttributes(config.attributes)}>
      <div class="modal-content">
        <div class="${headerClass}">
          <h2${config.titleId ? ` id="${escapeHtml(config.titleId)}"` : ""}>${escapeHtml(config.title)}</h2>
          ${closeButton}
        </div>
        ${config.content}
        <div class="form-actions">
          ${config.actionsNote || ""}
          <button type="button" class="btn btn-secondary" ${cancelAttribute}>${escapeHtml(cancelText)}</button>
          ${config.showSubmitButton === false ? "" : submitButton}
        </div>
      </div>
    </div>
  `;
}

/** Returns modal CSS styles */
export function getModalStyles(): string {
  return `
    .modal {
      display: none;
      position: fixed;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background: rgba(0,0,0,0.5);
      z-index: 1000;
      align-items: center;
      justify-content: center;
    }

    .modal.active {
      display: flex;
    }

    .modal-content {
      background: white;
      border-radius: 8px;
      padding: 30px;
      max-width: 500px;
      width: 90%;
      max-height: 90vh;
      overflow-y: auto;
    }

    .modal-small .modal-content {
      max-width: 400px;
    }

    .modal-large .modal-content {
      max-width: 700px;
    }

    .modal-header {
      margin-bottom: 20px;
    }

    .modal-header-with-close {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }

    .modal-close {
      background: none;
      border: none;
      font-size: 32px;
      font-weight: 300;
      line-height: 1;
      color: var(--muted-color);
      cursor: pointer;
      padding: 0;
      width: 32px;
      height: 32px;
      border-radius: 4px;
    }

    .modal-close:hover {
      background-color: var(--bg-color);
      color: var(--text-color);
    }

    .modal-header h2 {
      margin: 0;
      color: var(--text-color);
    }

    .form-actions {
      display: flex;
      justify-content: flex-end;
      gap: 10px;
      margin-top: 25px;
    }
  `;
}

/** Returns modal JavaScript functions */
export function getModalScripts(): string {
  return `
    <script>
      function openModal(modalId) {
        const modal = document.getElementById(modalId);
        if (modal) {
          modal.classList.add('active');
        }
      }

      function closeModal(modalId) {
        const modal = document.getElementById(modalId);
        if (modal) {
          modal.classList.remove('active');
        }
      }

      document.addEventListener('click', function(event) {
        const closeTarget = event.target.closest('[data-modal-close]');
        if (closeTarget) {
          closeModal(closeTarget.dataset.modalClose);
          return;
        }
        const cancelTarget = event.target.closest('[data-modal-cancel]');
        if (cancelTarget) {
          const action = cancelTarget.dataset.modalCancel;
          if (typeof window[action] === 'function') window[action]();
          return;
        }
        const submitTarget = event.target.closest('[data-modal-submit]');
        if (submitTarget) {
          const action = submitTarget.dataset.modalSubmit;
          if (typeof window[action] === 'function') window[action]();
        }
      });

      // Close modal on background click (set up once per page)
      document.addEventListener('DOMContentLoaded', function() {
        document.querySelectorAll('.modal').forEach(function(modal) {
          modal.addEventListener('click', function(e) {
            if (e.target === modal) {
              closeModal(modal.id);
            }
          });
        });
      });
    </script>
  `;
}
